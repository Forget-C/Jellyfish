import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { openCanvasCard } from './generationCanvasWorkbench.browser-helpers.mjs'

export async function produceStartImage({ receipts, page, list, canvas, shot, studio, query, read, send, controls, image, sameContent, api, baseline, compareEntries, effectiveSettings, archiveRecovery, comparePosition, fileResultItems }) {
  const still = canvas.document.cards.find(c => c.type === 'model.image')
  const card_id = still.id
  const endpoint = suffix => studio + '/generation-canvases/' + canvas.id + suffix + query
  const preview = () => send(endpoint('/precheck'), { card_id })
  const blocked = await preview()
  assert.equal(blocked.can_run, false)
  assert.equal(blocked.preview_token, null)
  assert.ok(blocked.diagnostics.some(d => d.code === 'MODEL_REQUIRED'))
  assert.equal(blocked.input.text, '晨光落在厂房[media:1]')
  const before = await read(controls)
  assert.deepEqual(before.media_calls.map(c => c.body.prompt), receipts ? ['独立试拍雨夜'] : [])
  if (compareEntries) {
    const document = structuredClone(canvas.document)
    const other = document.cards.find(c => c.type === 'content.image' && c.file_id !== image)
    document.edges.push({ id: 'unused', source_card: other.id, source_port: 'image', target_card: card_id, target_port: 'image' })
    document.input_order[card_id].image.unshift('unused')
    await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document }, 'PUT')
    console.log('未采用的前置候选', other.file_id)
  }
  await page.goto(list)
  if (receipts) await page.locator('a.chapter-canvas-open[href$="/canvases/' + canvas.id + '"]').click()
  else await page.getByRole('link', { name: '打开画布', exact: true }).click()
  await page.waitForURL('**/canvases/' + canvas.id)
  const detail = await openCanvasCard(page, card_id)
  const select = async (name, id) => {
    await detail.getByRole('combobox', { name: '选择模型' }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(name, { exact: true }).click()
    for (let attempt = 0; attempt < 60; attempt++) {
      const saved = await read(endpoint(''))
      const card = saved.document.cards.find(c => c.id === card_id)
      if (card.model_id === id) {
        assert.deepEqual(card.prompt, still.prompt)
        assert.deepEqual(card.input_bindings, still.input_bindings)
        return saved.revision
      }
      await page.waitForTimeout(200)
    }
    assert.fail('未保存模型 ' + id)
  }
  const check = (value, revision) => {
    assert.ok(value.can_run, JSON.stringify(value.diagnostics))
    assert.equal(value.revision, revision)
    assert.equal(value.input.text, '晨光落在厂房image 1')
    assert.deepEqual(value.input.media.map(m => m.file_id), [image])
    assert.equal(value.input.mapping[0].media_position, 1)
  }
  const first = await select('gpt-image-1-mini', 'single-image')
  const old = await preview()
  check(old, first)
  const paramsWanted = effectiveSettings ? { target_ratio: '1:1', resolution_profile: 'standard', count: 2 }
    : { target_ratio: null, resolution_profile: null, count: 1 }
  if (effectiveSettings) {
    const { document, revision } = await read(endpoint(''))
    document.cards.find(c => c.id === card_id).config = paramsWanted
    await send(endpoint(''), { request_id: crypto.randomUUID(), expected_revision: revision, document }, 'PUT')
    await page.reload()
    await openCanvasCard(page, card_id)
    const changed = await preview()
    console.log('更改数量', changed.model, changed.diagnostics)
    check(changed, revision + 1)
  }
  const current = await select('gpt-image-1', 'story-image-model')
  const rejected = await page.request.post(endpoint('/runs'), { data: {
    request_id: crypto.randomUUID(), preview_token: old.preview_token,
  } })
  assert.equal(rejected.status(), 409, await rejected.text())
  assert.deepEqual(await read(api + '/api/v1/film/tasks'), baseline)
  const response = path => page.waitForResponse(r => new URL(r.url()).pathname.endsWith(path) && r.request().method() === 'POST')
  const precheck = response('/precheck')
  await detail.getByRole('button', { name: '预检运行' }).click()
  const fresh = (await (await precheck).json()).data
  assert.equal(old.model.id, 'single-image')
  assert.equal(fresh.model.id, 'story-image-model')
  assert.deepEqual(fresh.model.params, paramsWanted)
  console.log('起始图修订', canvas.revision, first, current, fresh.input.text, fresh.model)
  check(fresh, current)
  assert.deepEqual((await read(controls)).media_calls, before.media_calls)
  if (archiveRecovery) await send(controls, { truncate_second_image: true })
  const submitted = response('/runs')
  await page.getByRole('button', { name: /^(?:仍然)?生成图片$/ }).click()
  const accepted = await submitted
  assert.ok(accepted.ok(), await accepted.text())
  const receipt = (await accepted.json()).data
  console.log(receipt)
  const command = accepted.request().postDataJSON()
  receipts?.push({ command, receipt })
  assert.equal(command.preview_token, fresh.preview_token)
  assert.deepEqual(await read(endpoint('/run-receipt'), command), receipt)
  assert.equal(receipt.canvas_id, canvas.id)
  assert.equal(receipt.production.role, 'start_frame')
  assert.equal(receipt.production.position_id, 'opening')
  assert.equal(receipt.production.shot_card_id, shot.id)
  assert.equal(receipt.card_id, card_id)
  assert.equal(receipt.task_ids.length, 1)
  let state
  for (let attempt = 0; attempt < 100; attempt++) {
    state = await read(endpoint('/runtime'))
    if (state.runs[0]?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].id, receipt.run_id)
  const [node] = state.runs[0].nodes
  if (archiveRecovery) {
    const { verifyPartialArchive } = await import('./partialArchive.mjs')
    return verifyPartialArchive({ page, node, receipt, read, send, endpoint, api, studio, controls, before, preview, sameContent })
  }
  assert.equal(node.status, 'succeeded', node.error_message)
  assert.equal(node.task_id, receipt.task_ids[0])
  assert.equal(node.outputs.length, paramsWanted.count)
  assert.ok(node.result_set_id && node.current_output_updated)
  const calls = (await read(controls)).media_calls.slice(before.media_calls.length)
  assert.equal(calls.length, 1)
  const { path, body, digest } = calls[0]
  const { images, ...params } = body
  console.log(path, params, digest, node.outputs)
  assert.equal(path, '/v1/images/edits')
  assert.equal(body.model, 'gpt-image-1')
  assert.equal(body.n, paramsWanted.count)
  if (effectiveSettings) assert.equal(body.size, '1024x1024')
  assert.equal(body.prompt, '晨光落在厂房image 1')
  assert.equal(images.length, 1)
  assert.ok(Buffer.from(images[0].image_url.split(',')[1], 'base64').equals(sameContent))
  const result = await read(api + '/api/v1/film/tasks/' + receipt.task_ids[0] + '/result')
  assert.equal(result.status, 'succeeded')
  const digests = effectiveSettings ? [digest, calls[0].second_digest] : [digest]
  assert.equal(new Set(digests).size, paramsWanted.count)
  for (const [i, expected] of digests.entries()) {
    const file = result.outputs[i].file_id
    assert.equal(node.outputs[i].file_id, file)
    assert.equal(state.current_outputs[card_id][i].file_id, file)
    const download = await page.request.get(studio + '/files/' + file + '/download')
    assert.ok(download.ok())
    assert.equal(createHash('sha256').update(await download.body()).digest('hex'), expected)
  }
  await page.reload()
  await openCanvasCard(page, card_id)
  const saved = (await read(endpoint(''))).document.cards.find(c => c.id === card_id)
  if (effectiveSettings) assert.deepEqual(saved.config, paramsWanted)
  assert.deepEqual(saved.prompt, still.prompt)
  assert.deepEqual(saved.input_bindings, still.input_bindings)
  const reopened = await read(endpoint('/runtime'))
  assert.deepEqual(reopened.runs.map(r => r.id), [receipt.run_id])
  assert.equal(reopened.current_outputs[card_id][0].result_set_id, node.result_set_id)
  const after = await read(controls)
  assert.equal(after.media_calls.length, before.media_calls.length + 1)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
    assert.deepEqual(after[key], before[key])
    console.log(key, after[key]?.length)
  }
  if (fileResultItems) {
    const { verifyResultItems } = await import('./fileResultItems.mjs')
    await verifyResultItems({ page, read, send, endpoint, controls, receipt, node, studio, after })
  }
  if (comparePosition) {
    const { verifyPosition } = await import('./comparePosition.mjs')
    await verifyPosition({ page, read, send, endpoint, controls, receipt, node, api, after })
  }
  if (compareEntries) {
    const { compareControl } = await import('./compareControl.mjs')
    const ready = await read(endpoint(''))
    assert.ok(ready.document.edges.some(edge => edge.id === 'unused'))
    await compareControl({ page, read, endpoint, studio, controls, shot, canvas: ready, single: receipt,
      command, preview: fresh, before: after })
  }
}
