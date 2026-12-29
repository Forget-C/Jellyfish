import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
// 通过键盘逐层展开详情，避免正式输出出现后管理区滚出可点击范围。
export async function openCastingCard(page, id) {
  await page.locator(`[data-card-id="${id}"]`).press('Enter')
  const detail = page.locator('.wb-details:visible')
  for (const summary of [detail.getByLabel('管理候选与采用', { exact: true }),
    detail.locator('summary').filter({ hasText: '运行状态与正式输出' })]) {
    await summary.waitFor()
    if (await summary.locator('..').getAttribute('open') === null) await summary.press('Enter')
  }
  return detail
}

// 从首交的出镜依据明确选用原件，不改变镜头、制作位置或演员。
export async function produceCasting({ page, read, send, studio, controls, api, canvasUrl, target, cv, rec, librarySource,
  callsBefore, tasksBefore, young, old, actor, buffers, list }) {
  const endpoint = path => canvasUrl.replace('?', path + '?')
  const plan = await read(target)
  assert.equal(rec.canvas_revision, cv.revision)
  assert.equal(rec.basis_version, plan.basis_version)
  assert.equal(rec.revision, plan.revision)
  assert.equal(rec.plan_id, plan.id)
  const [{ shot_id, position }] = plan.still_positions
  const entry = rec.added.find(r => r.shot_id === shot_id)
  assert.equal(entry.scene_id, 'gate')
  assert.deepEqual(entry.position_ids, [position.position_id])
  const document = structuredClone(cv.document)
  const shot = document.cards.find(c => c.id === entry.card_id)
  const [owner] = shot.productions
  assert.equal(owner.position_id, position.position_id)
  const model = document.cards.find(c => c.id === owner.model_card_id)
  assert.equal(model.type, 'model.image')
  assert.deepEqual(model.input_bindings, [])
  model.model_id = 'story-image-model'
  const basis = document.fixed_source.shot_basis[shot.id]
  assert.equal(basis.shot.id, shot_id)
  const expected = [
    ['young', '青年林渡', '门左', '青衣', actor.id, '递表', young],
    ['old', '老年林渡', '门右', '白衣', null, '接表', old],
  ]
  const order = []
  for (const [id, name, place, look, actorId, purpose, member] of expected) {
    const row = basis.appearances.find(a => a.participant_id === id)
    const use = plan.production_objects.flatMap(o => o.uses).find(u => u.participant_id === id && u.item_id === 'give')
    assert.deepEqual([row.name, row.position, row.look_name, row.item_id], [name, place, look, 'give'])
    assert.equal(row.casting.actor_id, actorId)
    assert.equal(row.casting.character_id, member.character_id)
    const { photo } = row.casting
    assert.deepEqual(photo, use.look_photo)
    assert.deepEqual([photo.look_image_id, photo.file_id, photo.purpose, photo.order],
      [member.id, member.file_id, purpose, order.length + 1])
    assert.equal(row.reference_file_id, member.file_id)
    console.log('位置', JSON.stringify(row))
    const image = { id: crypto.randomUUID(), type: 'content.image', file_id: row.reference_file_id }
    document.cards.push(image)
    const edge = { id: crypto.randomUUID(), source_card: image.id, source_port: 'image', target_card: model.id, target_port: 'image' }
    document.edges.push(edge)
    order.push(edge.id)
    const source = { canvas_id: cv.id, card_id: image.id, port_id: 'image', position: 0 }
    model.input_bindings.push({ id, input_port: 'image', source, prompt_owned: true })
    model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text: name + place + purpose },
      { id: crypto.randomUUID(), kind: 'reference', binding_id: id, source })
  }
  document.input_order[model.id] = { image: order }
  await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: cv.revision, document }, 'PUT')
  const ready = await read(canvasUrl)
  assert.equal(callsBefore.analysis_calls.length, 1)
  assert.equal(callsBefore.media_calls.length, librarySource ? 0 : 1)
  await runCasting({ page, read, studio, list, cv, model, shot, position, ready, endpoint, controls, buffers,
    members: [young, old], prompt: '青年林渡门左递表image 1老年林渡门右接表image 2',
    media: callsBefore.media_calls, beforeRun: async () => {
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    } })
  assert.deepEqual(await read(target), plan)
  const reopened = await read(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
    assert.deepEqual(reopened[key], callsBefore[key])
}

