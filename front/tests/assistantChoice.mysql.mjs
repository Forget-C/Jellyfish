import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { startAssistant } from './appearanceAssistant.browser-helpers.mjs'

const db = new URL(process.env.CANVAS_BROWSER_DATABASE_URL)
assert.equal(db.protocol, 'mysql+aiomysql:')
assert.equal(db.hostname, '127.0.0.1')
assert.match(db.pathname, /^\/jellyfish_check_\w+$/)
const received = []
const provider = await startAssistant((messages, turn) => {
  received.push(messages)
  const call = (name, args) => ({ role: 'assistant', tool_calls: [
    { id: name, type: 'function', index: 0, function: { name, arguments: JSON.stringify(args) } },
  ] })
  if (!turn.some(item => item.tool_call_id === 'read_canvas')) return call('read_canvas', { view: 'detail' })
  const detail = turn.find(item => item.tool_call_id === 'read_canvas')
  if (detail.content.includes('明亮') && !turn.some(item => item.tool_call_id === 'preview_canvas_changes')) {
    return call('preview_canvas_changes', { groups: [{ title: '调整光照', changes: [{ kind: 'edit_field',
      change: { card_id: 'light', target: { kind: 'card_text' }, text: '柔和' },
    }] }] })
  }
  if (!turn.some(item => item.tool_call_id === 'ask_canvas_question')) return call('ask_canvas_question', {
    question: '修改哪张天气卡？', candidates: [{ card_id: 'rain' }, { card_id: 'fog' }],
  })
  return { role: 'assistant', content: '已收到。' }
})
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'assistant-choice-', port: 48208, apiPort: 47208, env: {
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
  const canvas = await send(studio + '/generation-canvases', { name: '气象' })
  const url = studio + '/generation-canvases/' + canvas.id
  const save = (current, cards) => send(url, { request_id: crypto.randomUUID(), expected_revision: current.revision,
    document: { ...current.document, cards,
      display_titles: Object.fromEntries(cards.map(card => ['card:' + card.id, '天气'])) } }, 'PUT')
  const rain = { id: 'rain', type: 'content.text', text: '夜雨' }
  const fog = { id: 'fog', type: 'content.text', text: '晨雾' }
  await save(canvas, [rain, fog])
  const initial = await send(url)
  const open = async () => {
    await page.goto(origin + '/canvases/' + canvas.id)
    await page.getByRole('button', { name: '打开画布助手' }).click()
  }
  await open()
  await page.getByRole('textbox', { name: '给画布助手发消息' }).fill('把这张天气卡改成晴天')
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  const chooser = page.getByRole('form', { name: '创作问题' })
  await chooser.waitFor({ timeout: 15000 })
  assert.match(await chooser.innerText(), /天气.*rain/)
  assert.match(await chooser.innerText(), /天气.*fog/)
  assert.deepEqual((await send(url)).document, initial.document)
  const read = received.at(-1).findLast(item => item.tool_call_id === 'read_canvas')
  assert.deepEqual(JSON.parse(read.content).target_card_ids, [])
  const calls = received.length
  await page.goto(origin)
  await save(initial, [fog])
  await save(await send(url), [fog, { ...rain, id: 'new-rain', text: '新卡私有正文' }])
  const replaced = await send(url)
  await open()
  await chooser.getByRole('button', { name: /rain/ }).click({ timeout: 10000 })
  const stale = await completed(canvas.id, 0)
  assert.match(stale.reply, /已移除.*画布/)
  assert.equal(received.length, calls)
  assert.ok(!stale.proposal)
  assert.deepEqual((await send(url)).document, replaced.document)
  await page.getByText(/所选卡片已移除/).first().waitFor()
  await page.getByRole('button', { name: '关闭画布助手' }).click()
  await page.locator('[data-card-id="new-rain"]').first().waitFor()
  assert.equal(await page.locator('[data-card-id="rain"]').count(), 0)
  await page.goto(origin)
  const light = { id: 'light', type: 'content.text', text: '明亮' }
  const next = await send(studio + '/generation-canvases', { name: '气象' })
  const nextUrl = studio + '/generation-canvases/' + next.id
  await send(nextUrl, { request_id: crypto.randomUUID(), expected_revision: next.revision, document: {
    ...next.document, cards: [rain, fog, light],
    display_titles: { 'card:rain': '天气', 'card:fog': '天气', 'card:light': '光照' },
  } }, 'PUT')
  const reopen = async () => {
    await page.goto(origin + '/canvases/' + next.id)
    await page.getByRole('button', { name: '打开画布助手' }).click()
  }
  const ask = async () => {
    await page.getByRole('textbox', { name: '给画布助手发消息' }).fill('把这张天气卡改成晴天，光照改为柔和')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await chooser.waitFor()
  }
  await reopen()
  await ask()
  const mixed = received.at(-1).findLast(item => item.tool_call_id === 'read_canvas')
  assert.deepEqual(JSON.parse(mixed.content).target_card_ids, ['light'])
  const preview = received.at(-1).findLast(item => item.tool_call_id === 'preview_canvas_changes')
  assert.match(preview.content, /柔和/)
  assert.deepEqual((await send(nextUrl)).document.cards.map(card => card.text), ['夜雨', '晨雾', '明亮'])
  await page.goto(origin)
  await reopen()
  await chooser.getByRole('button', { name: /fog/ }).click()
  const answered = await completed(next.id, 0)
  assert.deepEqual(answered.context.target_card_ids.sort(), ['fog', 'light'])
  await ask()
  const before = received.length
  const current = await send(nextUrl)
  await send(nextUrl, { request_id: crypto.randomUUID(), expected_revision: current.revision,
    document: { ...current.document, cards: [{ ...rain, text: '改写的夜雨' }, fog, light] } }, 'PUT')
  await chooser.getByRole('button', { name: /rain/ }).click()
  const changed = await completed(next.id, 1)
  assert.match(changed.reply, /内容已变化/)
  assert.equal(received.length, before)
  // 过期的天气答复不取消已经独立通过核对的光照预演，也不能扩大它。
  assert.deepEqual(changed.proposal.groups.map(group => group.review_cards), [['light']])
  assert.equal(changed.proposal.state, 'pending')
  assert.equal(changed.proposal.after, '柔和')
  assert.deepEqual((await send(nextUrl)).document.cards.map(card => card.text), ['改写的夜雨', '晨雾', '明亮'])
  console.log(canvas.id, stale.request_id, next.id, answered.request_id, changed.request_id)
} finally {
  provider.close()
  await cleanup()
}
