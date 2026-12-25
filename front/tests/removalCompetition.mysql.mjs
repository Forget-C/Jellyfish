import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t34-', port: 28134, apiPort: 29134,
  env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const client = await device({ viewport: { width: 1280, height: 800 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const other = storyboardRequests(client, controls).send
  const project = name => send(studio + '/projects', { id: crypto.randomUUID(), name, style: '真人都市' })
  const { id: project_id } = await project('移除核对')
  const entities = studio + '/entities/'
  const create = async (kind, name, owner = project_id) => {
    const result = await send(entities + kind, { id: crypto.randomUUID(), name, project_id: owner })
    return entities + kind + '/' + result.id
  }
  const actor = await create('actor', '江涛')
  const role = await create('character', '林渡')
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const actorId = (await send(actor)).id
  await client.setContent('<body style="background:green"></body>')
  const buffer = await client.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
  const file = { name: 'green.png', mimeType: 'image/png', buffer }
  const looks = role + '/looks'
  const upload = await client.request.post(looks + '/uploads', { multipart: { file } })
  assert.ok(upload.ok(), await upload.text())
  await other(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  const [look] = await send(looks)
  const open = async () => {
    await page.goto(origin + '/projects/' + project_id + '?tab=actors')
    await page.getByRole('button', { name: '江涛更多操作' }).click()
    await page.getByRole('menuitem', { name: '删除项目对象' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('重新核对删除范围').waitFor()
    return dialog
  }
  const confirm = async (dialog, status) => {
    const result = page.waitForResponse(r => r.url().includes(actorId + '?review=') && r.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '删除项目对象' }).click()
    const response = await result
    console.log('actor removal', response.status())
    assert.equal(response.status(), status, await response.text())
  }
  const stale = await open()
  const attribution = looks + '/' + look.id + '/images/' + look.images[0].id + '/actor'
  await other(attribution, { actor_id: actorId }, 'PUT')
  assert.equal((await send(looks))[0].images[0].actual_actor.id, actorId)
  await confirm(stale, 409)
  const current = await open()
  await current.getByText('林渡 · 工装').waitFor()
  const cast = role + '/default-actor'
  const select = { actor_id: actorId, expected_actor_id: null }
  await other(cast, select, 'PUT')
  await confirm(current, 409)
  assert.equal((await send(role)).default_actor_id, actorId)
  await other(cast, { actor_id: null, expected_actor_id: actorId }, 'PUT')
  const snapshot = await send(looks)
  await confirm(await open(), 200)
  await page.reload()
  assert.equal((await page.request.get(actor)).status(), 404)
  assert.equal((await client.request.put(cast, { data: select })).status(), 422)
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual(await send(looks), snapshot)
  const fileId = look.images[0].file_id
  const original = studio + '/files/' + fileId
  const verify = async () => assert.deepEqual(await (await page.request.get(original + '/download')).body(), buffer)
  await verify()
  const independent = await create('actor', '林涛', (await project('独立项目')).id)
  const unchanged = await send(independent)
  const source = await create('actor', '吴凡')
  const source_id = (await send(source)).id
  const images = source + '/images'
  const initial = await send(original)
  const add = () => send(images, { file_id: fileId, view_angle: 'FRONT' })
  const review = async url => url + '?review=' + (await send(url + '/removal')).review
  const write = photo => client.request.patch(role, { data: { expected_references: [], references: [{
    source_kind: 'actor', source_id, source_image_id: photo.id, file_id: fileId, view_angle: 'FRONT', role: 'identity',
  }] } })
  async function compete(order, save, remove) {
    if (order === 'write') return [await save(), await remove()]
    if (order === 'remove') {
      const removed = await remove()
      return [await save(), removed]
    }
    return Promise.all([save(), remove()])
  }
  const orders = ['write', 'remove', 'concurrent']
  for (const order of orders) {
    const photo = await add()
    const target = await review(images + '/' + photo.id)
    const remove = () => page.request.delete(target)
    const [saved, removed] = await compete(order, () => write(photo), remove)
    console.log(order, photo.id, saved.status(), removed.status())
    const kept = saved.ok()
    if (order !== 'concurrent') assert.equal(kept, order === 'write')
    assert.equal(removed.status(), kept ? 409 : 200, await removed.text())
    if (!kept) assert.equal(saved.status(), 400, await saved.text())
    assert.deepEqual((await send(role)).references.map(r => r.source_image_id), kept ? [photo.id] : [])
    assert.equal((await send(images)).items.some(r => r.id === photo.id), kept)
    assert.equal((await send(original)).usage_count, initial.usage_count + (kept ? 2 : 0))
    await verify()
    if (kept) {
      await other(role, { expected_references: (await send(role)).references, references: [] }, 'PATCH')
      assert.equal((await page.request.delete(await review(images + '/' + photo.id))).status(), 200)
    }
  }
  assert.deepEqual(await send(independent), unchanged)
  assert.deepEqual(await send(looks), snapshot)
  assert.deepEqual(await send(tasks), before)
  console.log(project_id, fileId)
  const shared = await create('actor', '库演员', null)
  await client.setContent('<body style="background:blue"></body>')
  const blue = await client.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
  const uploaded = await client.request.post(studio + '/files/upload', {
    multipart: { file: { name: 'blue.png', mimeType: 'image/png', buffer: blue } },
  })
  assert.ok(uploaded.ok(), await uploaded.text())
  const file_id = (await uploaded.json()).data.id
  const member = await send(shared + '/images', { file_id, view_angle: 'FRONT' })
  const references = [{ role: 'identity', source_kind: 'actor', source_id: (await send(shared)).id,
    source_image_id: member.id, file_id, view_angle: 'FRONT' }]
  const visible = await create('character', '周宁')
  await other(visible, { expected_references: [], references }, 'PATCH')
  const restricted = await project('受限项目')
  const hidden = await create('character', '受限角色', restricted.id)
  const hiddenLooks = hidden + '/looks'
  const pending = await other(hiddenLooks + '/prepare', { name: '受限套别', request_id: crypto.randomUUID() })
  await send(controls, { pause_worker: true })
  const prior = await review(visible)
  const accepted = await other(hiddenLooks + '/' + pending.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT', references,
  })
  const path = studio + '/files/' + file_id
  const usage = await send(path)
  assert.equal(usage.task_locations[0].task_id, accepted.task_id)
  const queued = await send(tasks)
  await send(controls, { subject: ['default', 'member'], denied_projects: [restricted.id] })
  assert.equal((await page.request.get(hiddenLooks)).status(), 403)
  const denied = await page.request.delete(prior)
  assert.equal(denied.status(), 409)
  const impact = await send(visible + '/removal')
  const details = JSON.stringify(impact) + await denied.text()
  assert.match(details, /在途任务/)
  assert.doesNotMatch(details, /受限/)
  assert.ok(!details.includes(accepted.task_id))
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await send(tasks), queued)
  assert.deepEqual(await send(path), usage)
  assert.equal((await send(visible)).references[0].file_id, file_id)
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), blue)
  console.log('protected', accepted.task_id)
  for (const order of orders) {
    const result = await page.request.post(studio + '/files/upload', { multipart: { project_id, file } })
    assert.ok(result.ok(), await result.text())
    const id = (await result.json()).data.id
    const url = studio + '/files/' + id
    const [saved, removed] = await compete(order,
      () => client.request.post(images, { data: { file_id: id, view_angle: 'LEFT' } }),
      () => page.request.delete(url + '?project_id=' + project_id))
    console.log('file', order, id, saved.status(), removed.status())
    if (order !== 'concurrent') assert.equal(saved.ok(), order === 'write', await saved.text())
    assert.equal(removed.status(), saved.ok() ? 409 : 200, await removed.text())
    assert.equal((await send(images)).items.some(row => row.file_id === id), saved.ok())
    const download = await page.request.get(url + '/download')
    if (saved.ok()) {
      assert.deepEqual(await download.body(), buffer)
      assert.equal((await send(url)).usage_count, 1)
    } else {
      assert.equal(saved.status(), 410, await saved.text())
      assert.equal(download.status(), 410)
    }
  }
  assert.deepEqual(await send(tasks), queued)
  assert.deepEqual(await send(independent), unchanged)
} finally {
  await cleanup()
}
