import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function verifyDispatch({ page, panel, open, free, canvasApi, readCanvasChat, replyGates, refreshRequests }) {
  const model = await fetch(canvasApi + '/' + free.id + '/assistant/model', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
  })
  assert.ok(model.ok)
  const reload = async () => {
    await page.reload()
    await open()
    return readCanvasChat(free.id)
  }
  await reload()
  const phase = process.env.CANVAS_ASSISTANT_DISPATCH_ONLY
  assert.ok(['sent', 'unknown', 'unsent', 'late'].includes(phase))
  const text = '中断回归' + phase
  const accepted = page.waitForResponse(response => response.url().endsWith('/turns') && response.status() === 202)
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
  await panel.getByRole('button', { name: '发送消息' }).click()
  const response = await accepted
  const receipt = (await response.json()).data
  if (phase !== 'unsent') {
    for (let i = 0; i < 100 && !replyGates.has(text); i++) await delay(50)
    assert.ok(replyGates.has(text))
    assert.equal((await reload()).pending_request.request_id, receipt.turn_id)
    replyGates.get(text)()
  }
  for (let i = 0; i < 100 && (await readCanvasChat(free.id)).pending_progress?.streaming; i++) await delay(50)
  const saved = await reload()
  const command = response.request().postDataJSON()
  const post = data => page.request.post(response.url(), { data })
  console.log(phase, free.id, receipt.turn_id, saved.pending_progress?.reply, saved.turns.at(-1)?.operation)
  if (phase === 'late') {
    assert.equal(saved.turns.length, 1)
    const [turn] = saved.turns
    assert.equal(turn.request_id, receipt.turn_id)
    assert.equal(turn.reply.split('\n')[0], '迟回的完整说明')
    assert.equal(turn.operation.settled_requests, 1)
    assert.equal(turn.operation.reserved_requests, 0)
  } else {
    assert.equal(saved.pending_request.request_id, receipt.turn_id)
    assert.equal(saved.pending_progress.streaming, false)
    if (phase === 'unsent') {
      assert.ok(!saved.pending_progress.duplicate_call_id)
    } else {
      assert.match(saved.pending_progress.reply, phase === 'unknown' ? /再次计费/ : /连接中断/)
      assert.ok(saved.pending_progress.duplicate_call_id)
      assert.equal((await post({ ...command, request_id: crypto.randomUUID() })).status(), 409)
    }
  }
  const replay = await post(command)
  assert.equal((await replay.json()).data.turn_id, receipt.turn_id)
  assert.equal((await reload()).cursor, saved.cursor)
  assert.equal(refreshRequests.length, phase === 'unsent' ? 0 : 1)

  if (phase !== 'unknown') return
  const retry = { mode: 'linked', source_request_id: receipt.turn_id }
  const second = { ...command, request_id: crypto.randomUUID(), retry }
  assert.equal((await post(second)).status(), 409)
  retry.accept_duplicate_call_id = '0'.repeat(32)
  assert.equal((await post(second)).status(), 409)
  assert.equal(refreshRequests.length, 1)
  retry.accept_duplicate_call_id = saved.pending_progress.duplicate_call_id
  const approved = await post(second)
  assert.equal(approved.status(), 202)
  for (let i = 0; i < 100 && (await readCanvasChat(free.id)).pending_progress?.streaming; i++) await delay(50)
  const completed = await reload()
  assert.equal(completed.turns.at(-1).request_id, second.request_id)
  assert.equal(completed.turns.at(-1).reply.split('\n')[0], '迟回的完整说明')
  assert.equal((await post({ ...second, request_id: crypto.randomUUID() })).status(), 409)
  assert.equal((await (await post(second)).json()).data.turn_id, second.request_id)
  assert.equal(refreshRequests.length, 2)
}
