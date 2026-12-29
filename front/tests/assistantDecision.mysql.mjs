import assert from 'node:assert/strict'
import { requireAssistantTestDatabase } from './assistantTestDatabase.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

requireAssistantTestDatabase()
const received = []
const separation = process.argv.includes('--active-turn')
const batch = process.argv.includes('--batch')
const amendment = process.argv.includes('--amendment')
const race = process.argv.includes('--race')
const port = race ? 48268 : amendment ? 48223 : batch ? 48222 : separation ? 48257 : 48220
const gate = { entered: Promise.withResolvers(), release: Promise.withResolvers() }
const provider = await startAssistant(async (messages, turn) => {
  received.push(messages)
  if (separation && JSON.stringify(turn[0]).includes('只检查轮次停止')) {
    gate.entered.resolve()
    await gate.release.promise
    return { role: 'assistant', content: '迟到的回复' }
  }
  if (separation && JSON.stringify(turn[0]).includes('单独核对另一画布')) {
    return { role: 'assistant', content: '已收到。' }
  }
  const call = (name, args, id = name) => ({ role: 'assistant', tool_calls: [
    { id, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } },
  ] })
  if (!turn.some(item => item.tool_call_id === 'read_canvas')) return call('read_canvas', { view: 'detail' })
  const detail = turn.find(item => item.tool_call_id === 'read_canvas')
  if (amendment && /改慢些|疾步/.test(JSON.stringify(turn[0]))) {
    if (turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return { role: 'assistant', content: '已预演。' }
    const slower = JSON.stringify(turn[0]).includes('改慢些')
    const action = { kind: 'add_card', reference: 'pace', card: { kind: 'add_text_card', text: slower ? '慢步' : '疾步' } }
    return call('preview_canvas_changes', { groups: slower ? [{ title: '放慢', changes: [action] }] : [
      { title: '调整光照', changes: [{ kind: 'edit_field', change: { card_id: 'light', target: { kind: 'card_text' }, text: '柔和' } }] },
      { title: '步速连线', changes: [
        action,
        { kind: 'add_card', reference: 'shot', card: { kind: 'add_model_card', modality: 'text', prompt: '近景' } },
        { kind: 'connect_cards', source_card: 'pace', source_port: 'text', target_card: 'shot', target_port: 'text' },
      ] },
      { title: '调整天气', changes: [{ kind: 'edit_field', change: { card_id: 'weather', target: { kind: 'card_text' }, text: '晴天' } }] },
    ] })
  }
  if (amendment && /改慢|雨势加快/.test(JSON.stringify(turn[0]))) {
    if (turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return { role: 'assistant', content: '已预演。' }
    const slower = JSON.stringify(turn[0]).includes('改慢')
    const items = slower ? [['weather', '缓慢飘雨']] : [['light', '柔和'], ['weather', '疾雨']]
    return call('preview_canvas_changes', { groups: items.map(([card_id, text]) => ({
      title: '调整为' + text, changes: [{ kind: 'edit_field', change: { card_id, target: { kind: 'card_text' }, text } }],
    })) })
  }
  if (JSON.stringify(turn[0]).includes('解除两卡采用')) {
    if (turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return { role: 'assistant', content: '已预演。' }
    return call('preview_canvas_changes', { groups: [
      ...['A', 'B'].map(card_id => ({ title: '取消' + card_id, changes: [
        { kind: 'remove', card_id, target: { kind: 'release_binding', binding_id: 'selected-image' } },
      ] })),
      { title: '调整光照', changes: [{ kind: 'edit_field', change: { card_id: 'light', target: { kind: 'card_text' }, text: '柔和' } }] },
    ] })
  }
  if (JSON.stringify(turn[0]).includes('新建连线')) {
    if (turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return { role: 'assistant', content: '已预演。' }
    return call('preview_canvas_changes', { groups: [
      { title: '调整光照', changes: [{ kind: 'edit_field', change: { card_id: 'light', target: { kind: 'card_text' }, text: '柔和' } }] },
      { title: '调整天气', changes: [{ kind: 'edit_field', change: { card_id: 'weather', target: { kind: 'card_text' }, text: '晴天' } }] },
      { title: '镜头连线', changes: [
        { kind: 'add_card', reference: 'script', card: { kind: 'add_text_card', text: '窗前' } },
        { kind: 'add_card', reference: 'shot', card: { kind: 'add_model_card', modality: 'text', prompt: '近景' } },
        { kind: 'connect_cards', source_card: 'script', source_port: 'text', target_card: 'shot', target_port: 'text' },
      ] },
    ] })
  }
  if (detail.content.includes('夜雨')) {
    if (!turn.some(item => item.tool_call_id === 'preview_canvas_changes')) return call('preview_canvas_changes', {
      groups: [['light', '柔和'], ['weather', '晴天']].map(([card_id, text]) => ({
        title: '调整为' + text, changes: [{ kind: 'edit_field', change: { card_id, target: { kind: 'card_text' }, text } }],
      })),
    })
    if (turn.some(item => item.tool_call_id === 'ask_canvas_question') && !turn.some(item => item.tool_call_id === 'material')) return call('ask_canvas_question', {
      question: '选哪份天气素材？', options: ['雨景', '晴空'],
    }, 'material')
    if (!turn.some(item => item.tool_call_id === 'ask_canvas_question')) return call('ask_canvas_question', {
      question: '同意暖色方向吗？', options: ['可以', '不要'],
    })
  }
  if (detail.content.includes('明亮') && !turn.some(item => item.tool_call_id === 'preview_canvas_changes')) {
    return call('preview_canvas_changes', { groups: [{ title: '调整光照', changes: [{ kind: 'edit_field',
      change: { card_id: 'light', target: { kind: 'card_text' }, text: '柔和' },
    }] }] })
  }
  if (JSON.stringify(turn[0]).includes('向右移动') && !turn.some(item => item.tool_call_id === 'layout')) {
    const position = JSON.parse(detail.content).layout_positions?.light ?? { x: 0, y: 0 }
    return call('preview_canvas_layout', { card_ids: ['light'], placement: {
      kind: 'move', positions: { light: { x: position.x + 70, y: position.y } },
    } }, 'layout')
  }
  return { role: 'assistant', content: '已收到。' }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'assistant-decision-', port, apiPort: port - 1000, env: {
    CANVAS_BROWSER_ASSISTANT_PROVIDER: provider.url, CANVAS_ASSISTANT_FRAME: '1', CANVAS_DIRECT_CHECK: '1',
    CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1',
    CANVAS_FREE_TRIAL_IMAGES: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: '1',
  },
}).catch(error => { provider.close(); throw error })
try {
  console.log(output)
  const page = await device()
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  // 流式文字可能早于业务回执可见，以独立重读的已完成轮次为准。
  const completed = async (id, index) => {
    for (let i = 0; i < 100; i++) {
      const session = await send(studio + '/chat/sessions/canvas/' + id + '/snapshot')
      const turn = session.history.turns[index]
      if (turn && (!turn.confirmation_submission || turn.confirmation_outcomes?.length)) return turn
      await page.waitForTimeout(150)
    }
    assert.fail('没有收到助手完成回执')
  }
  await page.goto(origin)
  const light = { id: 'light', type: 'content.text', text: '明亮' }
  const open = async id => {
    await page.goto(origin + '/canvases/' + id)
    await page.getByRole('button', { name: '打开画布助手' }).click()
  }
  const create = async (name, withWeather = false) => {
    const canvas = await send(studio + '/generation-canvases', { name })
    const url = studio + '/generation-canvases/' + canvas.id
    const cards = [light]
    const display_titles = { 'card:light': '光照' }
    if (withWeather) {
      cards.push({ id: 'weather', type: 'content.text', text: '夜雨' })
      display_titles['card:weather'] = '天气'
    }
    await send(url, { request_id: crypto.randomUUID(), expected_revision: canvas.revision,
      document: { ...canvas.document, cards, display_titles } }, 'PUT')
    await open(canvas.id)
    return { id: canvas.id, url }
  }
  const canvas = await create('气象')
  const { url } = canvas
  const composer = page.getByRole('textbox', { name: '给画布助手发消息' })
  const speak = async text => {
    await composer.fill('')
    await composer.fill(text)
    if (separation || amendment) await page.getByRole('button', { name: '发送消息', exact: true }).click()
    else await composer.press('Enter')
  }
  await speak('光照改为柔和')
  const proposal = await completed(canvas.id, 0)
  assert.equal(proposal.proposal.after, '柔和')
  const details = page.locator('summary').filter({ hasText: '查看差异' })
  const held = page.getByText('请在当前确认卡中选择，完成核对后统一提交。', { exact: true })
  await details.waitFor()
  await speak('同意')
  await held.waitFor()
  assert.equal((await send(url)).document.cards[0].text, '明亮')
  await details.click()
  const count = received.length
  await speak('可以')
  const receipt = await completed(canvas.id, 1)
  assert.match(receipt.text, /可以/)
  assert.equal(receipt.confirmation_outcomes[0].source_id, proposal.request_id)
  assert.equal(receipt.confirmation_outcomes[0].status, 'applied')
  assert.equal(received.length, count)
  const reader = await device()
  const read = storyboardRequests(reader, api + '/test/runtime-controls').send
  assert.equal((await read(url)).document.cards[0].text, '柔和')
  const history = (await read(studio + '/chat/sessions/canvas/' + canvas.id + '/snapshot')).history.turns
  assert.equal(history[0].proposal.groups[0].state, 'applied')
  assert.equal(history[1].text, '可以')
  assert.deepEqual(history[1].confirmation_outcomes[0].card_ids, ['light'])
  console.log(canvas.id, proposal.request_id, receipt.request_id)

  if (race) {
    for (const actions of [['approve', 'approve'], ['approve', 'reject'], ['reject', 'approve']]) {
      const scene = await create('竞争', true)
      await speak('调整光照与天气，新建连线')
      const source = await completed(scene.id, 0)
      const session = studio + '/chat/sessions/canvas/' + scene.id
      const endpoint = session + '/proposals/' + source.request_id
      const snapshot = async () => (await read(session + '/snapshot')).history.turns[0]
      const initial = await read(scene.url)
      const [lightGroup, weather] = (await snapshot()).proposal.groups
      const calls = received.length
      const bodies = actions.map(action => ({
        action, expected_revision: initial.revision, group_ids: [lightGroup.id], decision_id: crypto.randomUUID(),
      }))
      // 两端同时提交并丢弃回执，再由另一端按原号重送查回。
      const submit = (tab, data) => tab.request.post(endpoint, { data })
      await Promise.all([page, reader].map(async (tab, i) => (await submit(tab, bodies[i])).dispose()))
      const decided = await snapshot()
      assert.equal(decided.approval_audit.length, 1)
      const [decision] = decided.approval_audit
      const attempts = await Promise.all([reader, page].map((tab, i) => submit(tab, bodies[i])))
      const statuses = attempts.map(item => item.status())
      console.log(scene.id, actions, statuses, (await snapshot()).approval_audit)
      assert.deepEqual([...statuses].sort(), [200, 409])
      const winner = bodies[statuses.indexOf(200)]
      assert.equal(decision.action, winner.action)
      assert.deepEqual(decision.group_ids, [lightGroup.id])
      assert.equal(decision.outcome, winner.action === 'approve' ? 'applied' : 'rejected')
      if (winner.action === 'approve') assert.equal(decision.executor, 'canvas-edit-worker')
      const replay = data => submit(reader, data)
      assert.equal((await replay({ ...winner, group_ids: [weather.id] })).status(), 409)
      assert.equal((await replay({ ...winner, action: winner.action === 'approve' ? 'reject' : 'approve' })).status(), 409)
      const updated = await read(scene.url)
      assert.equal(updated.document.cards[0].text, winner.action === 'approve' ? '柔和' : '明亮')
      assert.equal(updated.revision, initial.revision + Number(winner.action === 'approve'))
      assert.equal((await snapshot()).proposal.groups[1].state, 'pending')
      assert.equal((await replay({ action: 'approve', group_ids: [weather.id], decision_id: crypto.randomUUID(),
        expected_revision: updated.revision })).status(), 200)
      assert.equal((await read(scene.url)).document.cards[1].text, '晴天')
      const final = (await send(session + '/snapshot')).history.turns[0]
      assert.deepEqual(final.approval_audit.filter(item => item.group_ids.includes(lightGroup.id)), [decision])
      assert.deepEqual(final.proposal.groups.map(item => item.state), [decision.outcome, 'applied', 'pending'])
      assert.equal(received.length, calls)
    }
  }

  if (separation) {
    const active = await create('活动轮次')
    await speak('只检查轮次停止')
    await Promise.race([gate.entered.promise, page.waitForTimeout(10000).then(() => assert.fail('未收到提问'))])
    const session = studio + '/chat/sessions/canvas/' + active.id
    const calls = received.length
    const extra = { request_id: crypto.randomUUID(), text: '插入普通消息' }
    assert.equal((await reader.request.post(session + '/turns', { data: extra })).status(), 409)
    await page.getByRole('button', { name: '停止回复' }).click()
    const stopped = await completed(active.id, 0)
    assert.ok(stopped.stopped && !stopped.reply)
    gate.release.resolve()
    assert.equal(received.length, calls)
    assert.deepEqual((await read(session + '/snapshot')).history.turns, [stopped])
    console.log('已停止', stopped.request_id)
  }
  const second = await create('分项确认', true)
  await speak('光照改为柔和，天气改为晴天，再问我色调方向')
  if (separation) {
    const session = studio + '/chat/sessions/canvas/' + second.id
    const snapshot = async () => (await read(session + '/snapshot')).history
    await page.getByRole('form', { name: '创作问题' }).waitFor()
    const original = await snapshot()
    const queued = { request_id: crypto.randomUUID(), text: '下一轮单独讨论构图' }
    const calls = received.length
    assert.equal((await reader.request.post(session + '/turns', { data: queued })).status(), 409)
    const item = await read(session + '/queue', queued)
    assert.equal(item.state, 'queued')
    assert.deepEqual(await read(session + '/queue', queued), item)
    assert.deepEqual((await snapshot()).queue, [item])
    assert.equal((await read(session + '/queue/' + queued.request_id, undefined, 'DELETE')).state, 'removed')
    const after = await snapshot()
    assert.deepEqual(after.queue, [])
    assert.deepEqual(after.pending_question, original.pending_question)
    assert.deepEqual(after.turns, [])
    assert.equal(received.length, calls)
    const other = await read(studio + '/generation-canvases', { name: '另一会话' })
    const otherSession = studio + '/chat/sessions/canvas/' + other.id
    await read(otherSession + '/turns', { request_id: crypto.randomUUID(), text: '单独核对另一画布' })
    const independent = await completed(other.id, 0)
    assert.equal(independent.text, '单独核对另一画布')
    assert.equal(independent.reply, '已收到。')
    assert.deepEqual((await snapshot()).pending_question, original.pending_question)
    console.log('独立轮次', independent.request_id, queued.request_id)
  }
  await page.getByRole('form', { name: '创作问题' }).getByRole('button', { name: '可以', exact: true }).click()
  await page.getByRole('form', { name: '创作问题' }).getByRole('button', { name: '雨景', exact: true }).click()
  const answered = await completed(second.id, 0)
  assert.deepEqual(answered.question_answers.map(item => item.answer), ['可以', '雨景'])
  assert.deepEqual(answered.proposal.groups.map(group => group.state), ['pending', 'pending'])
  assert.ok(!answered.generation && !answered.approval_audit?.length)
  await details.click()
  const before = received.length
  await speak('可以')
  await held.waitFor()
  await page.getByText('第 1 / 2 张', { exact: true }).waitFor()
  assert.equal(received.length, before)
  assert.deepEqual((await read(second.url)).document.cards.map(card => card.text), ['明亮', '夜雨'])
  console.log(second.id, answered.request_id)

  if (amendment) {
    const scene = await create('节奏修订', true)
    await speak('光照改为柔和，天气改为疾雨，雨势加快')
    const source = await completed(scene.id, 0)
    console.log(scene.id, source.request_id)
    await page.getByRole('button', { name: '集中核对' }).click({ timeout: 5000 })
    for (const detail of await details.all()) await detail.click()
    const text = '第一项同意，第二项改慢'
    const submitted = page.waitForResponse(response => response.request().method() === 'POST' &&
      response.url().includes('/proposals/' + source.request_id))
    await speak(text)
    const result = await completed(scene.id, 1)
    assert.equal(result.text, text)
    assert.ok(result.confirmation_outcomes?.some(item => item.status === 'applied'))
    const revision = await completed(scene.id, 2)
    assert.equal(revision.revises_group_id, source.proposal.groups[1].id)
    assert.equal(revision.proposal.groups[0].edits[0].after, '缓慢飘雨')
    assert.deepEqual((await read(scene.url)).document.cards.map(card => card.text), ['柔和', '夜雨'])
    const session = studio + '/chat/sessions/canvas/' + scene.id
    const snapshot = async () => (await read(session + '/snapshot')).history.turns
    assert.deepEqual((await snapshot())[0].proposal.groups.map(group => group.state), ['applied', 'superseded'])
    const request = (await submitted).request()
    const replay = await reader.request.post(request.url(), { data: request.postDataJSON() })
    assert.equal(replay.status(), 200, await replay.text())
    assert.equal((await snapshot()).length, 3)
    assert.equal((await snapshot())[0].approval_audit.filter(item => item.outcome === 'applied').length, 1)
    const attempt = await reader.request.post(session + '/proposals/' + source.request_id, { data: {
      action: 'approve', group_ids: [source.proposal.groups[1].id], decision_id: crypto.randomUUID(),
      expected_revision: (await read(scene.url)).revision,
    } })
    assert.equal(attempt.status(), 409, await attempt.text())
    await open(scene.id)
    const latest = page.locator('summary[title="' + revision.request_id + '"]')
    await latest.click({ timeout: 5000 })
    await latest.locator('..').getByText('疾雨', { exact: true }).waitFor({ timeout: 3000 })
    await page.locator('details[open] dd').filter({ hasText: '缓慢飘雨' }).first().waitFor({ timeout: 5000 })
    await speak('同意')
    const written = await completed(scene.id, 3)
    assert.equal(written.confirmation_outcomes[0].source_id, revision.request_id)
    await open(scene.id)
    const final = await snapshot()
    assert.equal(final[2].proposal.groups[0].state, 'applied')
    assert.deepEqual((await read(scene.url)).document.cards.map(card => card.text), ['柔和', '缓慢飘雨'])
    console.log(result.request_id, revision.request_id, written.request_id)

    const linked = await create('节奏与连线', true)
    await speak('光照改为柔和，新建连线连接疾步与近景，天气改为晴天')
    const initial = await completed(linked.id, 0)
    console.log(linked.id, initial.request_id)
    await page.getByRole('button', { name: '集中核对' }).click({ timeout: 5000 })
    assert.equal(await details.count(), 3)
    for (const detail of await details.all()) await detail.click()
    await speak('第一项同意，第二项改慢些')
    const partial = await completed(linked.id, 1)
    assert.deepEqual(partial.confirmation_outcomes.map(item => item.status), ['applied', 'pending_confirmation'])
    const replacement = await completed(linked.id, 2)
    assert.equal(replacement.proposal.groups.length, 1)
    const edits = replacement.proposal.groups[0].edits
    assert.equal(edits.length, 3)
    assert.equal(edits[0].target.card.text, '慢步')
    assert.equal(edits[2].target.source_card, edits[0].card_id)
    assert.equal(edits[2].target.target_card, edits[1].card_id)
    assert.deepEqual((await completed(linked.id, 0)).proposal.groups.map(item => item.state), ['applied', 'superseded', 'pending'])
    assert.deepEqual((await read(linked.url)).document.cards.map(card => card.text), ['柔和', '夜雨'])
    console.log(partial.request_id, replacement.request_id)
  }
  if (batch) {
    await speak('全部同意')
    const result = await completed(second.id, 1)
    assert.equal(result.text, '全部同意')
    assert.deepEqual(result.confirmation_outcomes.map(item => item.card_ids), [['light']])
    const saved = await read(studio + '/chat/sessions/canvas/' + second.id + '/snapshot')
    assert.deepEqual(saved.history.turns[0].proposal.groups.map(group => group.state), ['applied', 'pending'])
    assert.deepEqual((await read(second.url)).document.cards.map(card => card.text), ['柔和', '夜雨'])
    console.log('仅当前卡', result.request_id)

    const many = await create('整组核对', true)
    await speak('光照改为柔和，天气改为晴天，再新建连线连接窗前与近景')
    const source = await completed(many.id, 0)
    assert.equal(source.proposal.groups.length, 3)
    console.log(many.id, source.request_id)
    await page.getByRole('button', { name: '集中核对' }).click({ timeout: 5000 })
    await page.getByText('采用 3 组 · 5 项操作 · 影响 4 张卡').waitFor()
    const lightBox = page.getByRole('checkbox', { name: '采用调整光照' })
    await lightBox.uncheck()
    await page.getByRole('button', { name: '逐卡核对' }).press('Enter')
    assert.equal(await page.locator('[data-approval-review-heading]:focus').count(), 1)
    assert.equal(await lightBox.isChecked({ timeout: 3000 }), false)
    await page.getByRole('button', { name: '集中核对' }).press('Enter')
    assert.equal(await lightBox.isChecked(), false)
    await lightBox.check()
    const confirm = page.getByRole('button', { name: '确认所选改动' })
    assert.ok(await confirm.isDisabled())
    await page.screenshot({ path: output + '/overview.png' })
    assert.equal(await details.count(), 3)
    for (const detail of await details.all()) {
      assert.equal(await detail.getAttribute('title'), source.request_id)
      await detail.click()
    }
    await page.getByText('建立候选连线', { exact: true }).waitFor()
    await confirm.click({ trial: true, timeout: 3000 })
    await page.setViewportSize({ width: 390, height: 844 })
    await composer.fill('全部同意')
    await page.getByRole('checkbox', { name: '采用调整天气' }).uncheck()
    await page.getByText('采用 2 组 · 4 项操作 · 影响 3 张卡').waitFor()
    await composer.press('Enter')
    await held.waitFor()
    await page.screenshot({ path: output + '/excluded.png' })
    assert.equal((await read(many.url)).document.cards.length, 2)
    await speak('全部同意')
    const combinedReceipt = await completed(many.id, 1)
    const reloaded = await read(studio + '/chat/sessions/canvas/' + many.id + '/snapshot')
    assert.deepEqual(reloaded.history.turns[0].proposal.groups.map(group => group.state), ['applied', 'rejected', 'applied'])
    const doc = (await read(many.url)).document
    assert.equal(doc.cards.find(card => card.id === 'light').text, '柔和')
    assert.equal(doc.cards.find(card => card.id === 'weather').text, '夜雨')
    assert.equal(doc.edges[0].source_card, doc.cards.find(card => card.text === '窗前').id)
    assert.equal(doc.edges[0].target_card, doc.cards.find(card => card.prompt?.segments[0]?.text === '近景').id)
    console.log('集中确认', combinedReceipt.request_id)
    await page.setViewportSize({ width: 1280, height: 720 })
    const shared = await send(studio + '/generation-canvases', { name: '共享来源' })
    const targets = ['A', 'B']
    const sourceImage = { canvas_id: shared.id, card_id: 'reference', port_id: 'image', position: 0 }
    await send(studio + '/generation-canvases/' + shared.id, { request_id: crypto.randomUUID(), expected_revision: shared.revision,
      document: { ...shared.document, cards: [light, { id: 'reference', type: 'model.image' },
        ...targets.map(id => ({ id, type: 'model.image', input_bindings: [{ id: 'selected-image', input_port: 'image', source: sourceImage }] }))],
        edges: targets.map(id => ({ id, source_card: 'reference', source_port: 'image', target_card: id, target_port: 'image' })),
        input_order: Object.fromEntries(targets.map(id => [id, { image: [id] }])) } }, 'PUT')
    await open(shared.id)
    await speak('解除两卡采用，再调整光照')
    const release = await completed(shared.id, 0)
    assert.equal(release.proposal?.groups.length, 3, JSON.stringify(release.proposal_issues))
    await page.getByRole('button', { name: '集中核对' }).click({ timeout: 5000 })
    await page.getByText('采用 3 组 · 3 项操作 · 影响 4 张卡').waitFor({ timeout: 3000 })
    await page.getByRole('checkbox', { name: '采用取消A' }).uncheck()
    await page.getByText('采用 2 组 · 2 项操作 · 影响 3 张卡').waitFor({ timeout: 3000 })
    await page.getByRole('checkbox', { name: '采用取消B' }).uncheck()
    await page.getByText('采用 1 组 · 1 项操作 · 影响 1 张卡').waitFor({ timeout: 3000 })
  }

  const third = await create('已过期')
  await speak('光照改为柔和')
  const stale = await completed(third.id, 0)
  await details.waitFor()
  await page.goto(origin)
  const current = await send(third.url)
  await send(third.url, { request_id: crypto.randomUUID(), expected_revision: current.revision,
    document: { ...current.document, cards: [{ ...light, text: '人工改写' }] } }, 'PUT')
  await open(third.id)
  await details.click()
  await speak('可以')
  await held.waitFor()
  assert.equal((await read(third.url)).document.cards[0].text, '人工改写')
  assert.ok(!(await completed(third.id, 0)).approval_audit?.length)
  console.log(third.id, stale.request_id)

  const mixed = await create('混合待办')
  await speak('光照改为柔和并向右移动')
  const combined = await completed(mixed.id, 0)
  assert.equal(combined.layout?.state, 'proposed')
  assert.equal(combined.proposal.after, '柔和')
  await details.click()
  await speak('同意')
  await held.waitFor({ timeout: 4000 })
  assert.equal((await read(mixed.url)).document.cards[0].text, '明亮')
  console.log(mixed.id, combined.request_id)
} finally {
  gate.release.resolve()
  provider.close()
  await cleanup()
}
