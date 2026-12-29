import assert from 'node:assert/strict'

// 接管前后都只保留同一份开门输入，旧提交返回编号后只允许查询该编号。
export async function verifyRecovery({ path, target, b, studio, reader, read, send, controls, wait, inspect, page,
  runs, receipt, command, document }) {
  const node = async () => (await runs()).find(r => r.id === receipt.run_id).nodes[0]
  const project = studio + '/projects/canvas-project'
  const check = async (step, state) => {
    console.log(step, (await node()).stage)
    await inspect(state)
    const preview = await read(target + '/discard-preview')
    assert.match(preview.canvas.blocked, state === 'unknown' ? /待核实/ : /活动/)
    for (const url of [target + '?token=' + preview.token + '&canvas_id=' + receipt.canvas_id, path, project]) {
      const blocked = await reader.request.delete(url)
      assert.equal(blocked.status(), 409)
      const { data } = await blocked.json()
      console.log(step, blocked.status(), data.code, data.target.canvas_id)
      assert.equal(data.code, state === 'unknown' ? 'CANVAS_RECEIPT_UNKNOWN' : 'RUN_SCOPE_BUSY')
      assert.equal(data.target.canvas_id, receipt.canvas_id)
      if (state === 'unknown') assert.equal(data.target.task_id, receipt.task_ids[0])
    }
    assert.deepEqual((await read(b())).document, document)
    assert.deepEqual(await read(b('/run-receipt'), command), receipt)
    assert.equal((await read(controls)).video_posts.length, 3)
  }
  await send(controls, { media_hold: false, media_submit_reply: 'hold' })
  await wait(async () => (await read(controls)).media_calls.length === 3)
  await wait(async () => (await runs()).some(r => r.lifecycle === 'finished'))
  assert.equal((await node()).stage, 'submission_in_flight')
  await check('发送', 'running')
  await send(controls, { restart_worker: 'takeover_submit', hold_first_poll: true })
  await wait(async () => (await node()).stage === 'submission_unknown')
  await check('未知', 'unknown')
  const canvasUrl = page.url()
  await page.goto('about:blank')
  await page.goto(canvasUrl)
  assert.deepEqual(await read(b('/run-receipt'), command), receipt)
  assert.equal((await node()).stage, 'submission_unknown')
  await check('查回', 'unknown')
  await send(controls, { media_hold: false })
  await wait(async () => (await read(controls)).held_video === 'held-video-3')
  assert.equal((await node()).stage, 'polling')
  await check('轮询', 'running')
  await send(controls, { hold_first_poll: false, media_hold_prompts: [] })
  await wait(async () => (await runs()).every(r => r.lifecycle === 'finished'))
  assert.deepEqual((await read(controls)).video_queries,
    ['storyboard-video', 'storyboard-video-2', 'held-video-3'].map(id => '/ent/v2/tasks/' + id + '/creations'))
  assert.ok(!(await read(target + '/discard-preview')).canvas.blocked)
}
