import assert from 'node:assert/strict'

export async function verifyCandidates({ page, read, send, endpoint, receipt, used, saved, verify, output, material, adopted, file, locate }) {
  const { document, revision } = await read(endpoint(''))
  const source = document.cards.find(c => c.id === receipt.card_id)
  // 仅添加连线，保留原卡的实际输入绑定。候选名称与已采用卡相同。
  document.display_titles = { ...document.display_titles, ['card:' + source.id]: '晨光', 'card:consumer': '晨光' }
  document.edges.push({ id: 'candidate', source_card: 'material', source_port: 'image', target_card: source.id, target_port: 'image' })
  document.input_order[source.id].image.push('candidate')
  const position = doc => doc.cards.find(c => c.id === receipt.production.shot_card_id).production_positions.find(p => p.position_id === 'opening')
  position(document).external_sources = [{ card_id: 'material', file_id: used }]
  await send(endpoint(''), { expected_revision: revision, request_id: crypto.randomUUID(), document }, 'PUT')
  const check = await send(endpoint('/precheck'), { card_id: source.id })
  assert.deepEqual(check.input.media.map(m => m.file_id), [document.cards.find(c => c.id === source.input_bindings[0].source.card_id).file_id])
  await verify(used, output, material, adopted)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.reload()
  await page.getByRole('button', { name: '画布成果', exact: true }).click()
  const drawer = page.getByRole('complementary', { name: '画布成果' })
  const button = name => drawer.getByRole('button', { name, exact: true })
  const detail = await read(file(used))
  const chosen = drawer.getByRole('checkbox', { name: '选择 ' + detail.name, exact: true })
  await chosen.check({ timeout: 5000 })
  await verify(used, output, material, adopted)
  await chosen.uncheck()
  assert.equal(await chosen.isChecked(), false)
  await button('镜头选片').click()
  await button('试看 · ' + used.slice(0, 8)).last().click()
  await drawer.locator('img[data-preview-file-id="' + used + '"]').evaluate(img => img.decode())
  await verify(used, output, material, adopted)
  await button('结束试看').click()
  await button('试看 · ' + saved.slice(0, 8)).click()
  await button('对比 · ' + used.slice(0, 8)).last().click()
  for (const id of [saved, used]) await drawer.locator('img[data-preview-file-id="' + id + '"]').evaluate(img => img.decode())
  await verify(used, output, material, adopted)
  await button('结束试看').click()
  assert.ok(!position((await read(endpoint(''))).document).selection)
  await verify(used, output, material, adopted)
  const save = page.waitForResponse(r => r.request().method() === 'PUT' && new URL(r.url()).pathname === new URL(endpoint('')).pathname)
  await button('选用 material · 外部成果').click()
  assert.ok((await save).ok())
  const selected = [receipt.production.shot_card_id, 'selection']
  await verify(used, output, material, adopted, selected)
  await locate(used, /正式选片/, receipt.production.shot_card_id)
  const update = async edit => {
    const latest = await read(endpoint(''))
    edit(latest.document)
    await send(endpoint(''), { expected_revision: latest.revision, request_id: crypto.randomUUID(), document: latest.document }, 'PUT')
  }
  // 再加一张实际采用卡，移除候选后两张卡的输入和外部选片都应保留。
  const second = ['alternate', 'adopted_input']
  await update(doc => {
    assert.equal(position(doc).selection.file_id, used)
    doc.cards.push({ ...structuredClone(doc.cards.find(c => c.id === 'consumer')), id: second[0] })
    doc.edges.push({ ...doc.edges.find(e => e.id === 'reference'), id: 'other', target_card: second[0] })
    doc.input_order[second[0]] = { image: ['other'] }
  })
  const actual = await send(endpoint('/precheck'), { card_id: second[0] })
  assert.ok(actual.can_run, JSON.stringify(actual.diagnostics))
  assert.deepEqual(actual.input.media.map(m => m.file_id), [used])
  await verify(used, output, material, adopted, selected, second)
  await update(doc => {
    doc.edges = doc.edges.filter(e => e.id !== 'candidate')
    doc.input_order[source.id].image = doc.input_order[source.id].image.filter(id => id !== 'candidate')
  })
  await verify(used, output, material, adopted, selected, second)
  await update(doc => {
    doc.edges = doc.edges.filter(e => e.id !== 'other')
    doc.cards = doc.cards.filter(c => c.id !== second[0])
    delete doc.input_order[second[0]]
  })
  await verify(used, output, material, adopted, selected)
  await update(doc => {
    delete position(doc).selection
    delete position(doc).external_sources
  })
  await verify(used, output, material, adopted)
}
