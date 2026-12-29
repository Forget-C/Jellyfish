import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

// 首次提取在解码前等待预检，显式重试才使用真实 ffmpeg。
export async function preparePendingFrame(fixture) {
  await writeFile(fixture + '/ffmpeg', `#!/bin/sh
case "$*" in
  *image2pipe*) if [ ! -f "${fixture}/retry" ]; then
    for i in $(seq 1 200); do
      [ -f "${fixture}/released" ] && exit 1
      sleep 0.1
    done
    exit 1
  fi ;;
esac
exec "${execFileSync('which', ['ffmpeg']).toString().trim()}" "$@"
`, { mode: 0o700 })
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'color=red:s=128x128:r=10:d=7.9[a];color=blue:s=128x128:r=10:d=0.1[b];[a][b]concat=n=2:v=1:a=0',
    '-c:v', 'libx264', fixture + '/sample.mp4'])
}

export async function verifyPendingFrame({ page, list, studio, query, canvas, videoOwners, read, send, fixture, controls, prepared, api }) {
  const url = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const { document } = canvas
  const [front, rear] = videoOwners.map(row => document.cards.find(c => c.id === row.model_card_id))
  const tail = document.cards.find(c => c.type === 'processor.last_frame')
  const check = card => read(url('/precheck'), { card_id: card.id })
  await page.goto(list)
  for (const [card, text] of [[front, '敲门三声'], [rear, '接上镜转身']]) {
    card.prompt.segments = [{ id: crypto.randomUUID(), kind: 'text', text }]
  }
  const save = expected_revision => send(url(''), { document, expected_revision, request_id: crypto.randomUUID() }, 'PUT')
  await save(canvas.revision)
  const blocked = async (status, source = tail.id) => {
    const result = await check(rear)
    console.log(status || '待采用', result.diagnostics.map(d => d.message))
    assert.deepEqual(result.input.used, [])
    assert.equal(result.input.video_media.frames.first, null)
    assert.equal(result.can_run, false)
    assert.equal(result.preview_token, null)
    assert.equal(result.input.text, '接上镜转身')
    assert.deepEqual(result.input.media, [])
    assert.deepEqual(result.input.mapping, [])
    assert.ok(result.diagnostics.some(d => d.code === 'BRIDGE_FRAME_REQUIRED'))
    if (status) assert.ok(result.diagnostics.some(d => d.target.source_card_id === source && d.message.includes(status)))
  }
  await blocked()
  rear.input_bindings.push({ id: crypto.randomUUID(), input_port: 'first_frame',
    source: { canvas_id: canvas.id, card_id: tail.id, port_id: 'image', position: 0 } })
  await save(canvas.revision + 1)
  await blocked('等待源视频')
  const runtime = () => read(url('/runtime'))
  const wait = async (status, source = tail.id) => {
    for (let n = 0; n < 150; n++) {
      const state = await runtime()
      const [out] = state.current_outputs[source]
      if (out.processing_status === status) {
        console.log(status, out)
        if (status !== 'ready') assert.deepEqual([out.available, out.file_id, out.token, out.result_set_id], [false, null, '', null])
        return out
      }
      await page.waitForTimeout(150)
    }
    assert.fail(status + JSON.stringify((await runtime()).current_outputs[source]))
  }
  await wait('waiting')
  const { preview_token } = await check(front)
  assert.ok(preview_token)
  const { run_id, task_ids } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token })
  assert.equal(task_ids.length, 1)
  const processing = await wait('processing')
  await blocked('处理中')
  await writeFile(fixture + '/released', '')
  const failed = await wait('failed')
  assert.equal(failed.processing_task_id, processing.processing_task_id)
  assert.ok(failed.processing_error)
  await blocked(failed.processing_error)
  await writeFile(fixture + '/retry', '')
  const retry = await send(url('/cards/' + tail.id + '/processing/retry'), { failed_task_id: failed.processing_task_id })
  assert.notEqual(retry.processing_task_id, failed.processing_task_id)
  const ready = await wait('ready')
  assert.equal(ready.processing_task_id, retry.processing_task_id)
  const preview = await check(rear)
  assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
  assert.equal(preview.input.video_media.frames.first.file_id, ready.file_id)
  assert.equal(preview.input.text, '接上镜转身')
  const state = await runtime()
  assert.deepEqual(state.runs.map(r => r.id), [run_id])
  const download = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
  const video = await download(state.current_outputs[front.id][0].file_id)
  assert.deepEqual(video, await readFile(fixture + '/sample.mp4'))
  const frame = await download(ready.file_id)
  const last = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'select=eq(n\\,79)', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'], { input: video })
  assert.deepEqual(frame, last)
  // 同一前段另接待人工确认的候选。动态末帧已可读也不能替代当前采用的来源。
  const picker = crypto.randomUUID()
  document.cards.push({ id: picker, type: 'processor.pick_frame' })
  document.edges.push(
    { id: 'to-picker', source_card: front.id, source_port: 'video', target_card: picker, target_port: 'video' },
    { id: 'from-picker', source_card: picker, source_port: 'image', target_card: rear.id, target_port: 'first_frame' })
  document.input_order[picker] = { video: ['to-picker'] }
  document.input_order[rear.id].first_frame.push('from-picker')
  rear.input_bindings[0].source.card_id = picker
  await save(canvas.revision + 2)
  await wait('awaiting_selection', picker)
  await blocked('等待选帧', picker)
  rear.input_bindings[0].source.card_id = tail.id
  await save(canvas.revision + 3)
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + canvas.id)
  assert.deepEqual((await read(url(''))).document.cards.find(c => c.id === rear.id).prompt, rear.prompt)
  assert.equal((await check(rear)).input.video_media.frames.first.file_id, ready.file_id)
  const after = await read(controls)
  assert.deepEqual(after.media_calls, [{ path: '/ent/v2/text2video',
    body: { model: 'viduq2', prompt: '敲门三声', aspect_ratio: '16:9', duration: 8, resolution: '720p' } }])
  assert.equal(after.video_queries.length, 1)
  assert.equal(after.video_downloads.length, 1)
  assert.deepEqual((await runtime()).runs.map(r => r.id), [run_id])
  const tasks = (await read(api + '/api/v1/film/tasks')).items
  assert.equal(tasks.length, 4)
  for (const id of [...task_ids, failed.processing_task_id, ready.processing_task_id]) assert.ok(tasks.some(t => t.task_id === id))
  assert.equal(after.video_posts.length, 1)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls']) assert.deepEqual(after[key], prepared[key])
  console.log('制作', run_id, video.length, frame.length, after.video_queries, after.video_downloads, tasks.map(t => [t.task_id, t.status]))
}
