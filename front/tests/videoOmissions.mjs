import assert from 'node:assert/strict'
import { produceStuntSegments } from './produceStuntSegments.mjs'

export async function videoOmissions(context, front, rear, save, texts) {
  const { api, canvas, studio, query, send, read, controls, page, stuntFile } = context
  const url = studio + '/generation-canvases/' + canvas.id
  let revision = canvas.revision
  const preview = async card => {
    revision = (await save(revision)).revision
    const result = await read(url + '/precheck' + query, { card_id: card.id })
    console.log('预检', revision, result.diagnostics, result.input?.text, result.model)
    return result
  }
  console.log('交付', canvas.id, front.id, rear.id)
  await send(api + '/api/v1/llm/models', {
    id: 'mix-video', name: 'viduq3-mix', category: 'video', provider_id: 'story-video-provider',
  })
  const [stunt, original] = rear.input_bindings
  stunt.input_port = original.input_port = 'first_frame'
  const blocked = await preview(rear)
  assert.equal(blocked.preview_token, null)
  assert.ok(blocked.diagnostics.some(d => d.code === 'FRAME_COUNT_EXCEEDED'))
  original.input_port = 'reference_image'
  Object.assign(stunt, { input_port: 'subject_image', subject_name: '替身' })
  rear.model_id = 'mix-video'
  const ref = b => ({ id: crypto.randomUUID(), kind: 'reference', binding_id: b.id })
  rear.prompt.segments = [ref(stunt), rear.prompt.segments.at(-1), ref(original), {
    id: crypto.randomUUID(), kind: 'instruction', command: '主体参考', parameters: { name: '替身' }, references: [ref(stunt)],
  }]
  // 仅剩不支持的专属指令时，不能把省略当作空请求的发送许可。
  const segments = rear.prompt.segments
  rear.input_bindings = [stunt]
  rear.prompt.segments = [segments.at(-1)]
  await assert.rejects(save(revision), /422.*VIDEO_MODE_UNSUPPORTED/)
  assert.equal((await read(url + query)).revision, revision)
  rear.input_bindings = [stunt, original]
  rear.prompt.segments = segments
  const skipped = await preview(rear)
  assert.ok(skipped.diagnostics.some(d => d.code === 'VIDEO_REFERENCE_UNAVAILABLE'))
  assert.equal(skipped.input.text, '替身' + texts[1] + '[@1]')
  front.config.ratio = '9:16'
  front.model_id = 'other-video'
  for (const input_port of ['first_frame', 'last_frame']) {
    front.input_bindings.push({ id: crypto.randomUUID(), input_port, subject_name: null, source: front.input_bindings[0].source })
  }
  const combination = await preview(front)
  assert.equal(combination.diagnostics.filter(d => d.code === 'VIDEO_REFERENCE_COMBINATION_OMITTED').length, 2)
  assert.ok(combination.can_run && skipped.can_run)
  assert.equal(combination.input.video_media.frames.first, null)
  assert.equal(combination.input.video_media.frames.last, null)
  assert.ok(combination.diagnostics.some(d => d.code === 'VIDEO_PARAMETER_DECLARATION_MISMATCH'))
  assert.deepEqual((await read(controls)).media_calls, [])
  assert.deepEqual((await read(url + '/runtime' + query)).runs, [])
  const subject = ['default', 'admin']
  await send(controls, { subject, denied_projects: ['canvas-project'] })
  for (const [path, data] of [['/precheck', { card_id: rear.id }],
    ['/runs', { request_id: crypto.randomUUID(), preview_token: combination.preview_token }]]) {
    const denied = await page.request.post(url + path + query, { data })
    assert.equal(denied.status(), 403, await denied.text())
  }
  await send(controls, { subject })
  assert.deepEqual((await read(url + '/runtime' + query)).runs, [])
  await page.getByRole('region', { name: '已有画布' }).getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + canvas.id)
  const saved = (await read(url + query)).document
  for (const card of [front, rear]) assert.deepEqual(saved.cards.find(c => c.id === card.id), card)
  await produceStuntSegments({ ...context, texts: [texts[0], skipped.input.text], omissions: [combination, skipped] })
  rear.model_id = 'other-video'
  // 普通参考优先，换回兼容型号仍须主动切换用途，保留原主体绑定和指令。
  const compatible = await preview(rear)
  assert.ok(compatible.diagnostics.some(d => d.code === 'VIDEO_REFERENCE_COMBINATION_OMITTED'))
  original.input_port = 'first_frame'
  const restored = await preview(rear)
  assert.ok(restored.can_run)
  assert.deepEqual(restored.input.video_media.subjects.map(g => [g.name, g.media.map(m => m.file_id)]),
    [['替身', [stuntFile.id]]])
  assert.equal((await read(controls)).media_calls.length, 2)
  assert.equal((await read(url + '/runtime' + query)).runs.length, 2)
}

export async function checkRequiredFrame({ next, model, canvasUrl, send, read, studio, query }) {
  const { revision, document } = next
  const url = studio + '/generation-canvases/' + document.id
  const preview = () => read(url + '/precheck' + query, { card_id: model.id })
  model.prompt.segments = [{ kind: 'text', text: '接上镜向右转身', id: crypto.randomUUID() }]
  const save = expected_revision => send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision, document }, 'PUT')
  await save(revision)
  const ready = await preview()
  console.log('承接', document.id, ready.diagnostics, ready.input.video_media)
  assert.ok(ready.can_run && ready.input.video_media.frames.first)
  model.input_bindings.push({ ...model.input_bindings[0], id: crypto.randomUUID(), input_port: 'subject_image', subject_name: '演员' })
  await save(revision + 1)
  const blocked = await preview()
  console.log('承接冲突', blocked.diagnostics)
  assert.equal(blocked.preview_token, null)
  assert.ok(blocked.diagnostics.some(d => d.code === 'BRIDGE_FRAME_REQUIRED' && d.blocks.includes('run')))
  model.input_bindings = []
  await save(revision + 2)
  const missing = await preview()
  assert.equal(missing.preview_token, null)
  assert.ok(missing.diagnostics.some(d => d.code === 'BRIDGE_FRAME_REQUIRED' && d.blocks.includes('run')))
  assert.deepEqual((await read(url + '/runtime' + query)).runs, [])
}
