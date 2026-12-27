import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const dir = await mkdtemp(tmpdir() + '/shot-handoff-')
const fixture = dir + '/sample.mp4'
const encode = colors => execFileSync('ffmpeg', ['-y', '-v', 'error', ...colors.flatMap((color, index) =>
  ['-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + [7, 0.5, 0.5][index]]), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-handoff-', port: 29364, apiPort: 28364, env: { CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'rain', project_id: 'canvas-project', title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(studio + '/chapters/rain/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const url = suffix => studio + '/generation-canvases/' + id + suffix + query
  document.cards.push({ id: 'shot', type: 'direction.shot', name: '夜雨',
    production_positions: [{ position_id: 'full', purpose: 'segment', handoff: '雨停', use_seconds: 7 }, { position_id: 'next', purpose: 'segment', start: '雨停' }],
    productions: [{ model_card_id: 'rain', position_id: 'full', role: 'segment' }, { model_card_id: 'after', position_id: 'next', role: 'segment' }] },
  { id: 'rain', type: 'model.video', model_id: 'story-video-model', config: { seconds: 5, resolution: '720p', ratio: '16:9' },
    prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } })
  document.cards.push({ ...document.cards.at(-1), id: 'after' })
  const front = document.cards.find(card => card.id === 'rain')
  front.config = { ...front.config, seconds: 8 }
  front.input_bindings = []
  document.input_order = { rain: { first_frame: ['first_frame'], last_frame: ['last_frame'] } }
  for (const [port, color] of [['first_frame', 'red'], ['last_frame', 'magenta']]) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=128x128',
      '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: port + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    document.cards.push({ id: port, type: 'content.image', file_id: (await upload.json()).data.id })
    document.edges ??= []
    document.edges.push({ id: port, source_card: port, source_port: 'image', target_card: 'rain', target_port: port })
    front.input_bindings.push({ id: port, input_port: port,
      source: { canvas_id: id, card_id: port, port_id: 'image', position: 0 } })
  }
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
    return { run_id, file_id: run.nodes[0].outputs[0].file_id, card_id: 'rain', position: 0, modality: 'video' }
  }
  const selected = await generate(['red', 'lime', 'blue'])
  const newer = await generate(['black', 'white', 'yellow'])
  const tailRequest = (await send(api + '/test/runtime-controls')).media_calls.at(-1).body.images[1]
  const current = await send(url(''))
  current.document.cards.find(c => c.id === 'shot').production_positions[0].selection = selected
  await send(url(''), { request_id: crypto.randomUUID(), expected_revision: current.revision, document: current.document }, 'PUT')
  const fileCount = (await send(url('/files'))).items.length
  await page.goto(origin + '/projects/canvas-project/chapters/rain/canvases/' + id)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await button('生成控制').click()
    await page.getByRole('complementary', { name: '生成控制' }).getByRole('button', { name: '夜雨' }).click()
  }
  await open()
  await button('从前段成果选帧').click({ timeout: 4000 })
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const slider = drawer.getByRole('slider', { name: '视频时间位置' })
  const version = drawer.getByRole('combobox', { name: '前段视频' })
  await wait(async () => await slider.inputValue() === '7000')
  assert.equal(await version.inputValue(), selected.file_id)
  await version.selectOption(newer.file_id)
  await wait(async () => await slider.getAttribute('max') === '7999')
  await slider.fill('3210')
  await drawer.getByText('3.210 秒').waitFor()
  await drawer.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await send(url('/files'))).items.length, fileCount)
  await button('从前段成果选帧').click()
  await wait(async () => await slider.inputValue() === '7000')
  const download = async key => (await page.request.get(studio + '/files/' + key + '/download')).body()
  assert.deepEqual(Buffer.from(tailRequest.split(',')[1], 'base64'), await download(document.cards.find(c => c.id === 'last_frame').file_id))
  const before = await download(selected.file_id)
  const tail = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-ss', '7.9', '-vf', 'scale=1:1',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: before })
  assert.ok(tail[2] > 230 && tail[1] < 20 && tail[0] < 20, tail.toString('hex'))
  await button('固定为后段首帧').click()
  const saved = await wait(async () => (await send(url(''))).document.cards.find(card => card.frame_origin))
  assert.equal(saved.frame_origin.at_ms, 7000)
  assert.equal(saved.frame_origin.source_file_id, selected.file_id)
  assert.equal((await send(url(''))).document.cards.find(c => c.id === 'shot').production_positions[0].selection.file_id, selected.file_id)
  assert.deepEqual(await download(selected.file_id), before)
  assert.equal((await send(url('/runtime'))).runs.length, 2)
  await page.reload()
  await open()
  await page.getByText(new RegExp(selected.file_id + '.*7.000')).waitFor({ timeout: 5000 })
  const check = await send(url('/precheck'), { card_id: 'after' })
  assert.equal(check.input.video_media.frames.first.file_id, saved.file_id)
  const { run_id } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
  const run = await wait(async () => (await send(url('/runtime'))).runs.find(item => item.id === run_id && item.lifecycle === 'finished'))
  assert.equal(run.nodes[0].status, 'succeeded', run.nodes[0].error_message)
  const received = (await send(api + '/test/runtime-controls')).media_calls.at(-1).body.images[0]
  const bytes = Buffer.from(received.split(',')[1], 'base64')
  assert.deepEqual(bytes, await download(saved.file_id))
  const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
    '-f', 'rawvideo', 'pipe:1'], { input: bytes })
  assert.ok(pixel[1] > 230 && pixel[0] < 20 && pixel[2] < 20, pixel.toString('hex'))
  console.log('Shot handoff passed', id, run_id, tail.toString('hex'), pixel.toString('hex'))
} finally {
  await cleanup()
  await rm(dir, { recursive: true })
}
