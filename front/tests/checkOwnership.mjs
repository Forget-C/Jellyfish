import assert from 'node:assert/strict'
import { reviewedPhotos } from './actorPhotoReview.mjs'

export async function checkOwnership({ send, page, studio, api, inventory, project_id, side, original, legacy, other, lastUse }) {
  const actors = studio + '/entities/actor'
  const files = studio + '/files/'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id, name: '江涛' })
  const source = actors + '/' + actor.id
  const photo = await send(source + '/images', { file_id: side.file_id, view_angle: 'RIGHT' })
  const review = async path => reviewedPhotos(await send(path + '/images'))
  const library = await send(source + '/publish-to-library', {
    name: '库演员', expected_profile_images: await review(source),
  })
  const path = actors + '/' + library.id
  const [copy] = await review(path)
  const imported = await send(actors + '/image-source', {
    id: crypto.randomUUID(), project_id: other, source_id: library.id, name: '乙演员', expected_profile_images: [copy],
  })
  const [third] = await review(actors + '/' + imported.id)
  assert.equal(new Set([side, copy, third].map(item => item.file_id)).size, 3)
  const read = id => JSON.parse(inventory('default', undefined, id))
  const a = read(project_id)
  assert.equal(a.members.find(item => item.member_id === legacy.id).decision, 'blocked')
  const b = read(other)
  assert.deepEqual(a.files[legacy.file_id].ordinary_project_ids, [])
  assert.deepEqual(a.files[legacy.file_id].project_ids, [project_id])
  assert.deepEqual(a.files[side.file_id].ordinary_project_ids, [other, project_id].sort())
  assert.deepEqual(a.files[side.file_id].project_ids, [other, project_id].sort())
  assert.deepEqual(a.files[copy.file_id].project_ids, [])
  assert.deepEqual(b.files[third.file_id].project_ids, [other])
  const login = (user, denied_projects) => send(api + '/test/runtime-controls', { subject: ['default', user], denied_projects })
  const check = async (member, projects, count) => {
    const url = files + member.file_id
    const detail = await send(url)
    assert.deepEqual(detail.projects, projects)
    assert.equal(detail.asset_locations.length, count)
    assert.ok(detail.asset_locations.some(item => item.image_id === member.id))
    const response = await page.request.get(url + '/download')
    assert.equal(response.status(), 200)
    assert.deepEqual(await response.body(), original)
  }
  await login('reader', [other])
  await check(photo, { [project_id]: '甲' }, 3)
  await login('reader', [project_id])
  await check(copy, {}, 1)
  await check(third, { [other]: '乙' }, 1)
  const shared = await send(files + side.file_id)
  assert.deepEqual(shared.projects, { [other]: '乙' })
  assert.deepEqual(await (await page.request.get(files + side.file_id + '/download')).body(), original)
  const remove = async actorPath => {
    await login('admin', [])
    await send(actorPath + '?review=' + (await send(actorPath + '/removal')).review, undefined, 'DELETE')
    assert.equal((await page.request.get(actorPath)).status(), 404)
  }
  if (lastUse?.sharedLooks) {
    await login('admin', [])
    const { checkLastUse } = await import('./checkLastUse.mjs')
    await checkLastUse({ ...lastUse, project_id, send, api, studio, page, inventory, side, original, legacy, source, other })
    await login('reader', [project_id])
    await check(copy, {}, 1)
    await check(third, { [other]: '乙' }, 1)
    assert.deepEqual(await send(files + side.file_id), shared)
    return
  }
  await remove(source)
  await login('reader', [project_id])
  await check(copy, {}, 1)
  await check(third, { [other]: '乙' }, 1)
  if (lastUse) {
    await login('admin', [])
    const { checkLastUse } = await import('./checkLastUse.mjs')
    await checkLastUse({ ...lastUse, project_id, send, api, studio, page, inventory, side, original, legacy })
    await login('reader', [project_id])
    await check(copy, {}, 1)
    await check(third, { [other]: '乙' }, 1)
    assert.deepEqual(await send(files + side.file_id), shared)
    assert.deepEqual((await page.request.get(files + side.file_id + '/download')).status(), 200)
  }
  await remove(path)
  await login('reader', [project_id])
  await check(third, { [other]: '乙' }, 1)
  assert.deepEqual((await send(files + side.file_id)).projects, { [other]: '乙' })
  process.stdout.write(JSON.stringify({ side: side.file_id, library: copy.file_id, imported: third.file_id,
    bytes: original.length, legacy: legacy.file_id }) + '\n')
}
