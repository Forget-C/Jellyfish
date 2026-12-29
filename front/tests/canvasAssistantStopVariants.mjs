import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export async function verifyStopVariants({ page, panel, open, variants, request, repairGenerations, history, release, restart, recovery }) {
  await page.reload()
  await page.locator('[data-card-id="target"]').click()
  await open()
  const send = async text => {
    await panel.getByRole('textbox', { name: '给画布助手发消息' }).fill(text)
    await panel.getByRole('button', { name: '发送消息' }).click()
  }
  await send(variants)
  for (let i = 0; i < 300 && repairGenerations.length < 2; i++) await delay(100)
  assert.deepEqual(repairGenerations, ['左手持伞', '左手持伞'])
  const original = (await history()).turns.at(-1)
  const [first, second] = original.generation.versions
  assert.equal(first.state, 'succeeded')
  assert.equal(second.state, 'running')
  await panel.getByRole('button', { name: '停止后续执行', exact: true }).click()
  const receipt = panel.getByRole('status', { name: '生成回执' })
  await receipt.getByText(/未提交 1 版，授权已失效/).waitFor()
  assert.match(await receipt.innerText(), /已受理的生成可能计费/)
  await receipt.getByRole('button', { name: '取消生成' }).waitFor()
  await receipt.getByRole('button', { name: '查看运行' }).nth(1).click()
  const runHistory = page.getByRole('region', { name: '画布运行历史' })
  await runHistory.locator('div[data-history-run="' + second.run_id + '"]').waitFor()
  release()
  const current = async () => (await history()).turns.find(t => t.request_id === original.request_id)
  for (let i = 0; i < 180 && (await current()).generation.versions[1].state !== 'succeeded'; i++) await delay(100)
  assert.equal((await current()).generation.versions[1].state, 'succeeded')
  await restart()
  await page.reload()
  await open()
  await send('继续')
  await panel.getByText('请重新授权。', { exact: false }).first().waitFor()
  assert.ok(!(await history()).turns.at(-1).generation)
  const stopped = await current()
  assert.equal(stopped.generation.state, 'stopped')
  assert.deepEqual(stopped.generation.versions.map(v => [v.run_id, v.state]), [[first.run_id, 'succeeded'], [second.run_id, 'succeeded']])
  await receipt.getByRole('button', { name: '查看运行' }).first().click()
  await runHistory.locator('div[data-history-run="' + first.run_id + '"]').getByText('左手持伞', { exact: true }).first().waitFor()
  const { runs } = await request('/runtime')
  assert.deepEqual(runs.map(r => r.id).sort(), [first.run_id, second.run_id].sort())
  assert.ok(runs.every(r => r.nodes[0].text === '左手持伞'))
  assert.equal(repairGenerations.length, 2)
  console.log('Stopped variants', original.request_id, runs.map(r => [r.id, r.nodes[0].task_id]))
  if (!recovery) return

  const { api, session, received } = recovery
  await page.reload()
  await open()
  const decision = '据第一版确定固定机位，雨势待定'
  for (const text of [decision, '讨论一', '讨论二', '讨论三']) {
    await send(text)
    for (let i = 0; i < 100 && (await history()).turns.at(-1)?.text !== text; i++) await delay(100)
    assert.equal((await history()).turns.at(-1).text, text)
  }
  await panel.getByRole('button', { name: '压缩对话', exact: true }).click()
  await panel.getByText('对话已压缩', { exact: true }).waitFor()
  await panel.getByText(decision, { exact: true }).waitFor()
  assert.equal((await current()).generation.versions[0].run_id, first.run_id)
  await send('请追问雨势')
  await panel.getByRole('heading', { name: '需要大雨吗？', exact: true }).waitFor()
  assert.ok(received.at(-1).messages.some(m => m.content?.includes('较早轮次的对话摘要') && m.content.includes(decision)))
  const waiting = await history()
  const count = received.length
  await panel.getByRole('button', { name: '重置对话', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '永久清除对话', exact: true }).click()
  await panel.getByRole('heading', { name: '需要大雨吗？', exact: true }).waitFor({ state: 'hidden' })
  const stale = async (path, body) => {
    const response = await fetch(session + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Conversation-Generation': String(waiting.conversation_generation),
    }, body: JSON.stringify(body) })
    assert.equal(response.status, 409, await response.text())
  }
  await stale('/turns/' + waiting.pending_request.request_id + '/answer', { question_id: waiting.pending_question.id, answer: '需要' })
  await stale('/turns', { request_id: original.request_id, text: variants })
  await page.reload()
  await open()
  const cleared = await history()
  assert.equal(cleared.turns.length, 0)
  assert.equal(cleared.conversation_generation, waiting.conversation_generation + 1)
  assert.equal(received.length, count)
  // 重置恢复了默认模型，重新选回原工具模型以核对同一提供方上下文。
  await request('/assistant/model', { model_id: 'browser-tool-model' }, 'PATCH', {
    'X-Conversation-Generation': String(cleared.conversation_generation),
  })
  await page.reload()
  await open()
  await send('新一代只讨论')
  for (let i = 0; i < 100 && !(await history()).turns.length; i++) await delay(100)
  assert.deepEqual((await history()).turns.map(t => t.text), ['新一代只讨论'])
  assert.equal(received.length, count + 1)
  assert.doesNotMatch(JSON.stringify(received.at(-1).messages), /雨势待定|需要大雨|较早轮次的对话摘要/)
  const restored = (await request('/runtime')).runs
  assert.deepEqual(restored.map(r => r.id).sort(), runs.map(r => r.id).sort())
  for (const run of runs) {
    const node = restored.find(r => r.id === run.id).nodes[0]
    assert.equal(node.task_id, run.nodes[0].task_id)
    assert.equal(node.text, '左手持伞')
    const result = await fetch(api + '/api/v1/film/tasks/' + node.task_id + '/result')
    const { data } = await result.json()
    assert.equal(data.task_id, node.task_id)
    assert.equal(data.status, 'succeeded')
    assert.equal(data.operation_source, 'assistant')
  }
  assert.equal(repairGenerations.length, 2)
  console.log('Recovered runs after reset', waiting.pending_request.request_id, count, received.length)
}
