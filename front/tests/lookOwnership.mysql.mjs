import { readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, output, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
  prefix: 'jellyfish-s05a36-', port: 15336, apiPort: 18336,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const local = await create('character', '林渡')
  const role = entities + 'character/' + local.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const makeLook = async (owner, name, color) => {
    const file = await picture(name, color)
    const result = await page.request.post(owner + '/looks', { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT', file,
    } })
    assert.ok(result.ok(), await result.text())
    const item = (await result.json()).data
    bytes.set(item.images[0].file_id, file.buffer)
    return item
  }
  const upload = async file => {
    const result = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data.id
  }
  const look = await makeLook(role, '工装', 'gray')
  let original = []
  const patch = references => page.request.patch(looks + '/' + look.id, { data: { references, expected: { references: original } } })
  const files = () => readdir(output + '/media')
  const elsewhere = await project()
  const twin = await create('character', '林渡', elsewhere.id)
  const other = entities + 'character/' + twin.id
  const foreign = await makeLook(other, '保密蓝衫', 'blue')
  const peer = await create('character', '叶青')
  const peerPath = entities + 'character/' + peer.id
  const source = await makeLook(peerPath, '长衫', 'tan')
  const reference = async (source_kind, resource, color) => {
    const file = await picture(resource.name, color)
    const file_id = await upload(file)
    bytes.set(file_id, file.buffer)
    const view_angle = 'FRONT'
    const member = await send(entities + source_kind + '/' + resource.id + '/images', { file_id, view_angle })
    const role = ['actor', 'character'].includes(source_kind) ? 'identity' : source_kind
    return { role, source_kind, source_id: resource.id, source_image_id: member.id, file_id, view_angle }
  }
  const library = await reference('actor', await create('actor', '江涛', null), 'gold')
  const portrait = await reference('character', local, 'green')
  const neighbor = await reference('character', peer, 'orange')
  const privatePhoto = await reference('character', twin, 'pink')
  const privateActor = await reference('actor', await create('actor', '未公开演员', elsewhere.id), 'cyan')
  const coat = await reference('costume', await create('costume', '大衣'), 'brown')
  const prop = await reference('prop', await create('prop', '眼镜'), 'lime')
  const old = await reference('character', local, 'purple')
  const expired = await reference('character', local, 'silver')
  await send(role + '/images/' + old.source_image_id, { file_id: portrait.file_id }, 'PATCH')
  assert.equal((await page.request.delete(role + '/images/' + expired.source_image_id)).status(), 200)
  const audio = await upload({
    name: 'sound.wav', mimeType: 'audio/wav',
    buffer: Buffer.from('524946462600000057415645666d74201000000001000100401f0000401f00000100080064617461020000008080', 'hex'),
  })
  const valid = [library, coat, prop]
  await send(controls, { subject: ['default', 'member'], denied_projects: [elsewhere.id] })
  assert.equal((await patch(valid)).status(), 200)
  original = valid
  assert.deepEqual((await send(looks))[0].references, valid)
  await send(controls, { subject: ['default', 'admin'] })
  const removed = await upload(await picture('待删', 'red'))
  const path = studio + '/files/' + removed
  assert.equal((await page.request.delete(path)).status(), 200)
  const rejectRemoved = async () => {
    assert.equal((await patch([prop, { role: 'identity', file_id: removed }])).status(), 410)
    assert.equal((await send(path)).deleted, true)
  }
  await rejectRemoved()
  assert.ok((await files()).includes(removed + '.png'))
  await send(controls, { cleanup_files: true })
  assert.ok(!(await files()).includes(removed + '.png'))
  await rejectRemoved()

  assert.deepEqual((await send(looks))[0].references, valid)
  const borrowed = item => ({
    source_character_id: item.character_id, look_id: item.id, image_id: item.images[0].id,
    file_id: item.images[0].file_id, purpose: '袖口',
  })
  const borrow = data => page.request.post(looks + '/borrowed', { data })
  assert.equal((await borrow(borrowed(source))).status(), 200)
  const snapshot = async () => {
    const records = []
    for (const owner of [role, other, peerPath]) {
      for (const suffix of ['', '/images', '/looks', '/looks/borrowed']) records.push(await send(owner + suffix))
    }
    for (const suffix of ['', '?project_id=' + id, '?project_id=' + elsewhere.id]) {
      records.push((await send(entities + 'actor' + suffix)).items.map(item => item.id).sort())
    }
    for (const [file, original] of bytes) {
      const result = await page.request.get(studio + '/files/' + file + '/download')
      assert.equal(result.status(), 200)
      assert.deepEqual(await result.body(), original)
    }
    return [records, (await files()).sort()]
  }
  const before = await snapshot()
  const stored = await send(looks + '/borrowed')
  assert.equal(stored.length, 1)
  assert.equal(stored[0].file_id, source.images[0].file_id)
  const reject = async (request, status) => {
    const response = await request
    const body = await response.text()
    assert.equal(response.status(), status, body)
    assert.doesNotMatch(body, /保密蓝衫|未公开演员|林渡/)
  }
  for (const ref of [
    privatePhoto, privateActor, { ...portrait, source_id: peer.id },
    { ...portrait, source_image_id: neighbor.source_image_id },
    { ...portrait, file_id: neighbor.file_id }, { ...portrait, view_angle: 'LEFT' },
    { ...coat, role: 'prop' }, { ...prop, role: 'costume' }, old, expired,
  ]) await reject(patch([prop, ref]), 400)
  await reject(patch([prop, { role: 'identity', file_id: audio }]), 422)
  await reject(patch([prop, { role: 'identity', file_id: privatePhoto.file_id }]), 403)
  await reject(borrow(borrowed(foreign)), 400)
  for (const mismatch of [{ look_id: look.id }, { image_id: foreign.images[0].id }, { file_id: portrait.file_id }]) {
    await reject(borrow({ ...borrowed(source), ...mismatch }), 409)
  }
  await reject(page.request.patch(looks + '/' + foreign.id, { data: { name: '错套', expected: { name: foreign.name } } }), 404)
  for (const image of [foreign.images[0], source.images[0]]) {
    await reject(page.request.put(looks + '/' + look.id + '/images/' + image.id + '/selection/view-default'), 404)
  }
  const expected_profile_images = (await send(other + '/images')).items.map(
    ({ id, file_id, view_angle, is_primary, is_view_default }) => ({ id, file_id, view_angle, is_primary, is_view_default }))
  await reject(page.request.post(role + '/publish-to-library', {
    data: { name: '错配副本', expected_profile_images },
  }), 409)
  await send(controls, { subject: ['default', 'member'], denied_projects: [elsewhere.id] })
  await reject(page.request.get(other + '/looks'), 403)
  await reject(borrow(borrowed(foreign)), 403)
  await reject(patch([privateActor]), 404)
  await reject(page.request.get(studio + '/files/' + privateActor.file_id + '/download'), 404)
  await send(controls, { subject: ['other', 'admin'] })
  await reject(patch(valid), 404)
  await reject(page.request.get(studio + '/files/' + library.file_id + '/download'), 404)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ id, other: elsewhere.id, look: look.id, borrowed: source.images[0].file_id, files: bytes.size })
} finally {
  await cleanup()
}
