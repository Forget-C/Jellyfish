import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { analyzeChapter, enterUnderstanding } from './chapter-entry.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.hostname, '127.0.0.1')
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const fixture = join(process.env.JELLYFISH_BROWSER_OUTPUT, 'sample.mp4')
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=128x128:d=5', '-c:v', 'libx264', fixture])
const trialCheck = process.argv.includes('--trial-check')
const borrowSelection = process.argv.includes('--borrow-selection')
const discussion = []
const received = []
const provider = await startAssistant(messages => {
  if (borrowSelection && messages.some(m => m.content === '借用指定文字')) {
    discussion.push(messages)
    return messages.some(m => m.tool_call_id === 'skill')
      ? { role: 'assistant', content: '仅参考选中文字' }
      : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
          function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
  }
  received.push(messages)
  const calls = [
    ['read_canvas', {}],
    ['load_canvas_skill', { skill_id: 'shot-staging' }],
    ['preview_canvas_structure', { change: { kind: 'chapter_scene', title: '晨光', excerpt: raw,
      shots: [{ description: '远景看天边微光' }] } }],
  ]
  const next = calls.find(([name]) => !messages.some(m => m.tool_call_id === name))
  return next ? { role: 'assistant', tool_calls: [{ id: next[0], index: 0, type: 'function',
    function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { role: 'assistant', content: '请核对晨光空镜' }
})
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'destination-paired-', port: trialCheck ? 37584 : 37506, apiPort: trialCheck ? 38584 : 38506,
  env: { ...(trialCheck && { CANVAS_DIRECT_CHECK: '1' }), CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url,
    CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture,
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
}).catch(error => { provider.close(); throw error })
try {
  console.log(output)
  const page = await device()
  page.setDefaultNavigationTimeout(90000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { send: read } = storyboardRequests(await device(), controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = (view, name) => view.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  await click(page, '剧本')
  await click(page, '生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const scriptSaved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click(page, '保存')
  assert.ok((await scriptSaved).ok())
  await send(path, { structured_script: { scenes: [
    { id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] },
  ] } }, 'PATCH')
  const list = url + '&canvases=' + id
  const query = '?project_id=canvas-project'
  const canvas = key => studio + '/generation-canvases/' + key
  const trial = await send(path + '/canvases' + query + '&request_id=' + crypto.randomUUID(), {})
  const source = canvas(trial.id)
  const initial = await read(source + query)

  const video = { id: 'rain', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } }
  const shot = { id: 'door', name: '补镜', type: 'direction.shot', visible_result: { text: '车门打开' },
    production_positions: [{ position_id: 'full', purpose: 'segment' }],
    productions: [{ model_card_id: 'rain', position_id: 'full', role: 'segment' }] }
  const saveA = current => send(source + query, { request_id: crypto.randomUUID(), expected_revision: current.revision,
    document: current.document }, 'PUT')
  initial.document.cards.push(shot, video)
  if (borrowSelection) initial.document.cards.push({ id: 'note', type: 'content.text', text: '试拍留白' })
  await saveA(initial)
  const precheck = await send(source + '/precheck' + query, { card_id: video.id })
  assert.ok(precheck.preview_token, JSON.stringify(precheck.diagnostics))

  const run = await send(source + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: precheck.preview_token })
  const history = () => read(source + '/runtime' + query)
  let recorded
  for (let i = 0; i < 120; i++) {
    recorded = await history()
    if (recorded.runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(250)
  }
  assert.ok(recorded.runs[0]?.nodes[0].result_set_id)

  const selected = await read(source + query)
  selected.document.cards.find(c => c.id === shot.id).production_positions[0].selection = {
    run_id: run.run_id, file_id: recorded.runs[0].nodes[0].outputs[0].file_id, card_id: video.id, position: 0, modality: 'video',
  }
  await saveA(selected)
  await send(source + '/assistant/model' + query, { model_id: 'canvas-project-text' }, 'PATCH')
  const original = await read(source + query)
  const name = original.document.name
  const snapshot = key => read(studio + '/chat/sessions/canvas/' + key + '/snapshot')
  await page.goto(list)
  await page.getByRole('link', { name, exact: true }).click()
  const zoom = view => view.getByLabel('画布缩放比例').textContent()
  await click(page, '缩小')
  const scale = await zoom(page)
  const targets = []
  let saved, session, beforeB
  for (const picture of ['旧方案', '厂房全景']) {
    if (!targets.length) {
      await click(page, '更多操作')
      await click(page, '继续拍摄创作')
    } else {
      const b = targets[0]
      const formal = path + '/shooting-plans/' + b.document.fixed_source.shooting_plan_id
      beforeB = await read(formal)
      const checkB = async () => {
        assert.deepEqual(await read(canvas(b.id) + query), b)
        assert.deepEqual(await read(formal), beforeB)
      }
      const button = name => page.getByRole('button', { name, exact: true })
      await button('打开画布助手').click()
      const input = page.getByRole('textbox', { name: '给画布助手发消息' })
      const ask = async text => {
        await input.fill(text)
        await button('发送消息').click()
      }
      let submitted = 0
      page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/turns')) submitted++
      })
      const ambiguous = '给这章补个镜头'
      await ask(ambiguous)
      await button('在当前画布补充').waitFor()
      const plan = page.getByRole('link', { name: '另建正式拍摄方案' })
      await plan.waitFor()
      await plan.focus()
      await page.keyboard.press('Escape')
      await plan.waitFor({ state: 'hidden' })
      assert.equal(await input.inputValue(), ambiguous)
      assert.equal(submitted, 0)
      assert.equal(received.length, 0)

      assert.deepEqual(await read(source + query), original)
      await checkB()
      await ask(ambiguous)
      await button('在当前画布补充').click()
      await plan.waitFor({ state: 'hidden' })
      assert.equal(await input.inputValue(), '当前画布 · ' + ambiguous)
      await button('发送消息').click()
      const approval = page.getByRole('region', { name: '修改建议', exact: true })
      await approval.waitFor()
      assert.deepEqual(await read(source + query), original)
      await checkB()
      if (process.argv.includes('--switch')) {
        const pending = (await snapshot(trial.id)).history.turns.find(row => row.proposal)
        const route = page.url()
        await send(path + '/canvases/' + trial.id + '/name' + query,
          { name: '改名后的试拍', expected_revision: original.revision }, 'PATCH')
        await page.goto(route.replace(trial.id, b.id))
        await page.locator('article[data-card-id] > header').first().click()
        await checkB()
        assert.deepEqual((await snapshot(b.id)).history.turns, [])
        await button('任务中心').click()
        const drawer = page.getByRole('dialog', { name: '任务中心' })
        await drawer.getByRole('button', { name: /历\s*史/ }).click()
        const historyDialog = page.getByRole('dialog', { name: '任务历史' })
        const task = historyDialog.getByRole('row').filter({ hasText: '视频' }).first()
        await task.getByText('查看', { exact: true }).click({ timeout: 6000 }).catch(async error => {
          console.log(await historyDialog.innerText())
          throw error
        })
        await page.waitForURL(url => url.pathname.endsWith('/' + trial.id) && url.searchParams.get('run') === run.run_id)
        await page.locator('[data-history-node="' + recorded.runs[0].nodes[0].id + '"]').waitFor()
        await page.goto(route)
        await button('打开画布助手').click()
        await approval.waitFor()
        const reopened = await snapshot(trial.id)
        assert.equal(reopened.history.turns.find(row => row.proposal).request_id, pending.request_id)
        assert.equal((await read(source + query)).document.name, '改名后的试拍')
        console.log('返回原画布', trial.id, run.run_id, pending.request_id)
      }
      await click(approval, '同意')
      await page.getByRole('status', { name: '画布执行结果' }).last().waitFor()
      saved = await read(source + query)
      assert.equal(saved.document.storyboard.shots.length, 1)
      const added = saved.document.storyboard.shots[0].card_id
      assert.equal(saved.document.cards.find(c => c.id === added).visible_result.text, '远景看天边微光')
      for (const card of original.document.cards) assert.deepEqual(saved.document.cards.find(c => c.id === card.id), card)
      assert.equal(received.length, 4)
      assert.ok(!JSON.stringify(received).includes(b.id))
      await checkB()
      session = await snapshot(trial.id)
      const proposals = session.history.turns.filter(turn => turn.proposal)
      assert.deepEqual(proposals.map(turn => turn.proposal.groups[0].state), ['applied'])
      console.log('补镜', proposals[0].request_id)
      assert.deepEqual(received.at(-1).filter(m => m.role === 'tool').map(m => m.name),
        ['read_canvas', 'load_canvas_skill', 'preview_canvas_structure'])
      await ask(ambiguous)
      await plan.waitFor()
      assert.equal(submitted, 1)
    }
    const popup = page.waitForEvent('popup')
    await page.getByRole('link', { name: '另建正式拍摄方案' }).click()
    const plan = await popup
    plan.setDefaultTimeout(10000)
    await plan.getByLabel('方案名称', { exact: true }).fill(name)
    await plan.getByText('已确认空清单，可准备空镜', { exact: true }).waitFor()
    await plan.getByRole('textbox', { name: '共同方向' }).fill(picture)
    const save = () => plan.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
    const created = save()
    await click(plan, '保存方案')
    const detail = (await (await created).json()).data
    assert.equal(detail.name, name)
    assert.deepEqual(detail.structured_script, (await read(path)).structured_script)
    assert.equal(detail.requirements.creative_direction, picture)
    await click(plan, '编辑摄影方向')
    await plan.getByLabel('摄影场次').selectOption('mill')
    if (borrowSelection && targets.length) {
      const endpoint = path + '/shooting-plans/' + detail.id
      const selection = saved.document.cards.find(c => c.id === shot.id).production_positions[0].selection
      assert.equal(selection.run_id, run.run_id)
      assert.ok(selection.file_id)
      assert.deepEqual(await read(endpoint + '/assistant'), [])
      await click(plan, '打开方案助手')
      await plan.getByLabel('借用资料').selectOption('card')
      await plan.getByLabel('来源章节').selectOption(id)
      await plan.getByLabel('来源画布').selectOption(trial.id)
      await plan.getByLabel('所选资料').selectOption('0')
      await plan.getByLabel('给方案助手发消息').fill('借用指定文字')
      await click(plan, '发送消息')
      await plan.getByText('仅参考选中文字', { exact: true }).waitFor()
      assert.equal(discussion.length, 2)
      for (const messages of discussion) {
        const payload = JSON.stringify(messages)
        assert.match(payload, /试拍留白/)
        for (const text of [selection.file_id, run.run_id, '车门打开', '雨夜', '远景看天边微光', '请核对晨光空镜'])
          assert.ok(!payload.includes(text), text)
      }
      const turns = await read(endpoint + '/assistant')
      assert.equal(turns.length, 1)
      assert.equal(turns[0].command.borrow.card_id, 'note')
      assert.deepEqual(await read(endpoint), detail)
      assert.deepEqual(await read(source + query), saved)
      assert.deepEqual((await history()).runs, recorded.runs)
      assert.deepEqual((await snapshot(trial.id)).history.turns, session.history.turns)
      console.log('借用后选片、运行及问答保持原样')
    }
    await plan.getByLabel('本场摄影方向').fill('固定全景')
    const direction = save()
    await click(plan, '采用摄影方向')
    assert.ok((await direction).ok())
    await click(plan, '手写一镜')
    await plan.getByLabel('镜头剧本位置').selectOption('dawn')
    const fields = { 创作意图: '以远声衬出寂静', 画面: picture, 声音: '远处一声汽笛', 拍法: '固定机位留白', 预计秒数: '4.5' }
    for (const [label, value] of Object.entries(fields)) await plan.getByLabel(label, { exact: true }).fill(value)
    const written = save()
    await click(plan, '保存镜头')
    const result = (await (await written).json()).data
    await plan.getByLabel('拟交付第 1 场', { exact: true }).check()
    const delivered = plan.waitForResponse(r => r.url().includes('/first-delivery?'))
    await click(plan, '交付并打开新画布')
    const response = await delivered
    assert.ok(response.ok(), await response.text())
    const receipt = (await response.json()).data
    await plan.waitForURL('**/canvases/' + receipt.canvas_id)
    const target = await read(canvas(receipt.canvas_id) + query)
    assert.equal(target.document.fixed_source.shooting_plan_id, detail.id)
    assert.equal(target.document.name, name)
    assert.deepEqual(await read(path + '/shooting-plans/' + detail.id), { ...result, first_delivery: receipt })
    assert.deepEqual((await read(canvas(target.id) + '/runtime' + query)).runs, [])
    assert.ok(!target.document.cards.some(card => [shot.id, video.id].includes(card.id)))
    console.log(detail.id, result.revision, target.id, target.revision, receipt.card_id)
    targets.push(target)

    assert.deepEqual((await snapshot(target.id)).history.turns, [])
    assert.notEqual(await zoom(plan), scale)
    await plan.close()
  }
  assert.equal(new Set([trial.id, ...targets.map(t => t.id)]).size, 3)
  await page.reload()
  assert.equal(await zoom(page), scale)
  const addedId = saved.document.storyboard.shots[0].card_id
  await page.locator('article[data-card-id="' + addedId + '"]').getByText(/远景看天边微光/).first().waitFor()
  assert.deepEqual(await read(source + query), saved)
  assert.deepEqual((await snapshot(trial.id)).history.turns, session.history.turns)
  assert.deepEqual(await read(canvas(targets[0].id) + query), targets[0])
  assert.deepEqual(await read(path + '/shooting-plans/' + beforeB.id), beforeB)
  assert.deepEqual((await history()).runs, recorded.runs)
  assert.equal(received.length, 4)
  assert.equal((await read(controls)).media_calls.length, 1)
  if (trialCheck) {
    // 旧选片为蓝色，新镜头改用红色，按实收像素区分送验材料。
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=128x128:d=5', '-c:v', 'libx264', fixture])
    const plans = await Promise.all(targets.map(t => read(path + '/shooting-plans/' + t.document.fixed_source.shooting_plan_id)))
    const current = await read(source + query)
    const doc = current.document
    const added = doc.cards.find(c => c.id === addedId)
    const prompt = added.visible_result.text
    added.production_positions = shot.production_positions
    added.productions = [{ ...shot.productions[0], model_card_id: 'light' }]
    doc.cards.push({ ...video, id: 'light', prompt: { segments: [{ kind: 'text', id: 'light-text', text: prompt }] } },
      { id: 'check', type: 'review.check', check_model_id: 'view', enabled_categories: ['requirements'],
        acceptance_requirements: [{ id: 'sky', stage: 'post', content: '检查微光远景' }] })
    doc.edges.push({ id: 'sky-edge', source_card: 'light', source_port: 'check_basis', target_card: 'check', target_port: 'check_basis' })
    doc.input_order.check = { check_basis: ['sky-edge'] }
    await saveA(current)
    const ready = await read(source + query)
    const preview = await read(source + '/precheck' + query, { card_id: 'light' })
    assert.ok(preview.preview_token, JSON.stringify(preview.diagnostics))
    const made = await send(source + '/runs' + query, { request_id: crypto.randomUUID(), preview_token: preview.preview_token })
    const check = suffix => source + '/checks/check' + suffix + query
    for (let i = 0; i < 120 && !(await read(check('/products'))).length; i++) await page.waitForTimeout(250)
    const products = await read(check('/products'))
    assert.deepEqual(products.map(p => p.run_id), [made.run_id])
    const product = products[0]
    const runs = (await history()).runs
    assert.deepEqual(runs.find(r => r.id === run.run_id), recorded.runs[0])
    assert.equal(runs.find(r => r.id === made.run_id).nodes[0].outputs[0].file_id, product.file_id)
    const route = '/products/' + [product.run_id, product.node_id, product.position].join('/')
    const basis = await read(check(route))
    assert.equal(basis.estimated_calls, 1)
    assert.deepEqual((await read(controls)).check_calls, [])
    const receipt = await send(check(route + '/runs'), { request_id: crypto.randomUUID(), basis_hash: basis.basis.basis_hash,
      expected_calls: 1, check_model_id: 'view', expected_revision: ready.revision })
    const reports = () => read(check('/reports'))
    for (let i = 0; i < 120 && !(await reports())[0]?.results.length; i++) await page.waitForTimeout(250)
    const [report] = await reports()
    assert.equal(report.id, receipt.id)
    assert.ok(report.results.length)
    await page.reload()
    await page.locator('article[data-card-id="check"]').waitFor()
    assert.deepEqual(await reports(), [report])
    assert.deepEqual((await history()).runs, runs)
    assert.deepEqual(await read(source + query), ready)
    assert.deepEqual((await snapshot(trial.id)).history.turns, session.history.turns)
    for (const [i, target] of targets.entries()) {
      assert.deepEqual(await read(canvas(target.id) + query), target)
      assert.deepEqual(await read(path + '/shooting-plans/' + plans[i].id), plans[i])
      assert.deepEqual((await read(canvas(target.id) + '/runtime' + query)).runs, [])
      assert.deepEqual((await snapshot(target.id)).history.turns, [])
    }
    const calls = await read(controls)
    console.log('试拍', trial.id, addedId, made.run_id, product.file_id, report.id, calls.media_calls, calls.check_calls)
    assert.equal(calls.media_calls.length, 2)
    assert.ok(JSON.stringify(calls.media_calls[1]).includes(prompt))
    assert.equal(calls.check_calls.length, 1)
    assert.equal(calls.check_calls[0].pixels.length, 1)
    const [[red, green, blue]] = calls.check_calls[0].pixels
    assert.ok(red >= 250 && green <= 5 && blue <= 5)
    assert.equal(received.length, 4)
  }
  if (borrowSelection) {
    const target = targets[1]
    const endpoint = path + '/shooting-plans/' + target.document.fixed_source.shooting_plan_id + '/assistant'
    assert.equal((await read(endpoint)).length, 1)
    assert.equal((await snapshot(target.id)).history.plan_turns.length, 1)
    await page.close()
    await read(path + '/canvases/' + trial.id + query + '&expected_revision=' + saved.revision, undefined, 'DELETE')
    assert.deepEqual(await read(endpoint), [])
    assert.deepEqual((await snapshot(target.id)).history.plan_turns, [])
    assert.deepEqual(await read(canvas(target.id) + query), target)
    assert.deepEqual((await read(canvas(target.id) + '/runtime' + query)).runs, [])
    assert.equal(discussion.length, 2)
  }
  console.log(trial.id, run.run_id, saved.revision)
} finally { await cleanup().finally(() => provider.close()) }
