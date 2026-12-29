import assert from 'node:assert/strict'

// 同一张交付画布反复保存并独立重读，切换用途不改写正文中的绑定标识。
export async function reviseVideos({ page, endpoint, read, send, videoOwners, controls, stuntFile }) {
  const [front, rear] = videoOwners.map(o => o.model_card_id)
  const inspect = card_id => send(endpoint('/precheck'), { card_id })
  const change = async (id, update) => {
    const { document, revision } = await read(endpoint(''))
    const card = document.cards.find(c => c.id === id)
    update(card)
    await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
    const saved = await read(endpoint(''))
    assert.deepEqual(saved.document, document)
    const check = await inspect(id)
    console.log('配置', id, saved.revision, check.model, check.diagnostics)
    return check
  }
  const reject = async preview => {
    assert.ok(preview.preview_token)
    const response = await page.request.post(endpoint('/runs'), { data: {
      request_id: crypto.randomUUID(), preview_token: preview.preview_token,
    } })
    assert.equal(response.status(), 409, await response.text())
  }
  const before = await read(controls)
  const unavailable = await change(front, c => { c.model_id = 'retired-video' })
  assert.ok(unavailable.diagnostics.some(d => d.code === 'MODEL_UNAVAILABLE'))
  assert.equal(unavailable.preview_token, null)
  const chosen = await change(front, c => { c.model_id = 'other-video' })
  assert.equal(chosen.model.params.seed, null)
  const adjusted = await change(front, c => {
    c.config = { ratio: '9:16', resolution: '1080p', seconds: 6, seed: 376 }
  })
  await reject(chosen)
  assert.deepEqual(adjusted.model.params, { ratio: '9:16', resolution: '1080p', seconds: 6, seed: 376, audio: null })
  assert.ok(adjusted.diagnostics.some(d => d.code === 'VIDEO_PARAMETER_DECLARATION_MISMATCH'))
  const port = to => card => { card.input_bindings[0].input_port = to }
  const frame = await change(rear, port('first_frame'))
  assert.equal(frame.input.video_media.frames.first.file_id, stuntFile.id)
  assert.equal(frame.model.params.ratio, null)
  const restored = await change(rear, port('reference_image'))
  assert.deepEqual(restored.model.params, { ratio: '16:9', resolution: '720p', seconds: 5, seed: null, audio: null })
  assert.deepEqual(restored.input.video_media.reference_images.map(m => m.file_id), [stuntFile.id])
  await reject(frame)
  assert.deepEqual((await read(controls)).media_calls, before.media_calls)
  await page.reload()
  return [adjusted, restored]
}
