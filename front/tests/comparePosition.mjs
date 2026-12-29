import assert from 'node:assert/strict'

export async function verifyPosition({ page, read, send, endpoint, controls, receipt, node, api, after, studio }) {
  const { document, revision } = await read(endpoint(''))
  const shot = document.cards.find(c => c.id === receipt.production.shot_card_id)
  const original = document.cards.find(c => c.id === receipt.card_id)
  const second = { ...structuredClone(original), id: 'alternate' }
  const photo = document.cards.find(c => c.id === original.input_bindings[0].source.card_id)
  const place = card => card.production_positions.find(p => p.position_id === 'opening')
  place(shot).external_sources = [{ card_id: photo.id, file_id: photo.file_id }]
  shot.productions.push({ model_card_id: second.id, position_id: 'opening', role: 'start_frame' })
  original.config.count = 1
  const buffer = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 113
    return canvas.toDataURL().split(',')[1]
  })
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id: document.project_id, usage_kind: 'generation_upload',
    file: { name: 'unplaced.png', mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64') },
  } })
  assert.ok(upload.ok(), await upload.text())
  const unknown = { id: 'unplaced', type: 'content.image', file_id: (await upload.json()).data.id }
  document.cards.push(second, unknown)
  document.edges.push({ id: 'another', source_card: photo.id, source_port: 'image', target_card: second.id, target_port: 'image' })
  document.input_order[second.id] = { image: ['another'] }
  await send(endpoint(''), { expected_revision: revision, request_id: crypto.randomUUID(), document }, 'PUT')
  await send(controls, { truncate_second_image: true })
  const preview = await send(endpoint('/precheck'), { card_id: second.id })
  assert.ok(preview.can_run, JSON.stringify(preview.diagnostics))
  assert.deepEqual(preview.input.media.map(m => m.file_id), [photo.file_id])
  const command = { request_id: crypto.randomUUID(), preview_token: preview.preview_token }
  const partial = await send(endpoint('/runs'), command)
  assert.deepEqual(await read(endpoint('/run-receipt'), command), partial)
  assert.equal(partial.production.position_id, 'opening')
  const runtime = () => read(endpoint('/runtime'))
  let run
  for (let i = 0; i < 100; i++) {
    run = (await runtime()).runs.find(r => r.id === partial.run_id)
    if (run?.lifecycle === 'finished') break
    await page.waitForTimeout(200)
  }
  const [failed] = run.nodes
  assert.equal(failed.status, 'failed')
  assert.equal(failed.outputs.length, 1)
  assert.deepEqual(partial.task_ids, [failed.task_id])
  assert.equal(failed.result_set_id, null)
  const [complete] = failed.outputs
  assert.ok(complete.available)
  console.log('次卡', partial.run_id, failed.task_id, complete.file_id)
  const task = await read(api + '/api/v1/film/tasks/' + failed.task_id + '/result')
  assert.equal(task.status, 'failed')
  assert.deepEqual(task.outputs.map(o => o.file_id), [complete.file_id])
  const calls = (await read(controls)).media_calls
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].body, after.media_calls[0].body)
  await page.setViewportSize({ width: 1920, height: 1080 })
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const button = name => drawer.getByRole('button', { name, exact: true })
  const open = async (checkFiles = false) => {
    await page.reload()
    await page.getByRole('button', { name: '画布成果', exact: true }).click()
    if (checkFiles) {
      const files = await read(endpoint('/files'))
      const file = files.items.find(item => item.file_id === unknown.file_id)
      assert.ok(file?.sources.some(source => source.card_id === unknown.id))
      await button('预览 ' + file.name).waitFor()
      await button('按分镜').click()
      const unplaced = drawer.getByRole('heading', { name: '未关联' })
      await unplaced.waitFor()
      await unplaced.locator('xpath=../following-sibling::li').filter({ has: page.getByRole('button', { name: '预览 ' + file.name, exact: true }) }).first().waitFor()
    }
    await button('镜头选片').click()
  }
  await open(true)
  const [first, chosen] = node.outputs
  const id = item => item.file_id.slice(0, 8)
  for (const item of [first, chosen, photo, complete]) await button('试看 · ' + id(item)).waitFor()
  assert.equal(await button('试看 · ' + id(unknown)).count(), 0)
  assert.equal(await drawer.getByRole('button', { name: /选用 alternate/ }).count(), 1)
  await button('试看 · ' + id(chosen)).click()
  await button('对比 · ' + id(complete)).click()
  const decode = item => drawer.locator('img[data-preview-file-id="' + item.file_id + '"]').evaluate(img => img.decode())
  await decode(chosen)
  await decode(complete)
  await button('对比 · ' + id(photo)).click()
  await decode(photo)
  const details = drawer.locator('details').filter({ hasText: '原输入与依据' })
  for (const item of await details.all()) await item.locator('summary').click()
  await details.first().getByText(receipt.run_id, { exact: false }).waitFor()
  assert.match(await details.first().innerText(), /晨光落在厂房image 1/)
  await details.last().getByText(/已有验收报告/).waitFor()
  assert.match(await details.last().innerText(), /外部成果/)
  assert.doesNotMatch(await details.last().innerText(), /gpt-image|再生成/)
  const compile = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/compile'))
  await button('按此结果再生成').click()
  assert.ok((await compile).ok())
  const dialog = page.getByRole('dialog', { name: '按此结果再生成' })
  await dialog.getByText(/重新授权/).waitFor()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  const note = drawer.getByLabel('素材备注 · ' + id(chosen))
  await note.fill('保留晨光')
  await button('选用 ' + original.id + ' · 结果 2').click()
  await page.getByRole('status', { name: '画布保存状态' }).filter({ hasText: '已保存' }).waitFor()
  await open()
  await drawer.getByText('已选用 ' + original.id + ' · 结果 2', { exact: false }).waitFor()
  await button('试看 · ' + id(chosen)).click()
  assert.equal(await note.inputValue(), '保留晨光')
  const saved = (await read(endpoint(''))).document
  const selection = place(saved.cards.find(c => c.id === shot.id)).selection
  assert.deepEqual(selection, { card_id: original.id, run_id: receipt.run_id, file_id: chosen.file_id, position: 1, modality: 'image' })
  assert.deepEqual(saved.cards.find(c => c.id === original.id).config, original.config)
  const final = await runtime()
  assert.equal(final.runs.length, 2)
  assert.deepEqual(final.current_outputs[original.id].map(o => o.file_id), [first.file_id, chosen.file_id])
  const observed = await read(controls)
  assert.deepEqual(observed.media_calls, calls)
  for (const key of ['calls', 'check_calls', 'analysis_calls', 'direction_calls', 'video_posts']) {
    assert.deepEqual(observed[key], after[key])
  }
  console.log('选片', selection, photo.file_id)
}
