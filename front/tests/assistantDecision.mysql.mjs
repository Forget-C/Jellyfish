import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const received = []
const separation = process.argv.includes('--active-turn')
const port = separation ? 48257 : 48220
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
      if (session.history.turns[index]) return session.history.turns[index]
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
    if (separation) await page.getByRole('button', { name: '发送消息', exact: true }).click()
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
