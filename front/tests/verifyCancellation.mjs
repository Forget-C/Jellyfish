import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function verifyCancellation({ page, first, b, read, send, save, click, controls, reader, studio, movie, api }) {
  await page.waitForURL('**/canvases/' + first.canvas_id)
  page.setDefaultTimeout(10000)
  const initial = await read(controls)
  const delivered = await read(b())
  const ids = first.added.map(row => delivered.document.cards.find(c => c.id === row.card_id).productions[0].model_card_id)
  const runtime = () => read(b('/runtime'))
  const status = id => read(api + '/api/v1/film/tasks/' + id + '/status')
  const receipts = []
  const submit = async index => {
    const { preview_token } = await send(b('/precheck'), { card_id: ids[index] })
    const command = { request_id: crypto.randomUUID(), preview_token }
    const receipt = await send(b('/runs'), command)
    assert.equal(receipt.production.shot_card_id, first.added[index].card_id)
    receipts.push({ command, receipt })
    console.log(command.request_id, receipt.run_id, receipt.task_ids[0])
    return receipt.task_ids[0]
  }
  const wait = async predicate => {
    for (let i = 0; i < 120; i++) {
      if (await predicate()) return
      await page.waitForTimeout(200)
    }
    assert.fail(String(predicate))
  }
  const node = async id => (await runtime()).runs.flatMap(r => r.nodes).find(n => n.task_id === id)
  const panel = page.getByRole('complementary', { name: '生成控制' })
  const reopen = async () => {
    await page.reload()
    await click('生成控制')
    for (const name of ['镜头 1', '镜头 2', '镜头 3']) {
      const button = panel.getByRole('button', { name, exact: true })
      if (await button.getAttribute('aria-expanded') === 'false') await button.click()
    }
  }
  const cancel = async id => {
    await panel.getByLabel('取消任务 ' + id).check()
    await click('取消所选任务（1）')
    await wait(async () => (await status(id)).cancel_requested)
    // 从任务入口重复申请，只查回同一意图。最终提供方取消次数单独核对。
    const firstRequest = await status(id)
    assert.ok(firstRequest.cancel_requested_at_ts)
    const repeated = await send(api + '/api/v1/film/tasks/' + id + '/cancel', {})
    assert.equal(repeated.task_id, id)
    assert.equal(repeated.cancel_requested_at_ts, firstRequest.cancel_requested_at_ts)
  }
  const original = await submit(0)
  await wait(async () => (await node(original)).status === 'succeeded')
  const before = await runtime()
  const selection = { run_id: before.runs[0].id, card_id: ids[0], file_id: before.current_outputs[ids[0]][0].file_id, modality: 'video', position: 0 }
  const saved = await save(b, doc => {
    doc.cards.find(c => c.id === first.added[0].card_id).production_positions[0].selection = selection
  })
  await send(controls, { media_hold: true, media_cancel_reply: 'accepted', media_poll_reply: 'hold_cancelled' })
  const late = await submit(0)
  await wait(async () => (await read(controls)).media_calls.length === 2)
  const queued = await submit(1)
  const sibling = await submit(2)
  await reopen()
  assert.equal((await node(queued)).status, 'queued')
  await cancel(queued)
  await cancel(late)
  await send(controls, { media_hold: false })
  await wait(async () => (await status(late)).remote_cancellation === 'accepted')
  await panel.getByText(/本地取消中.*远端取消已受理/).waitFor()
  assert.equal((await status(late)).remote_cancellation, 'accepted')
  const document = structuredClone(saved.document)
  document.cards = document.cards.filter(card => card.id !== ids[0])
  document.cards.find(c => c.id === first.added[0].card_id).productions = []
  const blocked = await reader.request.put(b(), { data: {
    document, expected_revision: saved.revision, request_id: crypto.randomUUID(),
  } })
  assert.equal(blocked.status(), 409, await blocked.text())
  assert.match(await blocked.text(), /RUN_SCOPE_BUSY/)
  await send(controls, { media_poll_reply: 'success' })
  await wait(async () => (await runtime()).runs.every(r => r.lifecycle === 'finished'))
  await reopen()
  await panel.getByText(/本地已停止.*远端取消未确认/).waitFor()
  await panel.getByText(/本地已停止.*尚未发出请求/).waitFor()
  assert.equal((await status(late)).remote_cancellation, 'unconfirmed')
  assert.equal((await node(sibling)).status, 'succeeded')
  assert.deepEqual((await runtime()).current_outputs[ids[0]], before.current_outputs[ids[0]])
  assert.deepEqual((await read(b())).document, saved.document)
  assert.match((await node(late)).error_message, /远端生成已完成/)
  await panel.getByText(new RegExp(late + '.*远端生成已完成.*可能已收费')).waitFor()

  await send(controls, { media_hold: true, media_cancel_reply: 'confirmed' })
  const confirmed = await submit(2)
  await wait(async () => (await read(controls)).media_calls.length === 4)
  await cancel(confirmed)
  await send(controls, { media_hold: false })
  await panel.getByText(/本地已停止.*远端已取消.*可能产生费用/).waitFor()
  assert.equal((await status(confirmed)).remote_cancellation, 'confirmed')

  await send(controls, { media_submit_reply: 'lost' })
  const unknown = await submit(1)
  await wait(async () => (await node(unknown)).stage === 'submission_unknown')
  await reopen()
  await cancel(unknown)
  await reopen()
  await panel.getByText(new RegExp(unknown + '.*已停止本地跟踪.*远端取消未确认.*可能已收费')).waitFor()
  assert.equal((await node(unknown)).stage, 'tracking_stopped')
  // 换一张卡反转顺序，先取消再丢提交回执，重开后仍要提示重复收费。
  await send(controls, { media_hold: true, media_submit_reply: 'lost' })
  const interrupted = await submit(0)
  await wait(async () => (await read(controls)).media_calls.length === 6)
  await cancel(interrupted)
  await send(controls, { media_hold: false })
  await wait(async () => (await node(interrupted)).status === 'cancelled')
  await reopen()
  await panel.getByText(new RegExp(interrupted + '.*已停止本地跟踪.*可能已收费')).waitFor()
  assert.equal((await read(b('/precheck'), { card_id: ids[0] })).duplicate_charge_task_id, interrupted)
  const after = await runtime()
  assert.equal(after.runs.length, 7)
  assert.deepEqual((await read(b())).document, saved.document)
  const prompts = ['天亮', '天亮', '开门', '关门', '关门', '开门', '天亮']
  for (const [i, { command, receipt }] of receipts.entries()) {
    assert.deepEqual(await read(b('/run-receipt'), command), receipt)
    const [result] = after.runs.find(r => r.id === receipt.run_id).nodes
    assert.deepEqual(receipt.task_ids, [result.task_id])
    assert.equal(result.basis.input.text, prompts[i])
    console.log(result.task_id, result.status, result.stage, result.result_set_id, result.outputs[0]?.file_id)
    if (![original, sibling].includes(result.task_id)) {
      assert.equal(result.status, 'cancelled')
      assert.deepEqual(result.outputs, [])
      assert.ok(!result.current_output_updated)
      continue
    }
    assert.equal(after.current_outputs[result.card_id][0].result_set_id, result.result_set_id)
    const response = await reader.request.get(studio + '/files/' + result.outputs[0].file_id + '/download')
    assert.deepEqual(await response.body(), await readFile(movie))
  }
  const state = await read(controls)
  console.log(state.video_posts, state.video_queries, state.video_downloads, state.video_cancellations)
  const generated = ['天亮', '天亮', '关门', '关门', '开门', '天亮']
  assert.deepEqual(state.media_calls.map(c => c.body), generated.map(prompt => ({
    model: 'viduq2', prompt, aspect_ratio: '16:9', duration: 8, resolution: '720p',
  })))
  assert.deepEqual(state.video_posts.sort(), [
    ...Array(6).fill('/ent/v2/text2video'),
    '/ent/v2/tasks/storyboard-video-2/cancel', '/ent/v2/tasks/storyboard-video-4/cancel',
  ].sort())
  assert.deepEqual(state.video_cancellations, ['storyboard-video-2', 'storyboard-video-4'])
  assert.deepEqual(state.video_queries.sort(), ['-2', '-3', ''].map(s => '/ent/v2/tasks/storyboard-video' + s + '/creations').sort())
  assert.deepEqual(state.video_downloads, Array(2).fill('/storyboard.mp4'))
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls'])
    assert.deepEqual(state[key], initial[key])
}
