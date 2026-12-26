import { reviewedPhotos } from './actorPhotoReview.mjs'
// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { request } from 'playwright'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b] = ['-a', '-b'].map(s => run + s)
const actors = studio + '/entities/actor'
const clients = []
async function client(user, tenant = 'default') {
  const context = await request.newContext({ baseURL, extraHTTPHeaders: {
    'X-Synth-Tenant': tenant, 'X-Synth-User': user,
  } })
  clients.push(context)
  return context
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
async function denied(response, statuses = [404]) {
  assert.ok(statuses.includes(response.status()), response.url() + ' ' + await response.text())
}
async function grant(both, readA = 'read') {
  const rights = { reader: { [a]: readA }, operator: { [a]: 'operate', [b]: both ? 'operate' : 'none' } }
  console.log(run, rights)
  await writeFile(grants + '.new', JSON.stringify({ default: rights }))
  await rename(grants + '.new', grants)
}
const image = color => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
const buffer = image('red')
async function upload(who, project_id, pixels = buffer) {
  const file = { name: run + '.png', mimeType: 'image/png', buffer: pixels }
  return (await data(await who.post(files + '/upload', { multipart: project_id ? { file, project_id } : { file } }))).id
}
async function list(who, expected, params = {}) {
  const result = await data(await who.get(files, { params }))
  console.log('list', params, result.items.map(row => row.id))
  assert.equal(result.pagination.total, expected.length)
  assert.deepEqual(result.items.map(row => row.id).sort(), [...expected].sort())
}
async function download(who, id, pixels = buffer) {
  const response = await who.get(files + '/' + id + '/download')
  assert.equal(response.status(), 200)
  assert.deepEqual(await response.body(), pixels)
}
try {
  const admin = await client('admin')
  const reader = await client('reader')
  const operator = await client('operator')
  const other = await client('admin', 'other')
  await grant(false)
  const neighbor = run + '-other'
  for (const [who, id] of [[admin, a], [admin, b], [other, neighbor]]) {
    await data(await who.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
  }
  const personal = await upload(operator)
  const sameUser = await client('operator', 'other')
  const twin = await upload(sameUser)
  console.log({ personal, twin })
  await list(sameUser, [twin])
  await denied(await sameUser.get(files + '/' + personal + '/download'))
  assert.notEqual(personal, twin)
  for (const [who, id, hidden] of [[operator, personal, twin], [other, twin, personal]]) {
    await list(who, [id])
    await download(who, id)
    for (const suffix of ['', '/thumbnail', '/download']) await denied(await who.get(files + '/' + hidden + suffix))
    await denied(await who.patch(files + '/' + hidden, { data: { name: 'forbidden' } }), who === operator ? [403] : [404])
  }
  await list(reader, [])
  await denied(await reader.get(files + '/' + personal))
  await denied(await reader.get(files + '/' + personal + '/download'))

  const ordinary = await upload(admin, a)
  const exclusive = await upload(admin, a)
  const actor = randomUUID()
  await data(await admin.post(actors, { data: { id: actor, name: actor, project_id: a } }))
  const source = actors + '/' + actor
  await data(await operator.post(source + '/images', { data: { file_id: exclusive } }))
  await denied(await operator.post(source + '/publish-to-library', { data: {} }), [403])
  const review = async (who, url) => reviewedPhotos(await data(await who.get(url + '/images')))
  const library = await data(await admin.post(source + '/publish-to-library', {
    data: { expected_profile_images: await review(admin, source) },
  }))
  const picture = async (who, id) => (await data(await who.get(actors + '/' + id + '/images'))).items[0].file_id
  const shared = await picture(reader, library.id)
  console.log({ ordinary, exclusive, actor, shared, library: library.id })
  const detail = async (who, id) => data(await who.get(files + '/' + id))
  for (const who of [reader, operator, admin]) {
    await list(who, [ordinary, exclusive], { project_id: a })
    await list(who, [exclusive], { project_id: a, usage_status: 'in_use' })
    for (const [id, owner] of [[exclusive, actor], [shared, library.id]]) {
      const view = await detail(who, id)
      assert.equal(view.visible_usage_count, 1)
      assert.deepEqual(view.asset_locations.map(location => location.asset_id), [owner])
      await download(who, id)
    }
  }
  const original = files + '/' + exclusive + '/download'
  const issued = await reader.get(original, { maxRedirects: 0 })
  assert.equal(issued.status(), 200)
  assert.equal(issued.headers().location, undefined)
  await grant(false, 'none')
  assert.deepEqual(await issued.body(), buffer)
  await denied(await reader.get(original, { maxRedirects: 0 }))
  await download(reader, shared)
  await grant(false)
  await download(reader, exclusive)
  const expected_profile_images = await review(reader, actors + '/' + library.id)
  const copy = (who, source_id, project_id) => who.post(actors + '/image-source', {
    data: { id: randomUUID(), name: randomUUID(), source_id, project_id, expected_profile_images },
  })
  await denied(await copy(reader, library.id, a), [403])
  await denied(await copy(operator, library.id, b), [403])
  await denied(await copy(other, library.id, neighbor))
  await grant(true)
  await denied(await copy(operator, actor, b), [403, 404, 422])
  const imported = await data(await copy(operator, library.id, b))
  const local = await picture(operator, imported.id)
  assert.equal(new Set([local, shared, exclusive]).size, 3)
  await download(operator, local)
  // 复制演员不能泄露上传时的私有文件名。按项目核对全量，再按原名确认搜不到副本。
  await list(operator, [local], { project_id: b })
  await list(operator, [], { project_id: b, q: run })
  await denied(await reader.get(files + '/' + local))
  await denied(await other.get(files + '/' + local + '/download'))
  console.log({ local, imported: imported.id })

  const use = (who, project_id, file_id, origin = {}) => who.post(studio + '/entities/character', {
    data: { id: randomUUID(), name: randomUUID(), project_id, references: [{ role: 'identity', file_id, ...origin }] },
  })
  const origin = { source_kind: 'actor', source_id: actor, source_image_id: (await detail(operator, exclusive)).asset_locations[0].image_id }
  await denied(await use(reader, a, exclusive, origin), [403])
  await denied(await use(operator, a, exclusive, { ...origin, source_id: imported.id }), [400, 403, 404, 422])
  await denied(await use(operator, a, ordinary, origin), [400, 403, 404, 422])
  for (const hints of [{}, origin]) {
    await denied(await use(operator, b, exclusive, hints), [400, 403, 404, 422])
    await denied(await use(other, neighbor, exclusive, hints), [400, 403, 404, 422])
  }
  const selected = await data(await use(operator, a, exclusive, origin))
  const selectedView = await detail(reader, exclusive)
  assert.equal(selectedView.visible_usage_count, 2)
  assert.ok(selectedView.asset_locations.some(row => row.asset_id === selected.id && row.source_image_id === origin.source_image_id))
  const relation = (id, project) => files + '/' + id + '/projects/' + project + '?request_id=' + randomUUID()
  for (const id of [exclusive, shared]) {
    await denied(await operator.put(relation(id, b)), [403])
  }
  // 库演员档案照需独立复制，直接挂接不能新增用途。
  const attach = file_id => operator.post(actors + '/' + imported.id + '/images', { data: { file_id, view_angle: 'BACK' } })
  await denied(await attach(exclusive), [403])
  const before = await detail(operator, shared)
  await denied(await attach(shared), [403])
  assert.deepEqual(await detail(operator, shared), before)
  await denied(await operator.delete(relation(exclusive, a)), [409])
  await denied(await operator.put(relation(ordinary, neighbor)), [403, 404])
  await denied(await other.put(relation(ordinary, neighbor)))
  await denied(await other.delete(relation(ordinary, neighbor)))
  await denied(await reader.delete(relation(ordinary, a)), [403])
  await grant(false)
  await denied(await operator.put(relation(ordinary, b)), [403])
  await grant(true)
  const join = relation(ordinary, b)
  assert.equal(await data(await operator.put(join)), true)
  const joined = await data(await operator.get(join + '&action=join'))
  console.log(join, joined)
  assert.deepEqual(joined, { changed: true, present: true })
  await denied(await other.get(join + '&action=join'), [403, 404])
  await list(operator, [local, ordinary], { project_id: b })
  const used = await data(await use(operator, b, ordinary))
  for (const who of [operator, admin]) {
    const view = await detail(who, ordinary)
    assert.deepEqual(Object.keys(view.projects).sort(), [a, b])
    assert.equal(view.visible_usage_count, 1)
    assert.equal(view.asset_locations[0].asset_id, used.id)
    await download(who, ordinary)
  }
  const restricted = await detail(reader, ordinary)
  assert.deepEqual(restricted.projects, { [a]: a })
  assert.equal(restricted.usage_count, null)
  assert.ok(!JSON.stringify(restricted).includes(used.id))
  await list(reader, [exclusive], { project_id: a, usage_status: 'in_use' })
  await denied(await operator.delete(relation(ordinary, b)), [409])
  const removal = relation(ordinary, a)
  await data(await operator.delete(removal))
  const removed = await data(await operator.get(removal + '&action=remove'))
  console.log(removal, removed)
  assert.deepEqual(removed, { changed: true, present: false })
  await list(reader, [exclusive], { project_id: a })
  await denied(await reader.get(files + '/' + ordinary + '/download'))
  await list(operator, [ordinary, local], { project_id: b, usage_status: 'in_use' })
  for (const id of [ordinary, local, shared, exclusive, personal]) await download(operator, id)
  await denied(await reader.put(relation(personal, a)), [403, 404])
  await denied(await other.put(relation(personal, neighbor)))
  assert.equal(await data(await operator.put(relation(personal, a))), true)
  await download(reader, personal)
  await data(await operator.delete(relation(personal, a)))
  await denied(await reader.get(files + '/' + personal))
  await download(operator, personal)
  assert.deepEqual((await detail(operator, personal)).projects, {})

  const blue = image('blue')
  const adjacent = await upload(other, neighbor, blue)
  const adjacentActor = randomUUID()
  await data(await other.post(actors, { data: { id: adjacentActor, name: actor, project_id: neighbor } }))
  await data(await other.post(actors + '/' + adjacentActor + '/images', { data: { file_id: adjacent } }))
  const adjacentLibrary = await data(await other.post(actors + '/' + adjacentActor + '/publish-to-library', {
    data: { expected_profile_images: await review(other, actors + '/' + adjacentActor) },
  }))
  const adjacentCopy = await picture(other, adjacentLibrary.id)
  console.log({ adjacent, adjacentCopy })
  await denied(await copy(admin, adjacentLibrary.id, b))
  for (const id of [adjacent, adjacentCopy]) {
    await denied(await admin.get(files + '/' + id))
    await denied(await admin.get(files + '/' + id + '/download'))
    await denied(await admin.patch(files + '/' + id, { data: { name: 'forbidden' } }))
    await denied(await admin.put(relation(id, b)))
    await denied(await admin.delete(relation(id, a)))
    await download(other, id, blue)
  }
  assert.notEqual(adjacent, adjacentCopy)
  await list(admin, [personal, ordinary, shared, exclusive, local])
  await list(other, [twin, adjacent, adjacentCopy])
  await list(admin, [personal, ordinary, exclusive], { q: run })
  await list(other, [twin, adjacent], { q: run })
  await download(other, twin)
  console.log(run, 'source isolation passed')
} finally {
  await Promise.all(clients.map(context => context.dispose()))
}
