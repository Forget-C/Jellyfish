import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'
import { replay, verifyReplay } from './planReplay.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'


const omission = process.argv.includes('--assistant-omission')
const restructure = process.argv.includes('--assistant-structure')
const add = process.argv.includes('--assistant-add')
const assistant = omission || restructure || add || process.argv.includes('--assistant')
const editFirst = process.argv.includes('--takeover-edit')
const takeover = editFirst || process.argv.includes('--takeover')
const choices = process.argv.includes('--choices')
const retry = process.argv.includes('--retry')
const correct = process.argv.includes('--correct')
const inspect = replay || takeover || process.argv.includes('--inspect')
const compareWait = process.argv.includes('--compare-wait')
const wait = compareWait || process.argv.includes('--wait')
const adopt = replay || takeover || process.argv.includes('--adopt')
const multi = process.argv.includes('--multi')
const carry = multi || process.argv.includes('--carry')
const review = process.argv.includes('--review')
const mixed = process.argv.includes('--mixed')
const direct = process.argv.includes('--direct')
const space = process.argv.includes('--space')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const discussion = []
const provider = assistant && await startAssistant(async messages => {
  discussion.push(JSON.stringify(messages))
  return messages.some(message => message.tool_call_id === 'skill')
    ? { role: 'assistant', content: '请先核对本场范围。' }
    : { role: 'assistant', tool_calls: [{ id: 'skill', index: 0, type: 'function',
        function: { name: 'load_canvas_skill', arguments: JSON.stringify({ skill_id: 'shot-staging' }) } }] }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09a-draft-', port: takeover ? 37170 : choices ? 37128 : retry ? 37127 : correct ? 37126 : inspect ? 37121 : multi ? 37119 : wait ? 37118 : adopt ? 37113 : carry ? 37117 : review ? 37112 : mixed ? 37114 : direct ? 37215 : space ? 37115 : 37111, apiPort: takeover ? 38170 : choices ? 38128 : retry ? 38127 : correct ? 38126 : inspect ? 38121 : multi ? 38119 : wait ? 38118 : adopt ? 38113 : carry ? 38117 : review ? 38112 : mixed ? 38114 : direct ? 38215 : space ? 38115 : 38111,
  ...(compareWait ? { port: 39160, apiPort: 38160 } : {}),
  ...(assistant ? { port: 39129, apiPort: 38129 } : {}),
  ...(omission ? { port: 39230, apiPort: 38230 } : {}),
  ...(restructure ? { port: 39130, apiPort: 38130 } : {}),
  ...(replay ? { port: 37272, apiPort: 38272 } : {}),
  env: { ...(provider ? { CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url } : {}), PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
}).catch(error => { if (provider) provider.close(); throw error })
journey: try {
  console.log(output)
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const scenes = [
    { id: 'mill', location: '工厂', items: [{ id: 'dawn', kind: 'action', text: raw }] },
    { id: 'later', items: [{ id: 'end', kind: 'action', text: '车门打开。' }] },
  ]
  if (wait) scenes.unshift({ id: 'before', items: [{ id: 'opening', kind: 'action', text: '厂门关上。' }] })
  if (mixed) {
    scenes[0].items[0].attributes = { shot_number: '07' }
    scenes[0].items.push({ id: 'b', kind: 'action', text: '灯亮。' },
      { id: 'c', kind: 'action', text: '灯灭。', attributes: { shot_number: '08' } })
  }
  const script = { scenes }
  if (carry) {
    scenes.unshift({ id: 'key', story_time: '晨', items: [{ id: 'hold', kind: 'action', text: '林渡左手持钥匙。' }] },
      { id: 'hurt', story_time: '午', items: [{ id: 'fall', kind: 'action', text: '林渡受伤。' }] })
    scenes[2].participants = [{ id: 'lin', object_id: 'person', name: '林渡' }]
    scenes[2].items[0].participant_ids = ['lin']
    script.objects = [{ id: 'person', name: '林渡', origin: 'manual' }]
  }
  await send(path, { structured_script: script }, 'PATCH')
  const list = url + '&canvases=' + id
  await page.goto(list)
  await click('新建拍摄方案')
  if (!direct) {
    await click('编辑摄影方向')
    await page.getByLabel('摄影场次').selectOption('mill')
    await page.getByLabel('本场摄影方向').fill('固定全景')
    const camera = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
    await click('采用摄影方向')
    assert.equal((await (await camera).json()).data.direction.camera.mill.text, '固定全景')
    await page.getByText('固定全景', { exact: false }).first().waitFor()
  }
  const plans = path + '/shooting-plans'
  let [plan] = await send(plans)
  if (direct) assert.equal(plan, undefined)
  let detail = plan && plans + '/' + plan.id
  if (space) {
    await click('编辑美术与环境')
    await page.getByLabel('美术场次').selectOption('mill')
    await page.getByLabel('本场美术决定').fill('暗厂房')
    await click('采用美术决定')
    await click('整理拍摄空间')
    await page.getByLabel('已知布局与站位').fill('东侧共用门')
    await page.getByLabel('关键布局待核对，暂不供摄影使用').check()
    await click('保存待核对布局')
    await page.getByRole('button', { name: '核对共享空间' }).waitFor()
  }
  if (add || restructure) {
    for (const [picture, seconds] of [['厂门人工全景', '4.5'], ['人工收尾', '3']]) {
      await click('手写一镜')
      await page.getByLabel('镜头剧本位置').selectOption('dawn')
      for (const [label, value] of Object.entries({ 创作意图: '人工留白', 画面: picture, 拍法: '固定', 预计秒数: seconds })) {
        await page.getByLabel(label, { exact: true }).fill(value)
      }
      const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('保存镜头')
      assert.ok((await saving).ok())
    }
  }
  let initial = detail && await send(detail)
  const before = await send(controls)
  const canvases = await send(studio + '/generation-canvases')
  const tasks = await send(api + '/api/v1/film/tasks')
  const preview = async () => {
    await page.getByLabel(wait ? '本次工作第 2 场' : carry ? '本次工作第 3 场' : '本次工作第 1 场').check()
    await page.getByLabel(wait ? '拟生成第 2 场' : carry ? '拟生成第 3 场' : '拟生成第 1 场').check()
    await page.getByLabel(wait ? '仅查阅第 1 场' : '仅查阅第 2 场').check()
    await click('预览分镜范围与费用')
  }
  if (assistant) {
    await click('打开方案助手')
    await page.getByLabel('@专业与场次').selectOption('camera:mill')
    await page.getByLabel('给方案助手发消息').fill(restructure ? '先拆第一镜，再合回这两镜。' : add ? '只在第一镜后补一镜。' : '按本场摄影只生成分镜。')
    await click('发送消息')
    await page.getByText('请先核对本场范围。').first().waitFor({ timeout: 10000 })
    assert.equal(discussion.length, 2)
    assert.ok(discussion[1].includes('shot-staging') && discussion[0].includes(raw))
    if (restructure) {
      const [first, last] = initial.shots
      const propose = async (label, action, prior, ids) => {
        await page.getByLabel('拆镜或合并相邻镜头').selectOption({ label }, { timeout: 4000 })
        if (action === 'split') assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
        assert.equal(await page.getByLabel('建议类型').inputValue(), action)
        assert.equal(await page.getByLabel('建议起镜').inputValue(), ids[0])
        assert.equal(await page.getByLabel('建议止镜').inputValue(), ids.at(-1))
        const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
        await click('授权一次结构建议')
        const response = await receipt
        assert.ok(response.ok(), await response.text())
        assert.deepEqual(response.request().postDataJSON().structure, { action, ids })
        await page.getByRole('button', { name: '采用这条结构建议' }).waitFor({ timeout: 15000 })
        assert.deepEqual(await send(detail), prior)
        const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
        await click('采用这条结构建议')
        const result = (await (await saving).json()).data
        assert.deepEqual(await send(detail), result)
        console.log(action, plan.id, (await response.json()).data.task_id)
        return result
      }
      const split = await propose('拆镜 · 第 1 镜', 'split', initial, [first.id])
      assert.deepEqual(split.shots.map(row => row.duration), [1, 3.5, 3])
      assert.deepEqual(split.shots[2], last)
      for (const row of split.shots.slice(0, 2)) assert.deepEqual(row.item_ids, first.item_ids)
      await page.reload()
      await click(plan.name)
      await click('打开方案助手')
      await page.getByLabel('@专业与场次').selectOption('camera:mill')
      const merged = await propose('合并相邻镜头 · 第 1 镜 + 第 2 镜', 'merge', split, split.shots.slice(0, 2).map(row => row.id))
      assert.deepEqual(merged.shots.map(row => row.duration), [4.5, 3])
      assert.deepEqual(merged.shots[0].item_ids, first.item_ids)
      assert.deepEqual(merged.shots[1], last)
      const after = await send(controls)
      assert.equal(after.direction_calls.length, 4)
      assert.doesNotMatch(JSON.stringify(after.direction_calls), /人工收尾|车门打开/)
      assert.deepEqual(after.video_posts, before.video_posts)
      assert.deepEqual(after.media_calls, before.media_calls)
      assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
      assert.deepEqual(merged.first_delivery, initial.first_delivery)
      break journey
    }
    if (add) {
      assert.equal(await page.getByRole('button', { name: '核对本场分镜生成范围' }).count(), 0)
      const [first, last] = initial.shots
      await page.getByLabel('在此镜后补镜').selectOption(first.id, { timeout: 4000 })
      assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
      const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
      assert.equal(await page.getByLabel('建议类型').inputValue(), 'add')
      assert.equal(await page.getByLabel('建议起镜').inputValue(), first.id)
      assert.equal(await page.getByLabel('建议止镜').inputValue(), first.id)
      await click('授权一次结构建议')
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const task = (await response.json()).data.task_id
      assert.deepEqual(response.request().postDataJSON().structure, { action: 'add', ids: [first.id] })
      await page.getByRole('button', { name: '采用这条结构建议' }).waitFor({ timeout: 15000 })
      assert.deepEqual(await send(detail), initial)
      const saving = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
      await click('采用这条结构建议')
      const result = (await (await saving).json()).data
      assert.equal(result.shots.length, 3)
      assert.deepEqual([result.shots[0], result.shots[2]], [first, last])
      const added = result.shots[1]
      assert.equal(added.picture, '补空厂远景')
      assert.equal(added.duration, 1)
      await page.locator('#plan-shot-' + added.id).waitFor({ timeout: 8000 })
      assert.ok(!await page.getByLabel('建议起镜').isVisible())
      await page.reload()
      await click(plan.name)
      await page.locator('#plan-shot-' + added.id).getByText(/补空厂远景/).first().waitFor({ timeout: 10000 })
      assert.deepEqual(await send(detail), result)
      const after = await send(controls)
      assert.equal(after.direction_calls.length, 2)
      assert.match(JSON.stringify(after.direction_calls), /厂门人工全景/)
      assert.doesNotMatch(JSON.stringify(after.direction_calls), /人工收尾|车门打开/)
      assert.deepEqual(after.video_posts, before.video_posts)
      assert.deepEqual(after.media_calls, before.media_calls)
      assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
      assert.deepEqual(result.position_prompts, initial.position_prompts)
      assert.deepEqual(result.first_delivery, initial.first_delivery)
      console.log('added', plan.id, task, added.id)
      break journey
    }
    await page.getByRole('button', { name: '核对本场分镜生成范围' }).click({ timeout: 4000 })
    assert.ok(await page.getByLabel('拟生成第 1 场').isChecked())
    assert.ok(!await page.getByLabel('本次工作第 2 场').isChecked())
  } else await preview()
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  if (multi) {
    let previous
    for (const [source, subject] of [['hold', '钥匙'], ['fall', '伤势']]) {
      await click('新增承接说明')
      await page.getByLabel('前场条目').selectOption(source)
      await page.getByLabel('承接事项').fill(subject)
      await page.getByLabel('所需依据').selectOption('board')
      const savedNote = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
      await click('仅保存说明')
      previous = (await savedNote).request().postDataJSON().edit_token
      await page.getByText(subject + ' · 前场分镜', { exact: false }).first().waitFor()
    }
    for (const [item, picture, missing] of [['hold', '左手持钥匙', 2], ['fall', '右手受伤', 1]]) {
      assert.ok(await page.getByRole('button', { name: '授权生成本场分镜草案' }).isDisabled())
      assert.equal(await page.getByLabel('等待前场正式分镜').count(), 0)
      assert.equal(await page.getByText(/须补齐正式分镜/).count(), missing)
      await click('返回画布列表')
      await page.goto('about:blank')
      const edit_token = crypto.randomUUID()
      const current = await send(detail + '/editor', { action: 'open', edit_token, previous_token: previous })
      assert.ok(current.writable)
      initial = await send(detail)
      await send(detail, { edit_token, name: initial.name, basis_version: initial.basis_version,
        revision: initial.revision, add_shot: { id: crypto.randomUUID(), item_ids: [item], duration: 4,
          intent: '承接', picture, technique: '近景' } }, 'PUT')
      await send(detail + '/editor', { edit_token, action: 'release' })
      const opened = page.waitForRequest(r => r.url().endsWith('/editor') && r.method() === 'POST' && r.postDataJSON().action === 'open')
      await page.goto(list)
      await click(plan.name)
      await preview()
      previous = (await opened).postDataJSON().edit_token
      assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
    }
    assert.equal(await page.getByText(/须补齐正式分镜/).count(), 0)
    assert.deepEqual((await send(controls)).direction_calls, before.direction_calls)
  } else if (carry) {
    await click('新增承接说明')
    await page.getByLabel('前场条目').selectOption('hold')
    await page.getByLabel('承接事项').fill('钥匙')
    await click('仅保存说明')
    await page.getByText('钥匙 · 剧本状态', { exact: false }).first().waitFor()
    await click('返回画布列表')
    await click(plan.name)
    await preview()
    await page.getByText('钥匙 · 剧本状态', { exact: false }).first().waitFor()
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
    await click('新增承接说明')
    await page.getByLabel('前场条目').selectOption('fall')
    await page.getByLabel('承接事项').fill('伤势')
    await page.getByLabel('所需依据').selectOption('note')
    await page.getByLabel('承接说明正文').fill('右手受伤')
  }
  if (wait) {
    await page.getByLabel('等待前场正式分镜').selectOption('before', { timeout: 4000 })
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  }
  const approve = page.getByRole('button', { name: wait ? '授权等待并自动生成一次' : carry && !multi ? '保存并授权生成本场分镜草案' : '授权生成本场分镜草案' })
  if (space) {
    await page.getByText('请先核对共享拍摄空间，再授权分镜').waitFor({ timeout: 4000 })
    assert.ok(await approve.isDisabled())
    await click('补齐本场空间安排')
    await click('取消整理')
    assert.deepEqual(await send(detail), initial)
    await click('补齐本场空间安排')
    await page.getByLabel('关键布局待核对，暂不供摄影使用').uncheck()
    const savedSpace = page.waitForResponse(r => r.url().includes('/shooting-plans/') && r.request().method() === 'PUT')
    await click('采用共享空间')
    assert.ok((await savedSpace).ok())
    initial = await send(detail)
    assert.equal(initial.direction.spaces[0].conflict, false)
    assert.equal(initial.direction.camera.mill.text, '固定全景')
    assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  }
  await verifyReplay(page, '**/direction-tasks', 'POST', body => ({ ...body, target: 'later' }))
  if (replay) await verifyReplay(page, '**/' + plan.id, 'PUT', body =>
    body.adopt_draft && { ...body, adopt_draft: crypto.randomUUID() })
  if (omission) await send(controls, { report_mode: 'missing-empty-shot' })
  if (mixed) await send(controls, { report_mode: 'hold-draft' })
  if (direct) await page.getByRole('textbox', { name: '本次分镜生成建议' }).fill('保留停顿，先不切反应镜头')
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'), { timeout: 6000 })
  const [response] = await Promise.all([receipt, approve.click({ timeout: 4000 })])
  if (direct) assert.equal(response.request().postDataJSON().suggestion, '保留停顿，先不切反应镜头')
  assert.ok(response.ok(), await response.text())
  const task = (await response.json()).data.task_id
  if (direct) {
    plan = (await send(plans))[0]
    detail = plans + '/' + plan.id
    initial = await send(detail)
    assert.ok(!initial.direction?.camera?.mill && !initial.shots?.length)
  }
  if (carry) {
    initial = await send(detail)
    assert.equal(initial.direction.carry.length, 2)
  }
  const progress = page.getByRole('region', { name: '设计进度' })
  if (wait) {
    await progress.getByRole('button', { name: '撤销等待授权' }).waitFor({ timeout: 6000 })
    assert.deepEqual((await send(controls)).direction_calls, before.direction_calls)
    if (compareWait) {
      const tab = await device()
      await tab.goto(url)
      await tab.getByRole('button', { name: '任务中心', exact: true }).click()
      const center = tab.getByRole('dialog', { name: '任务中心' })
      const card = center.getByRole('group', { name: task })
      await card.waitFor({ timeout: 8000 })
      assert.match(await card.innerText(), /等待前场正式分镜/)
      assert.doesNotMatch(await card.innerText(), /排队中|运行中|%/)
      await center.getByRole('button', { name: /历\s*史/ }).click()
      const history = tab.getByRole('dialog', { name: '任务历史' })
      const row = history.getByRole('row').filter({ hasText: '生成分镜草案' })
      await row.getByText('等待前场正式分镜').waitFor({ timeout: 5000 })
      assert.doesNotMatch(await row.innerText(), /排队中|运行中|%/)
      await tab.close()
    }
    if (process.argv.includes('--withdraw')) {
      const second = await send(detail + '/direction-tasks', { ...response.request().postDataJSON(),
        target: 'later', request_id: crypto.randomUUID() })
      await progress.getByRole('button', { name: '撤回本范围全部未启动的等待授权（1）' }).waitFor({ timeout: 4000 })
      await page.getByLabel('本次工作第 3 场').check()
      await click('刷新设计进度')
      await progress.getByRole('button', { name: '撤回本范围全部未启动的等待授权（2）' }).click({ timeout: 8000 })
      await progress.getByText('已撤回 2 项，未撤回 0 项').waitFor({ timeout: 6000 })
      for (const token of [task, second.task_id]) {
        assert.equal((await send(api + '/api/v1/film/tasks/' + token + '/status')).status, 'cancelled')
      }
      assert.deepEqual((await send(controls)).direction_calls, before.direction_calls)
      assert.deepEqual((await send(controls)).media_calls, before.media_calls)
      assert.deepEqual(await send(detail), initial)
      console.log(id, plan.id, task, second.task_id)
      break journey
    }
    await click('返回画布列表')
    await page.goto('about:blank')
    const edit_token = crypto.randomUUID()
    const previous_token = response.request().postDataJSON().edit_token
    const current = await send(detail + '/editor', { action: 'open', edit_token, previous_token })
    assert.ok(current.writable, JSON.stringify(current))
    initial = await send(detail, { edit_token, name: initial.name, basis_version: initial.basis_version,
      revision: initial.revision, add_shot: { id: crypto.randomUUID(), item_ids: ['opening'], duration: 4,
        intent: '交代起点', picture: '铁门合拢', technique: '全景' } }, 'PUT')
    await send(detail + '/editor', { edit_token, action: 'release' })
    await page.goto(list)
    await click(plan.name)
    await click('查看设计进度')
  }
  if (mixed) {
    const remaining = progress.getByText(/待细化位置 · 2、3/)
    await remaining.waitFor({ timeout: 10000 })
    await click('返回画布列表')
    await click(plan.name)
    await click('查看设计进度')
    await remaining.waitFor({ timeout: 5000 })
    assert.ok((await progress.innerText()).includes('晨光下空厂'))
    assert.equal(await progress.getByRole('button', { name: '采用合格分镜' }).count(), 0)
    assert.equal((await send(controls)).direction_calls.length, 4)
    assert.deepEqual(await send(detail), initial)
    await send(controls, { report_mode: 'release' })
  }
  const verify = async () => {
    await progress.getByText('分镜草案 · 待审', { exact: true }).waitFor({ timeout: 8000 })
    const text = await progress.innerText()
    for (const term of [task.slice(0, 8), '晨光下空厂', '远处一声汽笛', direct ? '静态空镜留白' : '固定全景留白', '以声衬静', raw]) {
      assert.ok(text.includes(term), term)
    }
    assert.ok(text.includes('独立审查完成') && text.includes('未明确无人') && text.includes('注明空镜'), text)
    if (mixed) assert.ok(text.includes('灯亮。') && text.includes('灯灭。'))
    assert.deepEqual(await send(detail), initial)
  }
  await verify()
  if (omission) {
    assert.match(await progress.innerText(), /必须纠正/)
    assert.equal(await progress.getByRole('button', { name: '采用合格分镜' }).count(), 0)
    const { revision, name, basis_version } = initial
    await assert.rejects(send(detail, { edit_token: response.request().postDataJSON().edit_token,
      revision, name, basis_version, adopt_draft: task }, 'PUT'), /没有通过核对的分镜/)
    assert.deepEqual(await send(detail), initial)
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    const after = await send(controls)
    assert.deepEqual(after.video_posts, before.video_posts)
    assert.deepEqual(after.media_calls, before.media_calls)
    console.log('omission blocked', plan.id, task)
    break journey
  }
  await click('返回画布列表')
  await click(plan.name)
  await click('查看设计进度')
  await verify()
  if (omission) {
    assert.match(await progress.innerText(), /必须纠正/)
    assert.equal(await progress.getByRole('button', { name: '采用合格分镜' }).count(), 0)
    const { revision, name, basis_version } = initial
    await assert.rejects(send(detail, { edit_token: response.request().postDataJSON().edit_token,
      revision, name, basis_version, adopt_draft: task }, 'PUT'), /没有通过核对的分镜/)
    assert.deepEqual(await send(detail), initial)
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    const after = await send(controls)
    assert.deepEqual(after.video_posts, before.video_posts)
    assert.deepEqual(after.media_calls, before.media_calls)
    console.log('omission blocked', plan.id, task)
    break journey
  }
  await click('返回画布列表')
  await click('返回')
  await click('任务中心')
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).press('Enter')
  await page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: '生成分镜草案' }).first().getByText('查看', { exact: true }).click()
  await verify()
  await progress.locator('article:focus').filter({ hasText: task.slice(0, 8) }).waitFor({ timeout: 3000 })
  const model = process.env.CANVAS_BROWSER_DATABASE_URL ? 'canvas-project-text' : 'canvas-runtime-text'
  if (!inspect) await send(api + '/api/v1/llm/models/' + model, { capability_profile: { tool_results: false } }, 'PATCH')
  if (takeover) await page.getByText('本窗口正在编辑').waitFor()
  const reopened = wait && page.waitForRequest(r => r.url().endsWith('/editor') && r.method() === 'POST' && r.postDataJSON().action === 'open')
  await page.reload()
  await verify()
  if (adopt) {
    await progress.getByRole('button', { name: '采用合格分镜' }).click({ timeout: 4000 })
    await progress.getByText('已采用 1 镜，待核对 0 镜').waitFor({ timeout: 5000 })
    const saved = await send(detail)
    assert.equal(saved.shots.length, 1)
    assert.equal(saved.shots[0].picture, '晨光下空厂')
    assert.equal(saved.shots[0].sound, '远处一声汽笛')
    assert.deepEqual(saved.adopted_drafts[task], [saved.shots[0].id])
    await page.reload()
    await progress.getByText('已采用 1 镜，待核对 0 镜').waitFor({ timeout: 5000 })
    assert.deepEqual(await send(detail), saved)
  }
  await preview()
  if (inspect) {
    const original = await send(detail)
    await page.getByLabel('审查专业').selectOption('sound', { timeout: 4000 })
    await page.getByLabel('审查镜头').selectOption(original.shots[0].id)
    await click('授权只读审查')
    await progress.getByText('已保存分镜审查 · 已查').waitFor({ timeout: 8000 })
    assert.deepEqual(original, await send(detail))
    const reviewReceipt = progress.getByRole('article').filter({ hasText: '已保存分镜审查' })
    const locate = reviewReceipt.getByRole('button', { name: '定位第 1 镜' })
    await locate.click({ timeout: 4000 })
    await page.locator('article:focus').filter({ hasText: '晨光下空厂' }).waitFor({ timeout: 3000 })
    await page.getByRole('button', { name: '返回定位处' }).click({ timeout: 3000 })
    assert.ok(await locate.evaluate(button => button === document.activeElement))
    const checked = await send(controls)
    assert.equal(checked.direction_calls.length, 5)
    assert.ok(JSON.stringify(checked.direction_calls.at(-1)).includes(original.shots[0].id))
    assert.deepEqual(checked.media_calls, before.media_calls)
    console.log('reviewed', original.shots[0].id)
    if (takeover) {
      await page.getByLabel('遗漏问题与已有尝试').fill('漏掉汽笛尾声')
      await send(controls, { report_mode: 'hold-review' })
      await verifyTakeover({ page, progress, click, id, plan, list, original, detail, canvases, controls, send, before })
    } else if (correct) {
      await page.getByLabel('遗漏问题与已有尝试').fill('漏掉汽笛尾声', { timeout: 4000 })
      if (retry) await page.getByLabel(/有新依据或实质进展/).check({ timeout: 5000 })
      if (choices) await send(controls, { report_mode: 'hold-review' })
      await click('授权补声音并复查')
      if (choices) {
        const pending = progress.getByText(/已保存候选，独立审查未完成 · 待复查/)
        await pending.waitFor({ timeout: 10000 })
        await page.reload()
        await pending.waitFor({ timeout: 6000 })
        assert.ok((await progress.innerText()).includes(retry ? '汽笛尾声' : '汽笛渐弱'))
        assert.equal(await progress.getByRole('button', { name: '采用局部修正' }).count(), 0)
        assert.equal((await send(controls)).direction_calls.length, 8)
        assert.deepEqual(original, await send(detail))
        await send(controls, { report_mode: 'release' })
      }
      await progress.getByText(/汽笛渐弱/).first().waitFor({ timeout: 10000 })
      assert.deepEqual(original, await send(detail))
      assert.equal((await send(controls)).direction_calls.length, retry ? 11 : 8)
      if (choices) {
        await progress.getByLabel('取舍原因').fill('等待声场核对', { timeout: 3000 })
        await progress.getByRole('button', { name: '暂缓修正' }).click({ timeout: 3000 })
        await progress.getByText('已暂缓 · 等待声场核对').waitFor({ timeout: 5000 })
        await page.reload()
        await progress.getByText('已暂缓 · 等待声场核对').waitFor({ timeout: 5000 })
        assert.deepEqual((await send(detail)).shots, original.shots)
      }
      const chosen = page.waitForRequest(r => r.url().includes('/shooting-plans/') && r.method() === 'PUT')
      await progress.getByRole('button', { name: '采用局部修正' }).click({ timeout: 4000 })
      await progress.getByText('已采用 1 镜，待核对 0 镜').nth(1).waitFor({ timeout: 5000 })
      assert.deepEqual((await send(detail)).shots, [{ ...original.shots[0], sound: '远处一声汽笛；汽笛渐弱' }])
      const final = await send(controls)
      assert.equal(final.direction_calls.length, retry ? 11 : 8)
      assert.deepEqual(final.media_calls, before.media_calls)
      console.log('corrected', original.shots[0].id)
      if (choices) {
        const current = await send(detail)
        const next = { id: crypto.randomUUID(), item_ids: current.shots[0].item_ids, picture: '窗外', intent: '远景', technique: '固定', duration: 2 }
        await send(detail, { edit_token: (await chosen).postDataJSON().edit_token, revision: current.revision,
          name: current.name, basis_version: current.basis_version, add_shot: next }, 'PUT')
        const baseline = await send(detail)
        await page.reload()
        await preview()
        await page.getByLabel('审查专业').selectOption('blocking')
        for (const shot of baseline.shots) {
          await page.getByLabel('审查镜头').selectOption(shot.id)
          await page.getByLabel('遗漏问题与已有尝试').fill('汽笛消失时的状态')
          const group = page.locator('details').filter({ hasText: '配套修改' })
          await group.locator('summary').evaluate(node => { node.parentElement.open = true })
          await group.getByRole('checkbox', { name: '走位' }).and(page.locator(':enabled')).check({ timeout: 4000 })
          await click('授权补动作收尾并复查')
          await progress.getByText(/汽笛消失时的状态/).first().waitFor({ timeout: 10000 })
          if (shot === baseline.shots[0]) {
            await progress.getByText(/尚缺合格候选/).waitFor({ timeout: 5000 })
            assert.ok(await progress.getByRole('button', { name: '采用局部修正' }).isDisabled())
          }
        }
        const options = progress.getByRole('checkbox')
        await options.nth(1).waitFor({ timeout: 10000 })
        assert.equal(await progress.getByText(/汽笛消失时的状态/).count(), 1)
        await options.first().check()
        assert.ok(await progress.getByRole('button', { name: '采用局部修正' }).isDisabled())
        await options.nth(1).check()
        await progress.getByLabel('取舍原因').fill('保留原有动作')
        const todo = progress.getByRole('group', { name: '集中核对局部修正' })
        const second = todo.getByRole('button', { name: '定位第 2 镜' })
        await second.click({ timeout: 4000 })
        await page.locator('article:focus').filter({ hasText: '窗外' }).waitFor({ timeout: 3000 })
        await click('查看上一镜')
        await page.locator('article:focus').filter({ hasText: '晨光下空厂' }).waitFor({ timeout: 3000 })
        await click('返回定位处')
        assert.ok(await second.evaluate(button => button === document.activeElement))
        assert.ok(await options.first().isChecked() && await options.nth(1).isChecked())
        assert.equal(await progress.getByLabel('取舍原因').inputValue(), '保留原有动作')
        await progress.getByRole('button', { name: '拒绝修正' }).click()
        await progress.getByText('保留原有动作').first().waitFor({ timeout: 5000 })
        await page.reload()
        await progress.getByText('保留原有动作').first().waitFor({ timeout: 5000 })
        assert.equal(await progress.getByRole('button', { name: '采用局部修正' }).count(), 0)
        assert.deepEqual((await send(detail)).shots, baseline.shots)
        assert.equal((await send(controls)).direction_calls.length, final.direction_calls.length + 6)
        assert.deepEqual((await send(controls)).media_calls, before.media_calls)
        console.log('paired', id, plan.id, next.id)
      }
    }
  } else {
    await page.getByRole('region', { name: '分镜范围预览' }).getByText(/默认文本模型需支持文本输入输出/).waitFor({ timeout: 4000 })
    assert.ok(await page.getByRole('button', { name: '授权生成本场分镜草案' }).isDisabled())
    await click('手写一镜')
    await page.getByLabel('创作意图', { exact: true }).fill('手写仍可用')
    const after = await send(controls)
    if (assistant) {
      assert.equal(response.request().postDataJSON().target, 'mill')
      assert.ok(JSON.stringify(after.direction_calls).includes('固定全景'))
      assert.deepEqual(after.video_posts, before.video_posts)
      assert.deepEqual(await send(detail), initial)
    }
    assert.equal(after.direction_calls.length, mixed ? 7 : 3)
    assert.ok(!JSON.stringify(after.direction_calls).includes('车门打开'))
    if (wait) {
      assert.ok(JSON.stringify(after.direction_calls).includes('铁门合拢'))
      await page.goto('about:blank')
      const edit_token = crypto.randomUUID()
      const editor = await send(detail + '/editor', { action: 'open', edit_token, previous_token: (await reopened).postDataJSON().edit_token })
      assert.ok(editor.writable)
      const revised = await send(detail, { edit_token, name: initial.name, basis_version: initial.basis_version,
        revision: initial.revision, edit_shot: { ...initial.shots[0], duration: 6 } }, 'PUT')
      await send(detail + '/editor', { edit_token, action: 'release' })
      await page.goto(list)
      await click(plan.name)
      await click('查看设计进度')
      await progress.getByText('分镜草案 · 依据已变化', { exact: true }).waitFor({ timeout: 6000 })
      assert.equal(await progress.getByRole('button', { name: '采用合格分镜' }).count(), 0)
      assert.deepEqual(await send(detail), revised)
      assert.deepEqual((await send(controls)).direction_calls, after.direction_calls)
    }
    if (carry) {
      for (const term of ['右手受伤', '左手持钥匙']) assert.ok(JSON.stringify(after.direction_calls).includes(term))
    }
    assert.deepEqual(after.media_calls, before.media_calls)
    assert.deepEqual(await send(studio + '/generation-canvases'), canvases)
    console.log(id, plan.id, task, adopt ? 'adopted' : 'draft remains pending, tools unavailable, manual enabled')
  }
} finally { await cleanup(); if (provider) provider.close() }

