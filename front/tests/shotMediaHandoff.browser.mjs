import { openModelInspection } from './generationCanvasWorkbench.browser-helpers.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
const dir = await mkdtemp(tmpdir() + '/shot-handoff-')
const fixture = dir + '/sample.mp4'
const encode = colors => execFileSync('ffmpeg', ['-y', '-v', 'error', ...colors.flatMap((color, index) =>
  ['-f', 'lavfi', '-i', 'color=' + color + ':s=128x128:r=10:d=' + [7, 0.5, 0.5][index]]), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8',
  '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', fixture])
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's10a-66-handoff-', port: 29366, apiPort: 28366, env: { CANVAS_BROWSER_STORYBOARD_PLANNING: "1", CANVAS_BROWSER_SCENE_STORYBOARD: '1', CHAPTER_IDENTITY_TEST: '1', CANVAS_BROWSER_STORYBOARD_VIDEO_FIXTURE: fixture },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const query = '?project_id=canvas-project'
  await send(studio + '/chapters', { id: 'rain', project_id: 'canvas-project', title: '旧雨', index: 1, raw_text: '月下雨停。' })
  const { id, document } = await send(studio + '/chapters/rain/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const url = suffix => studio + '/generation-canvases/' + id + suffix + query
  encode(['blue', 'lime', 'red'])
  const clip = await readFile(fixture)
  const image = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=yellow:s=640x360',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'])
  const corrected = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'crop=320:180',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { input: image })
  const sources = {}
  for (const [kind, buffer, ext, port] of [['image', image, 'png', 'first_frame'], ['video', clip, 'mp4', 'subject_video']]) {
    const upload = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', usage_kind: 'generation_upload', file: { name: kind + '.' + ext, mimeType: kind + '/' + ext, buffer },
    } })
    assert.ok(upload.ok(), await upload.text())
    sources[kind] = (await upload.json()).data.id
    document.cards.push({ id: kind, type: 'content.' + kind, file_id: sources[kind] })
    document.edges.push({ id: kind, source_card: kind, source_port: kind, target_card: 'after', target_port: port })
    document.input_order.after ??= {}
    document.input_order.after[port] = [kind]
  }
  document.cards.push({ id: 'shot', type: 'direction.shot', productions: [{ model_card_id: 'after', role: 'segment' }] },
    { id: 'after', type: 'model.video', model_id: 'planning-default', config: { seconds: 5, resolution: '720p', ratio: '17:13' },
      prompt: { segments: [{ kind: 'text', id: 't', text: '雨夜' }] } })
  const save = ({ revision, document }) => send(url(''), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
  await save({ revision: 0, document })
  const read = () => send(url(''))
  const target = state => state.document.cards.find(c => c.id === 'after')
  const preview = () => send(url('/precheck'), { card_id: 'after' })
  const calls = async () => (await send(api + '/test/runtime-controls')).media_calls
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project/chapters/rain/canvases/' + id)
    await page.locator('[data-card-id="after"]').press('Enter')
    await page.locator('.generation-material-composer').waitFor()
    await openModelInspection(page)
  }
  const uses = page.getByRole('region', { name: '视频实际输入' })
  const settled = () => page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open()
  assert.equal(target(await read()).input_bindings.length, 0)
  await uses.getByRole('button', { name: '采用 @图片1 为首帧' }).click()
  await settled()
  const blocked = await preview()
  assert.equal(blocked.can_run, false, JSON.stringify(blocked.diagnostics))
  assert.ok(blocked.diagnostics.some(d => d.blocks.includes('run') && d.target.path?.includes('ratio')))
  const state = await read()
  target(state).config.ratio = '16:9'
  await save(state)
  const submit = async (file, kind, bytes, count) => {
    const check = await preview()
    assert.ok(check.can_run, JSON.stringify(check.diagnostics))
    assert.equal(check.input.media[0].file_id, file)
    assert.equal((await calls()).length, count)
    const { run_id } = await send(url('/runs'), { request_id: crypto.randomUUID(), preview_token: check.preview_token })
    for (let i = 0; i < 100; i++) {
      const run = (await send(url('/runtime'))).runs.find(r => r.id === run_id)
      if (run?.lifecycle === 'finished') {
        const node = run.nodes[0]
        assert.equal(node.status, 'succeeded', node.error_message)
        assert.equal(node.basis.input.media[0].file_id, file)
        const received = await calls()
        assert.equal(received.length, count + 1)
        const body = received.at(-1).body
        assert.equal(body.model, check.model.name)
        assert.equal(body.duration, 5)
        assert.equal(body.resolution, '720p')
        assert.deepEqual(await (await page.request.get(studio + '/files/' + node.outputs[0].file_id + '/download')).body(), clip)
        assert.equal(body.prompt, check.input.text)
        const data = kind === 'image' ? body.images : body.subjects[0].videos
        assert.deepEqual(data.map(item => Buffer.from(item.split(',')[1], 'base64')), [bytes])
        process.stdout.write([id, run_id, body.model, file, node.outputs[0].file_id].join(' ') + '\n')
        return
      }
      await page.waitForTimeout(150)
    }
    throw Error('Missing run receipt')
  }
  await submit(sources.image, 'image', image, 0)
  const proposal = await read()
  proposal.document.cards.push({ id: 'correction', type: 'content.image' })
  proposal.document.edges.push({ id: 'corrected', source_card: 'correction', source_port: 'image',
    target_card: 'after', target_port: 'first_frame' })
  proposal.document.input_order.after.first_frame.push('corrected')
  await save(proposal)
  await page.reload()
  await page.locator('[data-card-id="correction"]').press('Enter')
  const uploadCorrection = async files => {
    const chooser = page.waitForEvent('filechooser')
    await page.locator('.wb-details:visible').getByRole('button', { name: '上传图片', exact: true }).click()
    await (await chooser).setFiles(files)
  }
  await uploadCorrection([])
  assert.equal((await preview()).input.video_media.frames.first.file_id, sources.image)
  await uploadCorrection({ name: '雨夜修正.png', mimeType: 'image/png', buffer: corrected })
  await page.locator('.wb-details:visible').getByRole('button', { name: '替换图片', exact: true }).waitFor()
  await settled()
  const correction = (await read()).document.cards.find(c => c.id === 'correction')
  assert.ok(correction.file_id)
  await open()
  await uses.getByRole('button', { name: '替换首帧为 @图片2' }).click()
  await settled()
  assert.equal((await preview()).input.video_media.frames.first.file_id, correction.file_id)
  await submit(correction.file_id, 'image', corrected, 1)
  const changed = await read()
  target(changed).model_id = 'planning-alternate'
  await save(changed)
  await open()
  await uses.getByRole('textbox', { name: '主体分组 @视频1' }).fill('雨夜')
  await uses.getByRole('button', { name: '采用 @视频1 为主体视频' }).click()
  await settled()
  const conflict = await preview()
  assert.equal(conflict.can_run, false, JSON.stringify(conflict.diagnostics))
  assert.ok(conflict.diagnostics.some(d => d.code === 'VIDEO_REFERENCE_COMBINATION_OMITTED' && d.blocks.includes('run')))
  assert.equal(target(await read()).input_bindings.length, 2)
  await uses.getByRole('button', { name: '取消首帧 @图片2' }).click()
  await settled()
  await submit(sources.video, 'video', clip, 2)
  await open()
  assert.deepEqual(target(await read()).input_bindings.map(b => b.input_port), ['subject_video'])
  assert.equal((await preview()).input.video_media.subjects[0].media[0].file_id, sources.video)
} finally {
  await cleanup()
  await rm(dir, { recursive: true })
}
