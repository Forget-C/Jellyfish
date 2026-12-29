import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

export async function workerRestart({ page, first, b, list, read, send, calls, controls,
  studio, api, movie, blue, a, original, history }) {
  console.log('A 保留雨夜，B 天亮只发一次接管查询，开门未发撤权，关门已发撤权，禁止重发或取消')
  await calls()
  const initial = await read(controls)
  const delivered = await read(b())
  const ids = first.added.map(row => delivered.document.cards.find(c => c.id === row.card_id).productions[0].model_card_id)
  assert.equal(ids.length, 3)
  await page.goto(list)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '分批准备', exact: true }).click()
  await page.waitForURL('**/canvases/' + first.canvas_id)
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=128x128:r=10:d=8', '-c:v', 'libx264', movie])
  const change = data => send(controls, data)
  const wait = async (label, check) => {
    for (let i = 0; i < 160; i++) {
      if (await check()) return
      await page.waitForTimeout(100)
    }
    const { worker_error, execution_checks, restarts, media_calls, video_queries } = await read(controls)
    assert.fail(JSON.stringify({ label, worker_error, execution_checks, restarts, media_calls, video_queries }))
  }
  const texts = ['天亮', '开门', '关门']
  const subject = ['default', 'admin']
  let restarts = 0
  const restart = async (mode, denied_task) => {
    await change({ subject, denied_task, restart_worker: mode, pause_worker: true })
    restarts++
    await wait('重启', async () => (await read(controls)).restarts === restarts)
  }
  const receipts = []
  const outputs = []
  for (const [i, card_id] of ids.entries()) {
    await change({ subject, pause_worker: true, media_cancel_reply: 'accepted' })
    const { preview_token } = await send(b('/precheck'), { card_id })
    const command = { request_id: crypto.randomUUID(), preview_token }
    const receipt = await send(b('/runs'), command)
    receipts.push(receipt)
    assert.equal(receipt.production.shot_card_id, first.added[i].card_id)
    assert.equal(receipt.production.position_id, 'segment' + i)
    assert.equal(receipt.card_id, card_id)
    assert.equal(receipt.request_id, command.request_id)
    assert.equal(receipt.task_ids.length, 1)
    const [id] = receipt.task_ids
    const task = () => read(api + '/api/v1/film/tasks/' + id + '/result')
    const node = async () => (await read(b('/runtime'))).runs.find(r => r.id === receipt.run_id).nodes[0]
    const { basis } = await node()
    assert.equal(basis.input.text, texts[i])
    let start
    if (i < 2) {
      await change({ hold_execution: id, allow_checks: 1, pause_worker: false })
      await wait('已领取未发', async () => (await read(controls)).execution_checks >= 2)
      const claimed = await task()
      assert.equal(claimed.stage, 'submitting')
      start = claimed.started_at_ts
      assert.ok(start)
      await restart(true)
      assert.equal((await task()).status, 'queued')
      assert.equal((await task()).started_at_ts, start)
      assert.equal((await read(controls)).video_posts.length, i + 1)
      // MySQL 时间字段为秒精度，确保错误地从接管时重新计时可被发现。
      if (i === 0) await page.waitForTimeout(1100)
      else await change({ subject, denied_task: id })
    }
    await change({ hold_execution: null, hold_first_poll: i !== 1, pause_worker: false })
    const remote = i === 1 ? null : 'storyboard-video-' + (i === 0 ? 2 : 3)
    if (remote) {
      await wait('原编号轮询', async () => (await read(controls)).held_video === remote)
      const polling = await task()
      assert.equal(polling.stage, 'polling')
      if (i === 0) assert.equal(polling.started_at_ts, start)
      start = polling.started_at_ts
      await restart('takeover', i === 2 ? id : null)
      await change({ pause_worker: false })
    }
    await wait('接管完成', async () => (await node()).status === (i ? 'failed' : 'succeeded'))
    const finished = await task()
    const done = await node()
    assert.equal(finished.started_at_ts, start)
    assert.equal(finished.status, done.status)
    if (i === 0) assert.ok(finished.elapsed_ms >= 1000)
    outputs.push(done)
    assert.equal(finished.generation_delivery.provider_task_id, remote)
    assert.equal(done.task_id, id)
    assert.deepEqual(done.basis, basis)
    assert.deepEqual(await read(b('/run-receipt'), command), receipt)
    if (i) {
      assert.equal(finished.error_code, 'task_access_denied')
      assert.deepEqual(done.outputs, [])
      assert.deepEqual(finished.outputs, [])
    } else {
      assert.equal(done.outputs.length, 1)
      const file = done.outputs[0].file_id
      assert.deepEqual(finished.outputs.map(o => o.file_id), [file])
      assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), await readFile(movie))
    }
    if (remote) {
      await change({ hold_first_poll: false })
      await wait('旧执行者返回', async () => (await read(controls)).late_worker_done)
      assert.deepEqual(await node(), done)
      assert.deepEqual(await task(), finished)
    }
    console.log(receipt.request_id, card_id, receipt.run_id, id, remote, finished.status, finished.elapsed_ms, done.result_set_id, finished.outputs.map(o => o.file_id))
  }
  await change({ subject })
  await page.reload()
  const runtime = await read(b('/runtime'))
  assert.deepEqual(runtime.runs.map(r => r.id).sort(), receipts.map(r => r.run_id).sort())
  for (const [i, receipt] of receipts.entries()) {
    const run = runtime.runs.find(r => r.id === receipt.run_id)
    assert.equal(run.lifecycle, 'finished')
    assert.deepEqual(run.nodes, [outputs[i]])
  }
  assert.equal(runtime.current_outputs[ids[0]][0].result_set_id, outputs[0].result_set_id)
  assert.deepEqual(await read(a()), original)
  assert.deepEqual((await read(a('/runtime'))).runs, history.runs)
  const file = history.runs[0].nodes[0].outputs[0].file_id
  assert.deepEqual(await (await page.request.get(studio + '/files/' + file + '/download')).body(), blue)
  const state = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_cancellations'])
    assert.deepEqual(state[key], initial[key])
  assert.deepEqual(state.media_calls, ['雨夜', '天亮', '关门'].map(prompt => ({ path: '/ent/v2/text2video',
    body: { model: 'viduq2', prompt, aspect_ratio: '16:9', duration: 8, resolution: '720p' } })))
  assert.equal(state.video_posts.length, 3)
  assert.deepEqual(state.video_queries, ['', '-2', '-2', '-3'].map(s => '/ent/v2/tasks/storyboard-video' + s + '/creations'))
  assert.equal(state.video_downloads.length, 2)
  console.log(delivered.revision, state.restarts, state.video_queries, state.video_downloads)
}
