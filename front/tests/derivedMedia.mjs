import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { verifyFileCleanup } from './outputDeletion.mjs'

export async function verifyDerivedMedia({ page, b, read, save, runtime, precheck, download, controls, api, third, publish, image, check }) {
  assert.match(process.env.CANVAS_BROWSER_DATABASE_URL, /@127\.0\.0\.1:33249\/jellyfish_check_s12b49_\d+$/)
  assert.equal(process.env.S3_ENDPOINT_URL, 'http://127.0.0.1:39349')
  assert.equal(process.env.CANVAS_BROWSER_PRIVATE_BUCKET, '1')
  const id = third.file_id
  const file = key => api + '/api/v1/studio/files/' + key
  const url = file(id)
  const draft = await read(b())
  const frame = check.input.video_media.frames.first.file_id
  const fixed = doc => doc.cards.find(c => c.file_id === frame)
  const origin = fixed(draft.document).frame_origin
  assert.equal(origin.source_file_id, id)
  assert.equal(origin.at_ms, 7000)
  const processors = ['audio_track', 'last_frame']
  for (const key of processors) {
    draft.document.cards.push({ id: key, type: 'processor.' + key })
    draft.document.edges.push({ id: key, source_card: third.card_id, source_port: 'video', target_card: key, target_port: 'video' })
    draft.document.input_order[key] = { video: [key] }
  }
  const pause = async value => assert.ok((await page.request.post(controls, { data: { pause_worker: value } })).ok())
  await pause(true)
  await save(b, draft)
  const pending = await read(url)
  assert.deepEqual(pending.task_locations.filter(t => t.role === 'input').map(t => t.state), ['queued', 'queued'])
  for (const key of processors) assert.ok(pending.canvas_locations.some(row => row.card_id === key))
  assert.equal((await page.request.delete(url)).status(), 409)
  await pause(false)
  let outputs
  for (let i = 0; i < 120; i++) {
    outputs = (await runtime()).current_outputs
    if (processors.every(key => outputs[key]?.[0].available)) break
    await page.waitForTimeout(250)
  }
  const task = outputs.audio_track[0].processing_task_id
  assert.ok(pending.task_locations.some(row => row.task_id === task && row.role === 'input'))
  const audio = outputs.audio_track[0].file_id
  assert.ok(audio && outputs.last_frame[0].available)
  assert.equal(new Set([id, frame, audio]).size, 3)
  const locations = (await read(url)).canvas_locations
  assert.ok(locations.some(row => row.card_id === 'last_frame'))
  assert.ok(!locations.some(row => row.card_id === 'audio_track'))
  const bytes = await download(audio)
  const next = await read(b())
  const doc = next.document
  doc.cards = doc.cards.filter(c => !processors.includes(c.id))
  doc.edges = doc.edges.filter(e => !processors.includes(e.id))
  for (const key of processors) delete doc.input_order[key]
  doc.cards.push({ type: 'content.audio', id: 'sound', file_id: audio })
  await save(b, next)
  await publish('yellow')
  const calls = await read(controls)
  const detail = await read(url)
  console.log('解除后', id, detail.task_locations, '音轨任务', task)
  assert.equal(detail.history_eligibility, 'eligible')
  assert.ok(detail.can_request_deletion)
  const files = await page.context().browser().newPage({ locale: 'zh-CN' })
  await files.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const open = key => files.goto(new URL('/files?file=' + key, page.url()).href)
  await open(id)
  const modal = files.getByRole('dialog')
  await modal.getByRole('button', { name: '删除文件', exact: true }).click()
  const receipt = files.waitForResponse(r => r.request().method() === 'DELETE')
  await modal.getByRole('button', { name: '确认删除', exact: true }).click()
  const response = await receipt
  assert.equal(response.status(), 200, await response.text())
  const removed = await verifyFileCleanup({ page, read, url, id, response })
  console.log('清理', removed.keys, '保留', frame, audio)
  assert.equal((await page.request.get(url + '/download')).status(), 410)
  assert.deepEqual((await read(url)).task_locations, detail.task_locations)
  await page.reload()
  assert.deepEqual(fixed((await read(b())).document).frame_origin, origin)
  assert.equal((await precheck()).input.video_media.frames.first.file_id, frame)
  for (const [key, original] of [[frame, image], [audio, bytes]]) {
    const info = await read(file(key))
    assert.deepEqual(Object.keys(info.projects), ['canvas-project'])
    assert.ok(info.canvas_locations.some(row => row.kind === 'card_content'))
    assert.equal((await page.request.delete(file(key))).status(), 409)
    await open(key)
    const media = modal.locator(key === audio ? '.file-preview-media audio' : '.file-preview-media img')
    if (key === audio) {
      await media.evaluate(player => player.play(), undefined, { timeout: 6000 })
      await files.waitForFunction(() => document.querySelector('.file-preview-media audio')?.currentTime > 0.1,
        undefined, { timeout: 6000 })
      // 管道输出的 VBR MP3 没有时长索引，按实际解码样本数核对八秒。
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-ar', '8000', '-ac', '1', '-f', 's16le', '-'],
        { input: original })
      assert.ok(Math.abs(pcm.length / 16000 - 8) < 0.1)
    } else await media.evaluate(img => img.decode(), undefined, { timeout: 6000 })
    assert.deepEqual(await download(key), original)
    execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'null', '-'], { input: original })
  }
  await files.close()
  const end = await read(controls)
  for (const key of ['media_calls', 'video_posts', 'check_calls', 'analysis_calls']) assert.deepEqual(end[key], calls[key])
}
