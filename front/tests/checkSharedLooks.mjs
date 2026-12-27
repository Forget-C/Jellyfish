import assert from 'node:assert/strict'

export async function checkSharedLooks({ send, page, studio, controls, project_id, other, role, side, source, release }) {
  const { file_id } = side
  const file = studio + '/files/' + file_id
  const target = await send(studio + '/entities/character', { id: crypto.randomUUID(), project_id, name: '叶青' })
  const looks = role + '/looks'
  const second = studio + '/entities/character/' + target.id + '/looks'
  const [base] = await send(looks)
  const choice = (view_angle, file_id) => ({ file_id, upload_id: crypto.randomUUID(), view_angle })
  const work = await send(looks + '/confirm-uploads', {
    name: '雨衣', request_id: crypto.randomUUID(), images: [choice('LEFT', base.images[0].file_id), choice('RIGHT', file_id)],
  })
  const image_id = work.images.find(row => !row.is_primary).id
  const trial = await send(looks + '/' + work.id + '/derive', {
    name: '仅留出处', target_character_id: target.id, request_id: crypto.randomUUID(),
    images: work.images.map(row => ({ image_id: row.id, file_id: row.file_id })),
  })
  const position = trial.images.find(row => row.file_id === file_id)
  const prior = await send(file)
  await send(second + '/' + trial.id + '/images/' + position.id, undefined, 'DELETE')
  const kept = (await send(second)).find(row => row.id === trial.id)
  assert.equal(kept.derived_from.look_id, work.id)
  assert.equal((await send(file)).usage_count, prior.usage_count - 1)
  const derived = await send(looks + '/' + work.id + '/derive', {
    name: '夜班', target_character_id: target.id, request_id: crypto.randomUUID(), images: [{ image_id, file_id }],
  })
  await send(second + '/borrowed', {
    source_character_id: work.character_id, look_id: work.id, image_id, file_id, purpose: '袖口细节',
  })
  const read = () => Promise.all([looks, second, second + '/borrowed', source + '/images'].map(url => send(url)))
  const before = await read()
  const protect = async count => {
    const detail = await send(file)
    assert.equal(detail.usage_count, count)
    assert.ok(detail.asset_locations.some(item => item.look_id === derived.id && item.look_image_id === derived.images[0].id))
    assert.ok(detail.asset_locations.some(item => item.borrowed && item.look_image_id === image_id))
    assert.ok(detail.asset_locations.some(item => !item.borrowed && item.look_image_id === image_id))
    assert.equal((await page.request.delete(file)).status(), 409)
    const remove = file + '/projects/' + project_id + '?request_id=' + crypto.randomUUID()
    assert.equal((await page.request.delete(remove)).status(), 409)
    await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
    const hidden = await send(file)
    assert.deepEqual(hidden.projects, { [other]: '乙' })
    assert.deepEqual(hidden.asset_locations, [])
    assert.equal(hidden.usage_count, null)
    assert.equal(hidden.can_request_deletion, false)
    assert.doesNotMatch(JSON.stringify(hidden), /江涛|叶青|林渡|袖口|雨衣|夜班/)
    assert.ok([403, 404, 409].includes((await page.request.delete(remove)).status()))
    assert.ok([403, 409].includes((await page.request.delete(file)).status()))
    await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  }
  await protect(6)
  await release()
  assert.deepEqual(await read(), before)
  await protect(5)
}
