import assert from 'node:assert/strict'

// 交付后的选片只落在原画布。拒绝删除后，来源和其他占用也须保持。
export async function verifySelectedOriginal({ page, read, studio }, canvas, file) {
  const url = studio + '/files/' + file
  const detail = await read(url)
  const selections = detail.canvas_locations.filter(row => row.kind === 'selection')
  console.log('交接', file, detail.canvas_locations, detail.history_eligibility)
  assert.deepEqual(selections.map(row => row.canvas_id), [canvas])
  assert.equal(detail.can_request_deletion, false)
  assert.equal((await page.request.delete(url)).status(), 409)
  assert.deepEqual(await read(url), detail)
}
