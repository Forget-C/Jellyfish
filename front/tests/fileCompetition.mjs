import assert from 'node:assert/strict'

export async function checkFileCompetition({ page, fresh, check, studio, query, target, sourceUrl, sourceCanvas, file, file_id }) {
  const upload = async width => {
    const image = await page.evaluate(width => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      return canvas.toDataURL().split(',')[1]
    }, width)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      project_id: 'canvas-project', file: { name: 'alternate.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    return studio + '/files/' + (await response.json()).data.id
  }
  const old = await check(target + '/discard-preview')
  // 保存画布可能重建登记行。按正式使用位置和归属核对，忽略内部行号及顺序。
  const uses = ({ projects, usage_count, plan_locations, canvas_locations, usages }) => ({
    projects, usage_count, plan_locations,
    cards: canvas_locations.map(row => [row.canvas_id, row.card_id]).sort(),
    registrations: usages.map(row => [row.project_id, row.usage_kind, row.source_ref]).sort(),
  })
  const originalUsage = uses(await check(file))
  const save = (canvas, path) => {
    const document = structuredClone(sourceCanvas.document)
    if (path) document.cards.push({ id: 'alternate', type: 'content.image', file_id: path.split('/').at(-1) })
    return page.request.put(sourceUrl, { data: { request_id: crypto.randomUUID(), expected_revision: canvas.revision, document } })
  }
  const remove = path => fresh.request.delete(path + query)
  const saved = async response => {
    assert.ok(response.ok(), await response.text())
    return check(sourceUrl)
  }
  let current = await saved(await save(sourceCanvas, file))
  const added = await check(file)
  assert.equal(added.usage_count, originalUsage.usage_count + 1)
  const stale = await fresh.request.delete(target + '?token=' + old.token + '&canvas_id=' + sourceCanvas.id)
  assert.equal(stale.status(), 409, await stale.text())
  assert.deepEqual(await check(sourceUrl), current)
  const gone = await upload(123)
  const deleted = await remove(gone)
  assert.ok(deleted.ok(), await deleted.text())
  const rejected = await save(current, gone)
  console.log('先移除', gone, deleted.status(), rejected.status(), await rejected.text())
  assert.equal(rejected.status(), 422)
  assert.equal((await rejected.json()).data.code, 'INVALID_MEDIA_FILE')
  assert.deepEqual(await check(sourceUrl), current)
  assert.deepEqual(await check(file), added)
  const replacement = await upload(124)
  current = await saved(await save(current, replacement))
  assert.deepEqual(uses(await check(file)), originalUsage)
  assert.equal((await remove(replacement)).status(), 409)
  assert.equal((await check(replacement)).usage_count, 1)
  assert.ok((await fresh.request.get(replacement + '/download')).ok())
  const competing = await upload(125)
  const [swap, discard] = await Promise.all([save(current, competing), remove(competing)])
  console.log('换图与移除', file_id, replacement, competing, swap.status(), discard.status(), old.token)
  if (swap.ok()) {
    assert.equal(discard.status(), 409)
    current = await saved(swap)
    assert.equal((await check(competing)).usage_count, 1)
    assert.equal((await check(replacement)).usage_count, 0)
  } else {
    assert.equal(swap.status(), 422, await swap.text())
    assert.equal((await swap.json()).data.code, 'INVALID_MEDIA_FILE')
    assert.ok(discard.ok(), await discard.text())
    assert.deepEqual(await check(sourceUrl), current)
    assert.equal((await check(replacement)).usage_count, 1)
  }
  current = await saved(await save(current))
  assert.deepEqual(current.document, sourceCanvas.document)
  assert.deepEqual(uses(await check(file)), originalUsage)
  assert.ok((await remove(replacement)).ok())
  return current
}