export async function runCasting({ page, read, studio, list, cv, model, shot, position, ready, endpoint, controls, buffers,
  members, prompt, media, beforeRun, previous = [], previewOnly = false }) {
  await page.goto(list)
  await page.getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + cv.id)
  const detail = await openCastingCard(page, model.id)
  const pending = path => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(path))
  const [responsePreview] = await Promise.all([pending('/precheck'),
    detail.getByRole('button', { name: '预检运行' }).press('Enter')])
  const check = (await responsePreview.json()).data
  console.log('预检', JSON.stringify(check.input))
  assert.ok(check.can_run, JSON.stringify(check.diagnostics))
  const files = members.map(m => m.file_id)
  assert.deepEqual(check.input.media.map(m => m.file_id), files)
  assert.equal(check.input.text, prompt)
  assert.equal(check.model.id, 'story-image-model')
  assert.equal(check.revision, ready.revision)
  assert.deepEqual(check.input.mapping.filter(m => m.source).map(m => m.media_position), members.map((_, i) => i + 1))
  const dialog = page.getByRole('dialog', { name: '运行预检' })
  await dialog.waitFor()
  assert.ok((await dialog.innerText()).includes(prompt), await dialog.innerText())
  await beforeRun()
  assert.deepEqual((await read(endpoint('/runtime'))).runs, previous)
  assert.deepEqual((await read(controls)).media_calls, media)
  if (previewOnly) return
  const accepted = pending('/runs')
  await dialog.getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  const response = await accepted
  assert.ok(response.ok(), await response.text())
  const command = response.request().postDataJSON()
  assert.equal(command.preview_token, check.preview_token)
  const receipt = (await response.json()).data
  console.log('运行', JSON.stringify(receipt))
  assert.equal(receipt.request_id, command.request_id)
  assert.equal(receipt.card_id, model.id)
  assert.equal(receipt.canvas_id, cv.id)
  assert.equal(receipt.production.shot_card_id, shot.id)
  assert.equal(receipt.production.position_id, position.position_id)
  let state
  for (let n = 0; n < 100; n++) {
    state = await read(endpoint('/runtime'))
    if (state.runs.at(-1)?.id === receipt.run_id && state.runs.at(-1).lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.deepEqual(state.runs.map(r => r.id), [...previous.map(r => r.id), receipt.run_id])
  const [node] = state.runs.at(-1).nodes
  assert.equal(node.status, 'succeeded', node.error_message)
  assert.deepEqual(receipt.task_ids, [node.task_id])
  assert.equal(node.basis.input.text, prompt)
  assert.deepEqual(node.basis.input.media.map(m => m.file_id), files)
  const after = await read(controls)
  assert.equal(after.media_calls.length, media.length + 1)
  const { path, body, digest } = after.media_calls.at(-1)
  assert.equal(path, members.length ? '/v1/images/edits' : '/v1/images/generations')
  assert.equal(body.model, 'gpt-image-1')
  assert.equal(body.n, 1)
  assert.equal(body.prompt, prompt)
  assert.deepEqual(body.images ?? [], members.map(m => ({ image_url: 'data:image/png;base64,' + buffers.get(m.id).toString('base64') })))
  assert.equal(node.outputs.length, 1)
  assert.ok(node.result_set_id && node.current_output_updated)
  const file = node.outputs[0].file_id
  const result = await page.request.get(studio + '/files/' + file + '/download')
  assert.equal(createHash('sha256').update(await result.body()).digest('hex'), digest)
  console.log('成果', node.result_set_id, file, digest)
  await page.reload()
  await openCastingCard(page, model.id)
  await page.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
  assert.deepEqual(await read(endpoint('/run-receipt'), command), receipt)
  assert.deepEqual((await read(endpoint('/runtime'))).runs, state.runs)
  assert.deepEqual((await read(endpoint(''))).document, ready.document)
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  return { runs: state.runs, media: after.media_calls, command, receipt, file, digest }
}
