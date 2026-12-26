// M-02：独立窗口核对已提交的结果，丢包只发生在后端成功返回之后。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t46-', port: 25462, apiPort: 25463, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const viewport = { width: 1440, height: 900 }
  const page = await device({ viewport })
  const client = await device({ viewport })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(client, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const roles = studio + '/entities/character'
  const create = name => send(roles, { id: crypto.randomUUID(), project_id: project.id, name })
  const role = roles + '/' + (await create('林渡')).id
  const looks = role + '/looks'
  const other = roles + '/' + (await create('林海')).id + '/looks'
  const pending = { name: '工装', request_id: crypto.randomUUID() }
  const saved = await send(looks + '/prepare', pending)
  assert.equal((await send(looks + '/prepare', pending)).id, saved.id)
  const conflict = await client.request.post(other + '/prepare', { data: pending })
  assert.equal(conflict.status(), 409, await conflict.text())

  const file = { name: 'look.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const multipart = { name: '风衣', view_angle: 'FRONT', request_id: crypto.randomUUID(), file }
  const direct = await client.request.post(looks, { multipart })
  assert.equal(direct.status(), 200, await direct.text())
  const wrongRole = await client.request.post(other, { multipart })
  assert.equal(wrongRole.status(), 409, await wrongRole.text())

  await page.goto(origin + '/favicon.ico')
  const lose = async (endpoint, data, method = 'POST') => {
    const url = endpoint.replace(api, origin)
    let receipt
    await page.route(url, async route => {
      const response = await route.fetch()
      receipt = { status: response.status(), body: await response.json() }
      await route.abort('failed')
    }, { times: 1 })
    const failed = await page.evaluate(async ({ url, data, method }) => {
      try {
        await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        return false
      } catch {
        return true
      }
    }, { url, data, method })
    assert.ok(failed)
    assert.ok([200, 201].includes(receipt.status), JSON.stringify(receipt))
    recordEvidence({ dropping: url, status: receipt.status, request: data.request_id ?? data.id,
      result: receipt.body.data?.id ?? data.actor_id })
    return receipt.body.data
  }
  const status = async (url, data, expected) => {
    const response = await client.request.post(url, { data })
    assert.equal(response.status(), expected, await response.text())
    assert.equal((await response.json()).data ?? null, null)
  }
  const images = []
  for (const view_angle of ['FRONT', 'LEFT']) {
    const upload = await client.request.post(looks + '/uploads', { multipart: { file } })
    images.push({ upload_id: (await upload.json()).data, view_angle })
  }
  const batch = { name: '雨衣', request_id: crypto.randomUUID(), images }
  const confirm = looks + '/confirm-uploads'
  const original = await lose(confirm, batch)
  const files = async () => (await send(studio + '/files?project_id=' + project.id)).items.map(row => row.id).sort()
  const before = await files()
  assert.equal(original.images.length, 2)
  for (const image of original.images) {
    assert.ok(before.includes(image.file_id))
    const detail = await send(studio + '/files/' + image.file_id)
    assert.deepEqual(detail.asset_locations.map(row => row.asset_id), [original.character_id])
  }
  assert.deepEqual(await send(confirm, batch), original)
  await status(confirm, { ...batch, images: [...images].reverse() }, 409)
  await status(confirm, { ...batch, name: '校服' }, 409)
  await status(other + '/confirm-uploads', batch, 409)
  assert.deepEqual(await files(), before)
  assert.deepEqual((await send(looks)).find(row => row.id === original.id), original)
  await send(looks + '/' + original.id + '/remove', original)
  await status(confirm, batch, 409)
  assert.deepEqual((await send(looks)).map(row => row.id), [(await direct.json()).data.id])

  const reserved = { request_id: crypto.randomUUID(), name: '晚装' }
  await send(other + '/prepare', reserved)
  const source = (await direct.json()).data
  const member = source.images[0]
  const derive = looks + '/' + source.id + '/derive'
  const derivation = { ...reserved, images: [{ image_id: member.id, file_id: member.file_id }] }
  await status(derive, derivation, 409)
  await send(looks + '/' + source.id + '/remove', source)
  assert.equal((await client.request.post(looks, { multipart })).status(), 409)
  assert.deepEqual(await send(looks), [])

  const actors = studio + '/entities/actor'
  const library = await send(actors, { id: crypto.randomUUID(), name: '江河' })
  const upload = await client.request.post(studio + '/files/upload', { multipart: { file } })
  const file_id = (await upload.json()).data.id
  const photo = await send(actors + '/' + library.id + '/images', { file_id, view_angle: 'FRONT' })
  const input = {
    id: crypto.randomUUID(), name: '项目江河', source_id: library.id, project_id: project.id,
    expected_actor_fields: {}, expected_profile_images: [{
      id: photo.id, file_id, view_angle: 'FRONT', is_primary: true, is_view_default: true,
    }],
  }
  const endpoint = actors + '/image-source'
  const copy = await lose(endpoint, input)
  assert.equal(copy.id, input.id)
  assert.equal(copy.source_id, library.id)
  const album = actors + '/' + copy.id + '/images'
  const snapshot = async () => ({
    actors: (await send(actors + '?project_id=' + project.id)).items.map(row => row.id),
    images: (await send(album)).items.filter(row => row.file_id),
    files: await files(),
    tasks: (await send(api + '/api/v1/film/tasks?project_id=' + project.id)).items.map(row => row.task_id),
  })
  const created = await snapshot()
  assert.deepEqual(created.actors, [copy.id])
  assert.deepEqual(created.tasks, [])
  assert.equal(created.images.length, 1)
  const copied = created.images[0].file_id
  assert.notEqual(copied, file_id)
  assert.deepEqual((await send(studio + '/files/' + copied)).asset_locations.map(row => row.asset_id), [copy.id])
  assert.equal((await send(role)).default_actor_id, null)
  assert.equal((await send(endpoint, input)).id, copy.id)
  await status(endpoint, { ...input, name: '另一人' }, 409)
  const cast = role + '/default-actor'
  const assignment = { expected_actor_id: null, actor_id: copy.id, request_id: crypto.randomUUID() }
  await lose(cast, assignment, 'PUT')
  assert.equal((await send(role)).default_actor_id, copy.id)
  await send(cast, { expected_actor_id: copy.id, actor_id: null }, 'PUT')
  await send(cast, assignment, 'PUT')
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual(await snapshot(), created)
  recordEvidence({ afterReplay: created })
  await send(controls, { subject: ['default', 'admin'], denied_projects: [project.id] })
  await status(endpoint, input, 403)
  await status(looks + '/prepare', pending, 403)
  await send(controls, { subject: ['default', 'admin'] })
  const actor = actors + '/' + copy.id
  await send(actor + '?review=' + (await send(actor + '/removal')).review, undefined, 'DELETE')
  await status(endpoint, input, 404)
  assert.deepEqual((await send(actors + '?project_id=' + project.id)).items, [])
} finally {
  await cleanup()
}
