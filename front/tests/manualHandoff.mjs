import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args])
const pixel = (bytes, time = 0) => execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', String(time),
  '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: bytes })
const assertColor = (rgb, channel) => {
  assert.equal(rgb.length, 3)
  assert.ok(rgb.every((value, i) => i === channel ? value > 230 : value < 20), rgb.toString('hex'))
}
const duration = input => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration',
  '-of', 'csv=p=0', 'pipe:0'], { input }))

export async function manualHandoff({ page, studio, b, read, save, controls, after, rear, node, made, fixture, shotName, position }) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const button = name => page.getByRole('button', { name, exact: true })
  const download = async file => (await page.request.get(studio + '/files/' + file + '/download')).body()
  const wait = async get => {
    for (let i = 0; i < 120; i++) {
      const result = await get()
      if (result) return result
      await page.waitForTimeout(200)
    }
    assert.fail('未收到选帧或生成结果')
  }
  const original = await download(made.file_id)
  assert.equal(duration(original), 8)
  assertColor(pixel(original, 7.9), 2)
  const precheck = () => read(b('/precheck'), { card_id: rear })
  assert.equal((await precheck()).can_run, false)
  const pick = async (ms, channel) => {
    await button('生成控制').click()
    const expand = page.getByRole('complementary', { name: '生成控制' }).getByRole('button', { name: shotName, exact: true })
    if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click()
    await button('从前段成果选帧').click()
    const slider = page.getByRole('slider', { name: '视频时间位置' })
    await wait(async () => await slider.getAttribute('max') === '7999')
    assert.equal(await slider.inputValue(), '7000')
    assert.equal(await page.getByRole('combobox', { name: '前段视频' }).inputValue(), made.file_id)
    if (ms !== 7000) await slider.fill(String(ms))
    assert.equal(await slider.inputValue(), String(ms))
    await button('固定为后段首帧').click()
    const frame = await wait(async () => {
      const { cards } = (await read(b())).document
      const binding = cards.find(c => c.id === rear).input_bindings.find(i => i.input_port === 'first_frame')
      return cards.find(c => c.id === binding?.source.card_id)
    })
    const origin = frame.frame_origin
    console.log('固定', frame.file_id, origin)
    assert.equal(origin.source_file_id, made.file_id)
    assert.equal(origin.source_card_id, made.card_id)
    assert.equal(origin.result_set_id, node.result_set_id)
    assert.deepEqual(origin.result, { run_id: made.run_id, node_id: node.id, position: 0 })
    assert.equal(origin.at_ms, ms)
    const image = await download(frame.file_id)
    assertColor(pixel(original, ms / 1000), channel)
    assertColor(pixel(image), channel)
    const check = await precheck()
    assert.ok(check.can_run, JSON.stringify(check.diagnostics))
    assert.equal(check.input.video_media.frames.first.file_id, frame.file_id)
    return { image, check }
  }
  const { image, check } = await pick(7000, 1)
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  assert.deepEqual((await read(b('/runtime'))).runs.map(r => r.id), [made.run_id])
  const path = fixture + '/sample.mp4'
  ffmpeg('-y', '-f', 'lavfi', '-i', 'color=white:s=128x128:r=10:d=5', '-c:v', 'libx264', path)
  const command = { request_id: crypto.randomUUID(), preview_token: check.preview_token }
  const receipt = await read(b('/runs'), command)
  assert.equal(receipt.production.position_id, position)
  const run = await wait(async () => (await read(b('/runtime'))).runs.find(r => r.id === receipt.run_id && r.lifecycle === 'finished'))
  const [part] = run.nodes
  assert.equal(part.status, 'succeeded', part.error_message)
  assert.equal(part.card_id, rear)
  assert.deepEqual(receipt.task_ids, [part.task_id])
  const video = await download(part.outputs[0].file_id)
  assert.deepEqual(video, await readFile(path))
  assert.equal(duration(video), 5)
  const calls = await read(controls)
  for (const key of ['media_calls', 'video_posts', 'video_queries', 'video_downloads']) {
    assert.equal(calls[key].length, after[key].length + 1, key)
  }
  const { path: route, body } = calls.media_calls.at(-1)
  assert.equal(route, '/ent/v2/img2video')
  assert.equal(body.model, 'viduq3-turbo')
  assert.equal(body.prompt, '保持跟拍，转身')
  assert.equal(body.duration, 5)
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].split(',')[1], 'base64'), image)
  console.log('后段', receipt, part.outputs[0].file_id, route, body.duration)
  const current = await read(b())
  current.document.cards.find(c => c.id === rear).input_bindings = []
  await save(b, current)
  await page.reload()
  await pick(3200, 0)
  assert.deepEqual(await read(b('/run-receipt'), command), receipt)
  assert.deepEqual((await read(controls)).media_calls, calls.media_calls)
  assert.equal((await read(b('/runtime'))).runs.length, 2)
}