async function verifyTakeover({ page, progress, click, id, plan, list, original, detail, canvases, controls, send, before }) {
  const receipt = page.waitForResponse(r => r.url().endsWith('/direction-tasks'))
  await click('授权补声音并复查')
  const accepted = await receipt
  const taskId = (await accepted.json()).data.task_id
  const result = api + '/api/v1/film/tasks/' + taskId + '/result'
  await progress.getByText(/已保存候选，独立审查未完成 · 待复查/).waitFor({ timeout: 12000 })
  const pending = await send(result)
  assert.ok(pending.initiator_user_id)
  const tabs = await Promise.all([device(), device()])
  const claim = tab => tab.getByRole('button', { name: '接管方案' })
  await Promise.all(tabs.map(async tab => {
    await tab.goto(list)
    await tab.getByRole('button', { name: plan.name, exact: true }).click()
    await claim(tab).waitFor()
  }))
  // 仅暂停真实自动保存，等旧窗口确认失权后再放行。
  let writes = 0
  const blocked = page.waitForRequest(r => r.url().endsWith(plan.id) && r.method() === 'PUT')
  const release = Promise.withResolvers()
  await page.route('**/shooting-plans/' + plan.id, async route => {
    if (route.request().method() === 'PUT') {
      writes++
      await release.promise
    }
    await route.continue()
  })
  await page.getByLabel('方案名称').fill('原窗口未存文字')
  await blocked
  const receipts = await Promise.all(tabs.map(async tab => {
    const response = tab.waitForResponse(r => r.url().endsWith('/editor') &&
      r.request().postDataJSON()?.action === 'takeover')
    await claim(tab).click()
    const reply = await response
    return { ...reply.request().postDataJSON(), ...(await reply.json()).data }
  }))
  assert.equal(receipts[0].expected, receipts[1].expected)
  assert.equal(receipts.filter(r => r.writable).length, 1)
  const winner = receipts.findIndex(r => r.writable)
  const read = storyboardRequests(tabs[1 - winner], controls).send
  await tabs[winner].getByRole('button', { name: '查看设计进度' }).click()
  await claim(page).waitFor({ timeout: 6000 })
  const late = page.waitForResponse(r => r.url().endsWith(plan.id) && r.request().method() === 'PUT')
  release.resolve()
  assert.equal((await late).status(), 409)
  await click('核对并复制输入')
  assert.match(await page.getByLabel('本窗口输入').inputValue(), /原窗口未存文字/)
  const old = { edit_token: accepted.request().postDataJSON().edit_token, name: original.name,
    revision: original.revision, basis_version: original.basis_version }
  const correction = { corrections: { action: 'adopt', task_ids: [taskId] } }
  const write = storyboardRequests(tabs[winner], controls).send
  const current = { ...old, edit_token: receipts[winner].edit_token }
  await assert.rejects(read(detail, { ...old, edit_token: receipts[1 - winner].edit_token, name: '竞争落选' }, 'PUT'), /409/)
  const manual = { ...original.shots[0], sound: '人工保留的雨声' }
  if (editFirst) await write(detail, { ...current, edit_shot: manual }, 'PUT')
  await send(controls, { report_mode: 'release' })
  for (let i = 0; i < 40 && (await read(result)).status === 'running'; i++) {
    await delay(250)
  }
  const finished = await read(result)
  assert.equal(finished.status, 'succeeded', finished.error)
  assert.equal(finished.progress, 100)
  assert.equal(finished.result.shots[0].sound, '远处一声汽笛；汽笛渐弱')
  assert.equal(finished.metadata.plan_id, plan.id)
  assert.equal(finished.metadata.revision, original.revision)
  assert.equal(finished.metadata.basis_version, original.basis_version)
  assert.deepEqual(finished.metadata.inspected_shots, [original.shots[0].id])
  assert.equal(finished.usage.stages.initial.requests, 2)
  assert.equal(finished.usage.stages.semantic.requests, 1)
  assert.equal(finished.usage.plan.requests, 8)
  assert.equal(finished.initiator_user_id, pending.initiator_user_id)
  assert.equal(finished.cancel_requested, false)
  await assert.rejects(send(detail, { ...old, ...correction }, 'PUT'), /409/)
  if (editFirst) {
    const updated = await read(detail)
    assert.deepEqual(updated.shots, [manual])
    await assert.rejects(write(detail, { ...current, revision: updated.revision, ...correction }, 'PUT'), /409/)
    assert.deepEqual(await read(detail), updated)
  } else {
    await tabs[winner].getByRole('button', { name: '采用局部修正' }).waitFor({ timeout: 8000 })
    assert.deepEqual(await read(detail), original)
    await write(detail, { ...current, ...correction }, 'PUT')
    assert.deepEqual((await read(detail)).shots, [{ ...original.shots[0], sound: '远处一声汽笛；汽笛渐弱' }])
  }
  const another = detail.slice(0, detail.lastIndexOf('/') + 1) + crypto.randomUUID()
  const separate = { edit_token: crypto.randomUUID(), name: '另一方案', basis_version: old.basis_version }
  const created = await write(another, { ...separate, revision: 0 }, 'PUT')
  await assert.rejects(write(another, { ...separate, revision: created.revision, ...correction }, 'PUT'), /409/)
  assert.deepEqual(await read(another), created)
  assert.equal(writes, 1)
  assert.deepEqual((await send(controls)).video_posts, before.video_posts)
  assert.equal((await send(controls)).direction_calls.length, 8)
  assert.deepEqual((await send(controls)).media_calls, before.media_calls)
  assert.deepEqual(await read(studio + '/generation-canvases'), canvases)
  process.stdout.write(['takeover', id, plan.id, taskId, editFirst ? 'edited first' : 'adopted'].join(' ') + '\n')
}
