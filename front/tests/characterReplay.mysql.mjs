import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a35-', port: 15335, apiPort: 18335,
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const { send: retry } = storyboardRequests(await device())
  const fresh = async () => storyboardRequests(await device()).send
  async function race(url, body) {
    const [one, two] = await Promise.all([send(url, body), retry(url, body)])
    assert.deepEqual(one, two)
    return one
  }
  // 首次提交后丢弃整个响应正文，重试客户端只持有原请求。
  async function loseReceipt(url, data, method = 'POST') {
    const response = await page.request.fetch(url, { data, method })
    assert.ok(response.ok(), String(response.status()))
    await response.dispose()
  }
  const uuid = () => crypto.randomUUID()
  const { id: project_id } = await send(studio + '/projects', {
    id: uuid(), name: uuid(), style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const list = async url => (await (await fresh())(url + '?project_id=' + project_id)).items.map(i => i.id).sort()
  const a = await send(actors, { id: uuid(), project_id, name: '江涛' })
  const b = await send(actors, { id: uuid(), project_id, name: '吴凡' })
  const create = { id: uuid(), project_id, name: '林渡', default_actor_id: a.id }
  const role = roles + '/' + create.id
  assert.equal((await race(roles, create)).default_actor_id, a.id)
  await assert.rejects(retry(roles, { ...create, default_actor_id: b.id }), /409/)
  await assert.rejects(retry(roles, { ...create, id: uuid() }), /409/)
  assert.deepEqual(await list(roles), [create.id])
  const target = { ...create, id: uuid(), name: '替身' }
  await loseReceipt(roles, target)
  const other = roles + '/' + target.id
  assert.equal((await retry(other)).default_actor_id, a.id)
  await assignActor(send, other, b.id)
  assert.equal((await retry(roles, target)).default_actor_id, b.id)
  assert.deepEqual(await list(roles), [create.id, target.id].sort())
  console.log('roles', create.id, target.id, a.id, b.id)

  const library = await send(actors, { id: uuid(), project_id: null, name: a.name })
  async function picture(color) {
    await page.setContent('<body style="background:' + color + '">')
    return { name: color + '.png', mimeType: 'image/png',
      buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 100 } }) }
  }
  const portrait = await picture('coral')
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file: portrait } })
  const file_id = (await upload.json()).data.id
  await send(actors + '/' + library.id + '/images', { file_id, view_angle: 'FRONT' })
  const imports = actors + '/image-source'
  const copy = { id: uuid(), project_id, source_id: library.id, name: '江涛副本',
    expected_profile_images: reviewedPhotos(await send(actors + '/' + library.id + '/images')) }
  assert.equal((await race(imports, copy)).id, copy.id)
  const cast = role + '/default-actor'
  const assign = { actor_id: copy.id, expected_actor_id: a.id }
  const results = await Promise.all([page, await device()].map(client => client.request.put(cast, { data: assign })))
  assert.deepEqual(results.map(r => r.status()).sort(), [200, 409])
  assert.equal((await (await fresh())(role)).default_actor_id, copy.id)
  await assert.rejects(retry(imports, { ...copy, name: '不同输入' }), /409/)
  await assert.rejects(retry(imports, { ...copy, id: uuid() }), /409/)
  assert.deepEqual(await list(actors), [a.id, b.id, copy.id].sort())

  const next = { ...copy, id: uuid(), reimport_actor: true, name: '第二副本' }
  await loseReceipt(imports, next)
  const stale = { actor_id: next.id, expected_actor_id: a.id }
  await assert.rejects(send(cast, stale, 'PUT'), /409/)
  await send(cast, { actor_id: b.id, expected_actor_id: copy.id }, 'PUT')
  assert.equal((await retry(imports, next)).id, next.id)
  await assert.rejects(retry(cast, stale, 'PUT'), /409/)
  const current = (await (await fresh())(role)).default_actor_id
  assert.equal(current, b.id)
  const confirmed = { ...stale, expected_actor_id: current }
  await loseReceipt(cast, confirmed, 'PUT')
  assert.equal((await retry(role)).default_actor_id, next.id)
  await send(cast, { actor_id: a.id, expected_actor_id: next.id }, 'PUT')
  await assert.rejects(retry(cast, confirmed, 'PUT'), /409/)
  assert.equal((await (await fresh())(role)).default_actor_id, a.id)
  assert.deepEqual(await list(actors), [a.id, b.id, copy.id, next.id].sort())
  const download = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
  const ids = new Set([file_id])
  for (const input of [copy, next]) {
    const read = await fresh()
    const actor = actors + '/' + input.id
    assert.equal((await read(actor)).source_id, library.id)
    const images = (await read(actor + '/images')).items
    assert.equal(images.length, 1)
    const [image] = images
    assert.equal(image.view_angle, 'FRONT')
    assert.ok(image.is_primary && image.is_view_default)
    ids.add(image.file_id)
    assert.deepEqual(await download(image.file_id), portrait.buffer)
  }
  assert.equal(ids.size, 3)
  console.log('copies', copy.id, next.id, [...ids])

  const looks = role + '/looks'
  const destination = other + '/looks'
  const images = []
  const originals = new Map()
  for (const color of ['gold', 'blue']) {
    const file = await picture(color)
    const response = await page.request.post(looks + '/uploads', { multipart: { file } })
    const upload_id = (await response.json()).data
    images.push({ upload_id, view_angle: 'FRONT' })
    originals.set(upload_id, file.buffer)
  }
  const source = await send(looks + '/confirm-uploads', { request_id: uuid(), name: '工装', images })
  const base = looks + '/' + source.id
  const derive = base + '/derive'
  const selection = source.images.map(({ id, file_id }) => ({ image_id: id, file_id }))
  const body = { target_character_id: target.id, request_id: uuid(), name: '夜班', images: selection }
  const saved = await race(derive, body)
  assert.equal(saved.character_id, target.id)
  assert.deepEqual(saved.images.map(i => i.file_id).sort(), selection.map(i => i.file_id).sort())
  await assert.rejects(retry(derive, { ...body, images: selection.slice(1) }), /409/)
  assert.deepEqual(await (await fresh())(destination), [saved])
  const another = { ...body, request_id: uuid() }
  await loseReceipt(derive, another)
  const second = (await retry(destination)).find(i => i.id !== saved.id)
  const chosen = second.images.find(i => !i.is_primary)
  await send(destination + '/' + second.id + '/images/' + chosen.id + '/selection/primary', undefined, 'PUT')
  const replay = await retry(derive, another)
  assert.equal(replay.id, second.id)
  assert.equal(replay.images.find(i => i.is_primary).id, chosen.id)
  assert.equal(new Set([...saved.images, ...second.images, ...source.images].map(i => i.id)).size, 6)
  const before = await (await fresh())(destination)
  assert.equal(before.length, 2)
  assert.deepEqual(before.find(i => i.id === second.id), replay)

  const pending = { ...body, request_id: uuid(), name: '替换' }
  const removed = selection[1]
  // 两种串行化结果都必须完整，随后另一次提交稳定覆盖失效分支。
  const competing = { ...body, request_id: uuid(), name: '夜班备选' }
  const [, response] = await Promise.all([
    send(base + '/images/' + removed.image_id, undefined, 'DELETE'),
    page.request.post(derive, { data: competing }),
  ])
  assert.ok([200, 409].includes(response.status()), await response.text())
  if (response.ok()) {
    const complete = (await response.json()).data
    assert.deepEqual(complete.images.map(i => i.file_id).sort(), selection.map(i => i.file_id).sort())
    assert.deepEqual(await retry(derive, competing), complete)
    before.push(complete)
  }
  console.log('concurrent derive', response.status())
  await assert.rejects(retry(derive, pending), /409/)
  const byId = (a, b) => a.id.localeCompare(b.id)
  assert.deepEqual((await (await fresh())(destination)).sort(byId), before.sort(byId))
  const fixed = await retry(derive, { ...pending, images: [selection[0]] })
  assert.deepEqual(fixed.images.map(i => i.file_id), [selection[0].file_id])
  const read = await fresh()
  assert.equal((await read(destination)).length, before.length + 1)
  assert.deepEqual((await read(looks))[0].images.map(i => i.id), [selection[0].image_id])
  assert.deepEqual(await retry(derive, body), saved)
  for (const item of selection) {
    assert.deepEqual(await download(item.file_id), originals.get(item.image_id))
  }
  console.log('looks', source.id, saved.id, replay.id, fixed.id)
} finally {
  await cleanup()
}
