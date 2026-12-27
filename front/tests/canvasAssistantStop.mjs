import assert from 'node:assert/strict'

export async function verifyCanvasStop({ page, panel, open, free, canvasApi, canvasChatApi, readCanvasChat, replyGates, refreshRequests }) {
  const text = '中断回归stop'
  const session = canvasChatApi + '/' + free.id
  const reload = async () => {
    await page.reload()
    await open()
    return readCanvasChat(free.id)
  }
  const model = await fetch(canvasApi + '/' + free.id + '/assistant/model', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
  })
  assert.ok(model.ok)
  await reload()
  // Use the admission receipt immediately, before waiting for a UI render or any provider response.
  const early = await page.evaluate(async ({ path, text }) => {
    const post = (suffix, body) => fetch(path + suffix, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const accepted = await post('/turns', { request_id: 'before-send', text, stream_reply: true })
    if (accepted.status !== 202) throw new Error(await accepted.text())
    const { data } = await accepted.json()
    const result = await post('/turns/' + data.turn_id + '/stop/snapshot')
    if (!result.ok) throw new Error(await result.text())
    return (await result.json()).data
  }, { path: new URL(session).pathname, text })
  assert.equal(early.turns[0].stopped, true)
  assert.equal(early.turns[0].reply, '')
  assert.equal((await reload()).cursor, early.cursor)
  assert.equal(refreshRequests.length, 0)

  const accepted = page.waitForResponse(response => response.url().includes('/turns') && response.status() === 202)
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
  await panel.getByRole('button', { name: '发送消息' }).click()
  const receipt = (await (await accepted).json()).data
  const fragment = '尚未写完第1段。'
  await panel.getByText(fragment, { exact: true }).waitFor()
  const active = await readCanvasChat(free.id)
  assert.equal(active.pending_progress.reply, fragment)
  const stopping = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/stop/snapshot'))
  await panel.getByRole('button', { name: '停止回复', exact: true }).click()
  const response = await stopping
  assert.ok(response.ok())
  const stopped = (await response.json()).data
  replyGates.get(text)()
  const repeated = await fetch(session + '/turns/' + receipt.turn_id + '/stop/snapshot', { method: 'POST' })
  assert.ok(repeated.ok)
  assert.equal((await repeated.json()).data.cursor, stopped.cursor)
  const history = await reload()
  await panel.getByText(fragment, { exact: true }).waitFor()
  assert.equal(history.cursor, stopped.cursor)
  assert.ok(!history.pending_request)
  assert.equal(history.turns.length, 2)
  const turn = history.turns.at(-1)
  assert.equal(turn.request_id, receipt.turn_id)
  assert.equal(turn.reply, fragment)
  assert.equal(turn.stopped, true)
  assert.equal(turn.tool_calls?.length ?? 0, 0)
  const events = await fetch(session + '/events?follow=false&after=' + active.cursor)
  assert.ok(events.ok)
  const tail = (await events.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
  assert.equal(tail.at(-1).cursor, stopped.cursor)
  assert.equal(tail.at(-1).payload.text, fragment)
  assert.equal(refreshRequests.length, 1)
  console.log('Stop verified', early.cursor, active.cursor, stopped.cursor, refreshRequests.length)
}
