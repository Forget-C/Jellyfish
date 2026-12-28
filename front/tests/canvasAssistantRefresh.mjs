import { installReplayFaults } from './chatReplay.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function verifyCanvasRefresh({ page, panel, open, free, canvasApi, canvasChatApi, readCanvasChat, replyGates, refreshRequests }) {
  await page.addInitScript(installReplayFaults)
  const text = '流式回归自由'
  const snapshot = () => readCanvasChat(free.id)
  const read = async after => {
    const response = await fetch(canvasChatApi + '/' + free.id + '/events?follow=false&after=' + after)
    assert.ok(response.ok)
    return (await response.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
  }
  const reload = async () => {
    await page.reload()
    await open()
  }
  const model = await fetch(canvasApi + '/' + free.id + '/assistant/model', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: 'browser-tool-model' }),
  })
  assert.ok(model.ok)
  await reload()
  const accepted = page.waitForResponse(response => response.url().includes('/turns') && response.status() === 202)
  await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
  await panel.getByRole('button', { name: '发送消息' }).click()
  const receipt = (await (await accepted).json()).data
  for (let i = 0; i < 80 && !replyGates.has(text + '-read'); i++) await delay(50)
  assert.equal(refreshRequests.length, 1)
  await reload()
  assert.equal((await snapshot()).pending_request.request_id, receipt.turn_id)
  await panel.getByRole('button', { name: '关闭画布助手' }).click()
  await panel.waitFor({ state: 'hidden' })
  await open()
  await page.waitForFunction(() => window.eventsReady)
  replyGates.get(text + '-read')()
  await panel.getByText('先看画布。', { exact: true }).waitFor()
  for (let i = 0; i < 80 && !replyGates.has('after-tool'); i++) await delay(50)
  await page.waitForFunction(() => sessionStorage.getItem('missed-tool.completed'))
  await reload()
  await panel.getByText('先看画布。', { exact: true }).waitFor()
  replyGates.get('after-tool')()
  const first = panel.getByRole('heading', { name: '已到达的首段' })
  await first.waitFor()
  const partial = await snapshot()
  assert.equal(partial.pending_request.request_id, receipt.turn_id)
  assert.equal(partial.pending_progress.reply.trim(), '先看画布。\n\n## 已到达的首段')
  await reload()
  await first.waitFor()
  replyGates.get(text)()
  const addition = panel.getByText('雨停了。', { exact: true })
  await addition.waitFor()
  const updates = (await read(receipt.cursor)).filter(event => event.type === 'message.updated')
  assert.deepEqual(updates[0].payload, { mode: 'replace', text: '先看画布。   ' })
  assert.equal(updates[1].payload.mode, 'replace')
  assert.ok(['先看画布。', partial.pending_progress.reply].includes(updates[1].payload.text))
  assert.deepEqual(updates.at(-1).payload, { mode: 'append', text: '雨停了。' })
  await reload()
  await addition.waitFor()
  assert.equal(await first.count(), 1)
  replyGates.get('finish')()
  const final = panel.getByRole('cell', { name: '中景' })
  await final.waitFor()
  await reload()
  await final.waitFor()
  const saved = await snapshot()
  assert.equal(saved.turns.length, 1)
  const [turn] = saved.turns
  assert.equal(turn.request_id, receipt.turn_id)
  assert.ok(turn.reply.includes('小雨'.repeat(11000)))
  assert.equal(turn.tool_calls.filter(call => call.name === 'read_canvas' && call.state === 'completed').length, 1)
  await panel.getByRole('button', { name: '复制正文', exact: true }).last().click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), turn.reply)
  const [all, tail, again] = await Promise.all([read(receipt.cursor), read(partial.cursor), read(partial.cursor)])
  assert.deepEqual(tail, again)
  assert.deepEqual(tail, all.filter(event => event.cursor > partial.cursor))
  assert.equal(tail.at(-1).payload.text, turn.reply)
  assert.equal(tail.at(-1).cursor, saved.cursor)
  assert.equal(refreshRequests.length, 2)
  assert.ok(refreshRequests[1].messages.some(message => message.tool_call_id === 'stream-context'))
  const faults = await page.evaluate(() => ({ ...sessionStorage }))
  assert.equal(Number(faults['missed-turn.completed']), saved.cursor)
  assert.equal(Number(faults['missed-tool.completed']), all.find(e => e.type === 'tool.completed').cursor)
  assert.ok(all.some(e => e.type === 'message.updated' && e.cursor === Number(faults.duplicate)))
  assert.ok(all.every(e => e.turn_id === receipt.turn_id))
  console.log('Refresh verified', receipt.turn_id, receipt.cursor, partial.cursor, saved.cursor, refreshRequests.length)

  for (const [reason, notice] of [['length', '截断'], ['content_filter', '拒绝'], ['disconnect', '连接中断'], ['tool', '连接中断']]) {
    const input = '中断回归' + reason
    const count = refreshRequests.length
    const fragment = '尚未写完第' + (count + 1) + '段。'
    const acceptance = page.waitForResponse(response => response.url().includes('/turns') && response.status() === 202)
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(input)
    await panel.getByRole('button', { name: '发送消息' }).click()
    const current = (await (await acceptance).json()).data
    for (let i = 0; i < 80 && !replyGates.has(input); i++) await delay(50)
    assert.ok(replyGates.has(input))
    await reload()
    await panel.getByText(fragment, { exact: true }).waitFor()
    const active = (await snapshot()).pending_progress
    assert.equal(active.reply, fragment)
    if (reason === 'tool') assert.equal(active.phase, 'generating_proposal')
    replyGates.get(input)()
    let state
    for (let i = 0; i < 80; i++) {
      state = await snapshot()
      if (!state.pending_progress?.streaming) break
      await delay(50)
    }
    console.log(reason, state.pending_progress?.reply, current.cursor, state.cursor)
    assert.ok(state.pending_progress?.reply.includes(notice))
    await reload()
    await panel.getByText(fragment, { exact: true }).waitFor()
    const reopened = await snapshot()
    assert.equal(reopened.pending_request.request_id, current.turn_id)
    assert.equal(reopened.pending_progress.reply, state.pending_progress.reply)
    assert.equal(reopened.pending_progress.tool_calls?.length ?? 0, 0)
    assert.ok(!reopened.turns.some(item => item.request_id === current.turn_id))
    const events = await read(current.cursor)
    assert.equal(events.at(-1).cursor, reopened.cursor)
    assert.equal(events.at(-1).type, 'turn.interrupted')
    assert.equal(events.at(-1).detail.reply, reopened.pending_progress.reply)
    assert.ok(!events.some(event => event.detail?.proposal))
    assert.equal(refreshRequests.length, count + 1)
  }
}
