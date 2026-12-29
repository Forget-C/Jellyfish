import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { assertControlReachable, openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

// 只构造画布输入，调用方独立核对交付依据、提示词及每一件实收原图。
export function bindAppearance(document, model, order, id, file, text) {
  const image = { id: crypto.randomUUID(), type: 'content.image', file_id: file }
  document.cards.push(image)
  const edge = { id: crypto.randomUUID(), source_card: image.id, source_port: 'image', target_card: model.id, target_port: 'image' }
  document.edges.push(edge)
  order.push(edge.id)
  const source = { canvas_id: document.id, card_id: image.id, port_id: 'image', position: 0 }
  model.input_bindings.push({ id, input_port: 'image', source, prompt_owned: true })
  model.prompt.segments.push({ id: crypto.randomUUID(), kind: 'text', text },
    { id: crypto.randomUUID(), kind: 'reference', binding_id: id, source })
}

// 从首交的出镜依据明确选用原件，不改变镜头、制作位置或演员。
export async function produceCasting(context) {
  const { page, read, send, controls, api, canvasUrl, target, cv, rec, librarySource,
    callsBefore, tasksBefore, young, old, actor } = context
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
    bindAppearance(document, model, order, id, row.reference_file_id, name + place + purpose)
  }
  document.input_order[model.id] = { image: order }
  await send(canvasUrl, { request_id: crypto.randomUUID(), expected_revision: cv.revision, document }, 'PUT')
  const ready = await read(canvasUrl)
  assert.equal(callsBefore.analysis_calls.length, 1)
  assert.equal(callsBefore.media_calls.length, librarySource ? 0 : 1)
  const { file, media } = await runCasting(context, { model, shot, position, ready,
    members: [young, old], prompt: '青年林渡门左递表image 1老年林渡门右接表image 2',
    media: callsBefore.media_calls, beforeRun: async () => {
      assert.deepEqual(await read(api + '/api/v1/film/tasks'), tasksBefore)
    } })
  await checkLatePreview(page, model.id, file)
  assert.deepEqual(await read(target), plan)
  const reopened = await read(controls)
  assert.deepEqual(reopened.media_calls, media)
  for (const key of ['analysis_calls', 'direction_calls', 'calls', 'check_calls', 'video_posts'])
    assert.deepEqual(reopened[key], callsBefore[key])
}

export async function runCasting({ page, read, studio, list, canvasUrl, controls, buffers }, { model, shot, position, ready,
  members, prompt, media, beforeRun, previous = [], previewOnly = false, openWithKeyboard }) {
  const endpoint = path => canvasUrl.replace('?', path + '?')
  await page.goto(list)
  await page.getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + ready.id)
  const open = openWithKeyboard || openCanvasCard
  const detail = await open(page, model.id)
  const pending = path => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(path))
  const precheck = detail.getByRole('button', { name: '预检运行' })
  const [responsePreview] = await Promise.all([pending('/precheck'), openWithKeyboard ? precheck.press('Enter') : precheck.click()])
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
  assert.equal(receipt.canvas_id, ready.id)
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
  await open(page, model.id)
  await page.getByRole('region', { name: '当前正式输出', exact: true }).waitFor()
  assert.deepEqual(await read(endpoint('/run-receipt'), command), receipt)
  assert.deepEqual((await read(endpoint('/runtime'))).runs, state.runs)
  assert.deepEqual((await read(endpoint(''))).document, ready.document)
  assert.deepEqual((await read(controls)).media_calls, after.media_calls)
  return { runs: state.runs, media: after.media_calls, command, receipt, file, digest }
}

// 先打开详情，再放行真实原件与尺寸请求，覆盖预览晚于编辑器定位的情况。
async function checkLatePreview(page, id, file) {
  const gate = Promise.withResolvers()
  const pattern = '**/files/' + file + '**'
  const card = page.locator(`[data-card-id="${id}"]`)
  const candidates = page.getByLabel('管理候选与采用', { exact: true })
  await page.route(pattern, async route => {
    await gate.promise
    await route.continue()
  })
  try {
    await page.reload()
    await card.press('Enter')
    await candidates.waitFor()
    const height = (await card.boundingBox()).height
    gate.resolve()
    await card.locator(`img[data-preview-file-id="${file}"]`).evaluate(image => image.decode())
    await candidates.click({ trial: true })
    await assertControlReachable(candidates, '正式输出预览加载后')
    await candidates.click()
    await page.getByRole('region', { name: '已保存直接输入' }).waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await candidates.waitFor({ state: 'hidden' })
    assert.ok((await card.boundingBox()).height > height, '关闭详情后恢复正式输出的实际比例')
  } finally {
    gate.resolve()
    await page.unroute(pattern)
  }
}
