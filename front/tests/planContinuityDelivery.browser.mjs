import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const structure = process.argv.includes('--structure')
const closeSaving = process.argv.includes('--close-saving')
const takeover = closeSaving || process.argv.includes('--takeover')
const batch = takeover || structure || process.argv.includes('--batch')
const raw = '清晨，工厂空无一人，远处一声汽笛。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 's09b-continuity-', port: 37114, apiPort: 38114,
  ...(batch && { prefix: 's09b35-', port: 37135, apiPort: 38135 }),
  ...(takeover && { prefix: 's09b56-', port: 37156, apiPort: 38156 }),
  ...(structure && { prefix: 's09b45-', port: 37445, apiPort: 38445 }),
  ...(closeSaving && { prefix: 's10b62-', port: 26202, apiPort: 26203 }),
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: raw, reason: '没有具体人物' }] }) },
})
try {
  console.log(output)
  const page = await device()
  if (takeover) page.setDefaultNavigationTimeout(45000)
  const controls = api + '/test/runtime-controls'
  const { send, headers } = storyboardRequests(page, controls)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '清晨', raw })
  const path = studio + '/chapters/' + id
  const tasks = api + '/api/v1/film/tasks'
  const initialTasks = await send(tasks)
  await click('剧本')
  await click('生成剧本')
  await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
  const saved = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
  await click('保存')
  assert.ok((await saved).ok())
  const objects = [{ id: 'lin', name: '林渡' }, { id: 'jiu', name: '阿旧' }]
  const participants = objects.map(row => ({ ...row, object_id: row.id }))
  const items = [
    { id: 'line', kind: 'dialogue', text: '等我，别走。', participant_ids: ['lin', 'jiu'],
      participation: { lin: { roles: ['speaker'] }, jiu: { roles: ['listener'] } } },
    { id: 'knock', kind: 'action', text: '门外敲三声' },
    { id: 'turn', kind: 'action', text: '第三声结束才转身，镜外转交眼镜', participant_ids: ['lin', 'jiu'] },
  ]
  const scene = { id: 'mill', location: '工厂', participants, items, narrative_form: '交叉叙事', story_time: '昨日回忆' }
  await send(path, { structured_script: { scenes: [scene], objects: objects.map(row => ({ ...row, origin: 'manual' })) } }, 'PATCH')
  const detail = path + '/shooting-plans/' + crypto.randomUUID()
  const edit_token = crypto.randomUUID()
  const base = { edit_token, name: '三声', basis_version: (await send(path)).basis_version }
  const placements = [0, 1, 2].map(start => ({ ordinal: start + 1, position: '门外', start, duration: 0.5, replay: false }))
  let plan = await send(detail, { ...base, revision: 0, direction: { cues: {
    knock: { count: 3, after: '', placements },
    turn: { count: 1, after: 'knock', placements: [{ ordinal: 1, position: '门内', start: 2.6, duration: 0.9, replay: false }] },
  } } }, 'PUT')
  const save = async payload => { plan = await send(detail, { ...base, revision: plan.revision, ...payload }, 'PUT') }
  const staging = {
    players: [{ participant_id: 'lin', alias: '林渡', holding: '受托保管眼镜' },
      { participant_id: 'jiu', alias: '阿旧', belief: '误以为眼镜归林渡',
        spans: [{ id: crypto.randomUUID(), action: '转身', start_seconds: 0.6, end_seconds: 1.5 }] }],
    transfer: { prop: '眼镜', moment: '转身后镜外', giver: 'lin', receiver: 'jiu', from_hand: '右手', to_hand: '左手' },
    ownership: '眼镜归工程师', audience: '观众知道林渡只负责转交',
  }
  for (const [i, picture] of ['林渡开口', '阿旧在第三声结束后转身', '工厂空镜'].entries()) {
    await save({ add_shot: { id: crypto.randomUUID(), item_ids: [['line', 'knock'], ['line', 'knock', 'turn'], ['line']][i],
      source_ranges: [{ line: { scope: '开口' }, knock: { scope: '前两声' } },
        { line: { scope: '继续' }, knock: { scope: '第三声' }, turn: { scope: '第三声结束才转身' } },
        { line: { scope: '尾音' } }][i],
      duration: 2, intent: '走廊人物身份暂不揭示', technique: '切', picture,
      ...(i === 1 && { staging }),
      beats: [{ kind: 'dialogue', item_id: 'line', first: 2*i+1, last: 2*i+2, start: 0, seconds: 2 },
        ...(i === 0 ? [{ kind: 'pause', start: 0.5, seconds: 0.5 }] : [])] } })
  }
  for (const [i, shot] of plan.shots.slice(0, 2).entries()) {
    for (const row of plan.shot_designs[shot.id]) {
      const n = row.content.ordinal
      if (row.target === 'turn') await save({ apply_design: { shot_id: shot.id, source: row.source,
        cue_start: 0.6, status: 'here', note: '第三声结束再转身' } })
      else if ((n === 3) === (i === 1)) await save({ apply_design: { shot_id: shot.id, source: row.source,
        cue_start: n === 2 ? 1 : 0, status: 'here', note: '第' + n + '声' } })
    }
  }
  await send(detail + '/editor', { edit_token, action: 'release' })
  await page.goto(url + '&canvases=' + id)
  await click('三声')
  await page.getByLabel('拟交付第 1 场', { exact: true }).check()
  const baseline = await send(tasks)
  const before = await send(controls)
  assert.deepEqual(plan.shot_issues ?? [], [])
  const pending = page.waitForResponse(r => r.url().includes('/first-delivery?'))
  await click('交付并打开新画布')
  const response = await pending
  assert.ok(response.ok(), await response.text())
  const receipt = (await response.json()).data
  console.log(id, plan.id, plan.revision, receipt)
  await page.waitForURL('**/canvases/' + receipt.canvas_id)
  const canvasUrl = page.url()
  const { send: read } = storyboardRequests(await device(), controls)
  const canvas = await read(studio + '/generation-canvases/' + receipt.canvas_id + '?project_id=canvas-project')
  assert.deepEqual(await read(detail), { ...plan, first_delivery: receipt })
  const rows = receipt.added.map(row => canvas.document.fixed_source.shot_basis[row.card_id])
  assert.deepEqual(rows.map(row => row.shot), plan.shots)
  assert.deepEqual(rows.map(row => row.timing?.lines), [['林渡 · 等我'], ['林渡 · ，别'], ['林渡 · 走。']])
  assert.equal(canvas.revision, receipt.canvas_revision)
  assert.deepEqual(rows.map(row => row.designs.filter(d => d.target === 'knock' && d.status === 'here')
    .map(d => [d.content.ordinal, d.cue_start, d.content.duration])), [[[1, 0, 0.5], [2, 1, 0.5]], [[3, 0, 0.5]], []])
  assert.deepEqual(rows[0].shot.beats[1], { kind: 'pause', start: 0.5, seconds: 0.5 })
  const turn = rows[1].designs.find(row => row.target === 'turn')
  assert.deepEqual([turn.content.after, turn.cue_start, turn.status], ['knock', 0.6, 'here'])
  assert.equal(rows[1].shot.staging.players[1].spans[0].start_seconds, 0.6)
  assert.deepEqual(rows.flatMap(row => row.shot.staging?.transfer ?? []), [staging.transfer])
  assert.deepEqual(rows[1].shot.staging.players.map(p => [p.holding, p.belief]), [['受托保管眼镜', undefined], ['', '误以为眼镜归林渡']])
  assert.equal(rows[1].shot.staging.ownership, staging.ownership)
  assert.equal(rows[1].shot.staging.audience, staging.audience)
  assert.equal(rows[2].shot.picture, '工厂空镜')
  assert.deepEqual(canvas.document.cards.map(card => card.type).sort(), ['content.basis', 'content.character', 'content.character', 'content.place', ...Array(3).fill('direction.shot')])
  assert.deepEqual(canvas.document.cards.filter(c => c.type === 'content.character').map(c => c.name).sort(), ['林渡', '阿旧'])
  for (const name of ['经典深色', '雾蓝微渐变', '雾蓝纯色']) {
    await page.getByRole('button', { name: '画布配色', exact: true }).press('Enter')
    await page.getByRole('menuitemradio', { name, exact: true }).click()
    await page.screenshot({ path: output + '/' + name + '.png' })
  }
  await page.getByText('林渡开口', { exact: false }).first().dblclick({ timeout: 8000 })
  await page.locator('summary').filter({ hasText: '交付依据' }).click({ timeout: 4000 })
  const visible = page.getByRole('region', { name: '交付依据' })
  assert.match(await visible.innerText(), /昨日回忆.*交叉叙事.*走廊人物身份暂不揭示.*对白 1–2.*停顿.*林渡 · 等我/s)
  assert.match(await visible.innerText(), /第 1 次.*门外.*持续秒数 0.5.*镜内起点 0 秒.*第 2 次.*镜内起点 1 秒/s)
  await visible.getByText('林渡 · 等我', { exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: output + '/desktop.png' })
  await page.setViewportSize({ width: 375, height: 768 })
  await page.screenshot({ path: output + '/mobile.png' })
  assert.ok(await visible.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
  if (batch) {
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.goto(url + '&canvases=' + id)
    await send(detail + '/editor', { edit_token, action: 'open' })
    const [first, middle, last] = plan.shots
    await save({ edit_shot: { ...first, beats: [{ ...first.beats[0], last: 3, seconds: 2 }] } })
    await save({ edit_shot: { ...middle, beats: [{ ...middle.beats[0], first: 4 }], staging: { ...staging, transfer: { ...staging.transfer, to_hand: '右手' } } } })
    await save({ edit_shot: { ...last, intent: '留白', technique: '缓推' } })
    await send(detail + '/editor', { edit_token, action: 'release' })
    const canvasPath = studio + '/generation-canvases/' + receipt.canvas_id + '?project_id=canvas-project'
    const document = structuredClone(canvas.document)
    const [a, b, c] = receipt.added.map(row => row.card_id)
    document.cards.find(card => card.id === c).design_requirements.cinematography = '手持'
    if (structure) {
      document.cards.push({ id: 'source', type: 'content.text', text: '手工备注' }, { id: 'draft', type: 'model.text' })
      document.edges = [{ id: 'manual', source_card: 'source', source_port: 'text', target_card: 'draft', target_port: 'text' }]
      document.input_order = { draft: { text: ['manual'] } }
      document.cards.find(card => card.id === c).name = '镜头 1'
      document.cards.find(card => card.id === a).name = '镜头 3'
    }
    await send(canvasPath, { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }, 'PUT')
    const ready = await read(canvasPath)
    const opening = page.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'open')
    await page.getByRole('listitem').filter({ has: page.getByRole('link', { name: '三声', exact: true }) })
      .getByRole('button', { name: '拍摄设计' }).click({ timeout: 6000 })
    let editor = await opening
    await click('查看设计差异')
    const panel = page.getByRole('region', { name: '设计差异' })
    const filter = panel.getByLabel('筛选专业')
    await filter.waitFor({ timeout: 5000 })
    assert.match(await panel.innerText(), /已选 0.*未决 3/)
    const conflict = panel.getByLabel('冲突取舍')
    await conflict.selectOption('custom')
    await panel.getByLabel('自定义内容').fill('轻微手持')
    await filter.selectOption('continuity')
    const linked = panel.getByRole('checkbox', { name: /配套/ })
    await linked.check()
    assert.match(await panel.innerText(), /林渡.*等我.*眼镜/s)
    await panel.getByLabel('筛选场次').selectOption('1')
    await panel.getByLabel('筛选镜头').selectOption(c)
    assert.match(await panel.innerText(), /筛选结果 0.*已选 2.*未决 1/)
    await panel.getByLabel('筛选镜头').selectOption(b)
    assert.ok(await linked.isChecked())
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    await panel.getByLabel('筛选镜头').selectOption('')
    await filter.selectOption('')
    assert.equal(await panel.getByLabel('自定义内容').inputValue(), '轻微手持')
    await click('收起设计差异')
    assert.deepEqual(await read(canvasPath), ready)
    assert.deepEqual(await read(detail), plan)
    const viewer = await device()
    await viewer.goto(url + '&canvases=' + id)
    await viewer.getByRole('listitem').filter({ has: viewer.getByRole('link', { name: '三声', exact: true }) })
      .getByRole('button', { name: '拍摄设计' }).click()
    await viewer.getByRole('button', { name: '接管方案' }).waitFor()
    await viewer.getByRole('button', { name: '查看设计差异' }).click()
    const readonly = viewer.getByRole('region', { name: '设计差异' })
    await readonly.getByLabel('筛选专业').selectOption('continuity')
    assert.match(await readonly.innerText(), /林渡.*等我.*眼镜/s)
    assert.equal(await readonly.locator('input,textarea,button:has-text("更新画布")').count(), 0)
    const openCanvas = async () => {
      const pending = viewer.waitForEvent('popup')
      await viewer.evaluate(() => { window.open('about:blank') })
      const tab = await pending
      await tab.goto(canvasUrl)
      await tab.getByRole('button', { name: '画布配色', exact: true }).waitFor({ timeout: 10000 })
      return tab
    }
    if (takeover) {
      await click('查看设计差异')
      await conflict.selectOption('custom')
      await panel.getByLabel('自定义内容').fill('原窗口未存的手持要求')
      await linked.check()
      const claim = async tab => {
        const pending = tab.waitForResponse(r => r.url().endsWith('/editor') && r.request().postDataJSON()?.action === 'takeover')
        await tab.getByRole('button', { name: '接管方案' }).click()
        const response = await pending
        assert.ok((await response.json()).data.writable)
        return response
      }
      // 同浏览器的画布仍由原标签编辑，取得方案编辑权不等于接管画布。
      const holder = await openCanvas()
      await claim(viewer)
      assert.equal(await readonly.getByRole('button', { name: '更新画布' }).count(), 0)
      const observer = await openCanvas()
      await observer.getByRole('button', { name: '取得编辑权' }).waitFor({ timeout: 8000 })
      assert.equal(await holder.getByRole('button', { name: '取得编辑权' }).count(), 0)
      await Promise.all([holder.close(), observer.close()])
      await page.getByRole('button', { name: '接管方案' }).waitFor({ timeout: 8000 })
      assert.equal(await panel.getByRole('button', { name: '更新画布' }).count(), 0)
      await click('核对并复制输入')
      assert.match(await page.getByLabel('本窗口输入').inputValue(), /原窗口未存的手持要求/)
      const stale = await page.request.post(detail + '/apply-design?project_id=canvas-project', { headers: headers(), data: {
        revision: plan.revision, edit_token: editor.request().postDataJSON().edit_token, canvas_revision: ready.revision,
        basis_version: plan.basis_version, selected: { [a]: ['continuity'], [b]: ['continuity'] },
      } })
      assert.equal(stale.status(), 409, await stale.text())
      assert.deepEqual(await read(canvasPath), ready)
      assert.deepEqual(await read(detail), plan)
      editor = await claim(page)
      await page.getByText('本窗口正在编辑').waitFor()
      assert.equal(await panel.getByRole('button', { name: '更新画布' }).count(), 0)
    }
    if (!takeover) await viewer.close()
    assert.deepEqual(await read(canvasPath), ready)
    await click('查看设计差异')
    const commit = async expected => {
      const pending = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
      await click('更新画布')
      const response = await pending
      assert.ok(response.ok(), await response.text())
      const result = (await response.json()).data
      const operation = response.request().postDataJSON()
      assert.ok(operation.request_id)
      assert.deepEqual(await send(response.url(), operation), result)
      assert.deepEqual(await read(detail + '/increment-receipts/' + operation.request_id + '?project_id=canvas-project'), result)
      console.log('配套核对', operation.request_id, result)
      assert.deepEqual(result.applied, expected)
      const saved = await read(canvasPath)
      assert.equal(saved.revision, result.canvas_revision)
      await panel.getByRole('status').last().waitFor({ timeout: 5000 })
      return saved
    }
    await panel.getByRole('checkbox', { name: /创作意图/ }).check()
    if (!structure && !takeover) {
      await linked.check()
      await conflict.selectOption('custom')
      await panel.getByLabel('自定义内容').fill('临时手持')
      const notes = structuredClone(ready.document)
      notes.cards.push({ type: 'content.text', id: 'note', text: '不影响设计' })
      await read(canvasPath, { request_id: crypto.randomUUID(), expected_revision: ready.revision, document: notes }, 'PUT')
      const stale = page.waitForResponse(r => r.url().includes('/apply-design') && r.request().method() === 'POST')
      await click('更新画布')
      assert.equal((await stale).status(), 409)
      await panel.getByText('当前画布 · ' + (ready.revision + 1), { exact: false }).first().waitFor({ timeout: 5000 })
      assert.ok(await linked.isChecked())
      assert.equal(await panel.getByLabel('自定义内容').inputValue(), '临时手持')
      assert.ok(await panel.getByRole('checkbox', { name: /创作意图/ }).isChecked())
      await linked.uncheck()
      await conflict.selectOption('')
    }
    const partial = await commit({ [c]: ['intent'] })
    const command = { revision: plan.revision, edit_token: editor.request().postDataJSON().edit_token,
      canvas_revision: partial.revision, basis_version: plan.basis_version, selected: { [a]: ['continuity'] } }
    const rejected = await page.request.post(detail + '/apply-design?project_id=canvas-project', { data: command, headers: headers() })
    assert.equal(rejected.status(), 409, await rejected.text())
    assert.deepEqual(await read(canvasPath), partial)
    assert.deepEqual(partial.document.fixed_source, ready.document.fixed_source)
    await click('收起设计差异')
    await click('查看设计差异')
    await linked.check()
    const applied = await commit({ [a]: ['continuity'], [b]: ['continuity'] })
    assert.equal(applied.document.fixed_source.shot_basis[a].timing.lines[0], '林渡 · 等我，')
    assert.equal(applied.document.fixed_source.shot_basis[b].shot.staging.transfer.to_hand, '右手')
    assert.deepEqual(applied.document.fixed_source.shot_basis[a].initial_continuity.shot, first)
    assert.deepEqual(applied.document.fixed_source.shot_basis[b].initial_continuity.shot, middle)
    assert.equal(applied.document.cards.find(card => card.id === c).design_requirements.cinematography, '手持')
    assert.equal(applied.document.cards.find(card => card.id === c).narrative_role.text, '留白')
    assert.deepEqual((await read(detail)).first_delivery, receipt)
    assert.equal(await linked.count(), 0)
    if (closeSaving) {
      const { closeDuringSave } = await import('./closeDuringSave.mjs')
      await closeDuringSave({ openCanvas, device, canvasUrl, canvasPath, applied, read })
      assert.deepEqual(await read(detail), { ...plan, applied_designs: { [c]: { intent: '留白' } } })
    }
    if (!structure && !takeover) {
      assert.equal(applied.delivery_undo_revision, applied.revision)
      const modified = structuredClone(applied.document)
      modified.cards.find(card => card.id === c).narrative_role.text = '另一设备的留白'
      await send(canvasPath, { request_id: crypto.randomUUID(), expected_revision: applied.revision, document: modified }, 'PUT')
      const latest = await read(canvasPath)
      const undo = await send(detail + '/undo-delivery?project_id=canvas-project&canvas_id=' + applied.id +
        '&canvas_revision=' + latest.revision + '&delivery_revision=' + applied.revision, {})
      assert.deepEqual(undo.restored.sort(), [a, b].sort())
      const restored = await read(canvasPath)
      assert.deepEqual(restored.document.fixed_source, partial.document.fixed_source)
      assert.deepEqual(restored.document.cards, modified.cards)
      assert.equal(restored.delivery_undo_revision, undefined)
      assert.deepEqual((await read(detail)).shots, plan.shots)
      console.log('撤销配套', undo)
    }
    if (structure) {
      assert.deepEqual(applied.document.edges, ready.document.edges)
      assert.deepEqual(applied.document.cards.map(c => [c.id, c.name]), ready.document.cards.map(c => [c.id, c.name]))
      const token = command.edit_token
      const [left, right, end] = plan.shots
      await save({ edit_token: token, merge_shots: { first: right.id, second: end.id, id: crypto.randomUUID(), technique: '跟拍' } })
      const parts = [0, 1].map(i => ({ ...left, id: crypto.randomUUID(), duration: 1,
        picture: i ? '第二声' : '第一声', beats: [{ ...left.beats[0], first: i ? 2 : 1, last: i ? 3 : 1, seconds: 1 }] }))
      await save({ edit_token: token, split_shot: { shot_id: left.id, kind: 'dialogue', note: '两声分镜', parts,
        second_designs: plan.shot_designs[left.id].filter(d => d.cue_start === 1).map(d => d.source) } })
      assert.deepEqual(await read(detail), plan)
      const cues = plan.shots.flatMap(s => plan.shot_designs[s.id].filter(d => d.status === 'here').map(d => [d.target, d.content.ordinal, d.cue_start]))
      console.log('结构', plan.revision, cues, plan.shot_issues)
      assert.deepEqual(cues.filter(([target]) => target === 'knock').map(d => d[1]), [1, 2, 3])
      assert.deepEqual(cues.filter(([target]) => target === 'turn'), [['turn', 1, 0.6]])
      assert.equal(plan.shots.filter(s => s.staging?.transfer).length, 1)
      const add = async (shot, reviewed_canvas_revision) => page.request.post(detail + '/add-shots?project_id=canvas-project', {
        headers: headers(), data: { reviewed_canvas_revision, basis_version: plan.basis_version, edit_token: token, revision: plan.revision, scene_id: 'mill', shot_id: shot.id, position_ids: [] } })
      for (const shot of [parts[0], plan.shots[2]]) {
        const response = await add(shot)
        assert.equal(response.status(), 409, await response.text())
        assert.match(await response.text(), /拆合/)
      }
      const stale = await page.request.post(detail + '/add-shots?project_id=canvas-project', {
        headers: headers(), data: { basis_version: plan.basis_version, edit_token: token, revision: plan.revision,
          reviewed_canvas_revision: applied.revision - 1, scene_id: 'mill', shot_id: parts[0].id, position_ids: [],
          additional: plan.shots.slice(1).map(s => ({ scene_id: 'mill', shot_id: s.id, position_ids: [] })) } })
      assert.equal(stale.status(), 409, await stale.text())
      const incomplete = await add(parts[0], applied.revision)
      assert.equal(incomplete.status(), 409, await incomplete.text())
      await click('收起设计差异')
      await click('查看设计差异')
      const review = panel.getByRole('region', { name: '拆合核对' })
      await review.waitFor({ timeout: 5000 })
      assert.match(await review.innerText(), /拆镜.*第一声.*第二声/s)
      assert.match(await review.innerText(), /合镜.*眼镜.*手持/s)
      for (const [i, source] of [a, a, b + ' + ' + c].entries())
        assert.ok((await review.innerText()).includes(source + ' → ' + plan.shots[i].id))
      await click('收起设计差异')
      assert.deepEqual(await read(canvasPath), applied)
      assert.deepEqual(await read(detail), plan)
      await click('查看设计差异')
      await review.waitFor({ timeout: 5000 })
      const saving = page.waitForResponse(r => r.url().includes('/add-shots?') && r.request().method() === 'POST')
      await click('保留原卡，整组加入新镜设计')
      const added = await saving
      assert.ok(added.ok(), await added.text())
      const result = (await added.json()).data
      const operation = added.request().postDataJSON()
      assert.ok(operation.request_id)
      assert.deepEqual(await send(added.url(), operation), result)
      const changed = await page.request.post(added.url(), {
        headers: headers(), data: { ...operation, reviewed_canvas_revision: result.canvas_revision },
      })
      assert.equal(changed.status(), 409)
      assert.match(await changed.text(), /交付操作/)
      console.log('整组新增', operation.request_id, result)
      const updated = await read(canvasPath)
      assert.equal(updated.revision, applied.revision + 1)
      assert.equal(result.canvas_revision, updated.revision)
      assert.deepEqual((await read(detail)).additions.at(-1), result)
      assert.deepEqual(result.added.map(item => item.shot_id), plan.shots.map(s => s.id))
      const fresh = result.added.map(row => updated.document.fixed_source.shot_basis[row.card_id])
      assert.deepEqual(fresh.map(b => b.shot), plan.shots)
      assert.deepEqual(fresh.flatMap(b => b.designs.filter(d => d.status === 'here').map(d => [d.target, d.content.ordinal, d.cue_start])), cues)
      assert.deepEqual(updated.document.edges, applied.document.edges)
      for (const old of applied.document.cards) assert.deepEqual(updated.document.cards.find(c => c.id === old.id), old)
    }
  }
  console.log('准备任务数', initialTasks.items.length, baseline.items.length)
  console.log('分析、方向、媒体请求数', before.analysis_calls.length, before.direction_calls?.length ?? 0, before.media_calls.length)
  assert.deepEqual(await read(tasks), baseline)
  const after = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls', 'calls', 'check_calls', 'video_posts', 'video_queries', 'video_downloads']) assert.deepEqual(after[key], before[key])
} finally { await cleanup() }
