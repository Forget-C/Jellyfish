import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const dir = await mkdtemp(tmpdir() + '/shot-extract-')
const fixture = dir + '/sample.mp4'
const encode = colors => execFileSync('ffmpeg', ['-y', '-v', 'error', ...colors.flatMap(color =>
  ['-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=1']), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-extract-', port: 29363, apiPort: 28363, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send, headers } = storyboardRequests(page, api + '/test/runtime-controls')
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'rain', project_id: 'canvas-project', title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(studio + '/chapters/rain/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const url = suffix => studio + '/generation-canvases/' + id + suffix + query
  document.cards.push({ id: 'shot', type: 'direction.shot', name: '夜雨',
    production_positions: [{ position_id: 'full', purpose: 'video' }],
    productions: [{ model_card_id: 'rain', position_id: 'full', role: 'segment' }] },
  { id: 'rain', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } })
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: 0, document }, 'PUT')
  const wait = async read => {
    for (let i = 0; i < 100; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(150)
    }
    throw Error('Result did not arrive')
  }
  const generate = async colors => {
    encode(colors)
    const { preview_token, diagnostics } = await send(url('/precheck'), { card_id: 'rain' })
    assert.ok(preview_token, JSON.stringify(diagnostics))
    const { run_id } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token })
    const run = await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === run_id && item.lifecycle === 'finished'))
    assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
    return run.nodes[0].outputs[0].file_id
  }
  const original = await generate(['red', 'lime', 'blue'])
  assert.notEqual(await generate(['black', 'white', 'yellow']), original)
  const files = async () => (await send(url('/files'))).items
  await page.goto(origin + '/projects/canvas-project/chapters/rain/canvases/' + id)
  const results = page.getByRole('complementary', { name: '画布成果' })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布成果').click()
  await results.getByRole('button', { name: /^预览 / }).filter({ hasText: '历史结果' }).click()
  assert.equal((await files()).length, 2)
  const download = async key => (await page.request.get(studio + '/files/' + key + '/download')).body()
  const before = await download(original)
  const verifyFrame = async (position, channel) => {
    const frame = await wait(async () => (await send(url(''))).document.cards.find(item => item.frame_origin?.at_ms === position))
    assert.equal(frame.frame_origin.source_file_id, original)
    const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
      '-f', 'rawvideo', 'pipe:1'], { input: await download(frame.file_id) })
    assert.ok(pixel[channel] > 230 && pixel.every((value, i) => i === channel || value < 20), pixel.toString('hex'))
    assert.equal((await page.request.delete(studio + '/files/' + frame.file_id)).status(), 409)
  }
  await button('提取首帧').click({ timeout: 4000 })
  await verifyFrame(0, 0)
  const { frame_origin } = (await send(url(''))).document.cards.find(card => card.frame_origin)
  for (const [file, at_ms, code] of [[original, 3000, 'FRAME_EXTRACTION_FAILED'], ['missing', 500, 'INVALID_FRAME_SOURCE']]) {
    const response = await page.request.post(url('/video-frames'), { data: { source_card_id: 'rain', result: frame_origin.result,
      source_file_id: file, at_ms, request_id: crypto.randomUUID() }, headers: headers() })
    assert.equal(response.status(), 422, await response.text())
    assert.equal((await response.json()).data.code, code)
  }
  await button('提取尾帧').click()
  await verifyFrame(2900, 2)
  await button('选帧为图片').click()
  const slider = results.getByRole('slider', { name: '视频时间位置' })
  await slider.waitFor()
  await wait(async () => await slider.getAttribute('max') === '2999')
  await slider.fill('1500')
  await results.getByText('1.500 秒').waitFor()
  assert.equal((await files()).length, 4)
  await button('使用此帧').click()
  await verifyFrame(1500, 1)
  await button('提取音轨').click()
  const track = await wait(async () => (await files()).find(item => item.media_type === 'audio'))
  const samples = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', '1', '-t', '1',
    '-ar', '16000', '-ac', '1', '-f', 's16le', 'pipe:1'], { input: await download(track.file_id) })
  let cycles = 0
  for (let i = 2; i < samples.length; i += 2) {
    if (samples.readInt16LE(i - 2) < 0 && samples.readInt16LE(i) >= 0) cycles++
  }
  assert.ok(Math.abs(cycles - 440) <= 2, String(cycles))
  assert.deepEqual(await download(original), before)
  assert.equal((await send(url('/runtime'))).runs.length, 2)
  assert.equal((await send(url(''))).document.cards.find(card => card.id === 'shot').production_positions[0].selection, undefined)
  await page.reload()
  await button('画布成果').click()
  await results.getByText('共 6 项文件').waitFor()
  for (const item of (await files()).filter(file => file.media_type !== 'video')) {
    await button('预览 ' + item.name).click()
    await results.getByRole('link', { name: '来源视频 · ' + original }).waitFor({ timeout: 5000 })
    await results.getByText(/固定来源/).waitFor()
    await button('返回画布文件').click()
  }
  console.log('Historical extraction passed', id, cycles)
} finally {
  await cleanup()
  await rm(dir, { recursive: true })
}
