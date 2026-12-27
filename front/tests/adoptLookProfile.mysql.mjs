import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = "1"
const { studio, origin, api, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: "1" }, prefix: 'jellyfish-s05a4-t15-', port: 25152, apiPort: 25153,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const second = await upload(files[1])
  assert.deepEqual(await send(url), [])
  const first = await upload(files[0])
  const third = await upload(files[2])
  const confirm = url + '/confirm-uploads'
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'FRONT' },
      { upload_id: second, view_angle: 'FRONT' },
      { upload_id: third, view_angle: 'LEFT' },
    ],
  }
  const source = await send(confirm, batch)
  const base = url + '/' + source.id
  const selected = source.images.find(i => i.id === third)
  const endpoint = base + '/profile'
  const data = { request_id: crypto.randomUUID(), name: '新演员', image_id: selected.id, file_id: selected.file_id, view_angle: 'LEFT' }
  const created = await send(endpoint, data)
  assert.equal(created.file_id, selected.file_id)
  assert.equal(created.view_angle, 'LEFT')
  assert.deepEqual(await send(endpoint, data), created)
  const actors = studio + '/entities/actor'
  const actor = async project_id => send(actors, { project_id, name: '江涛', id: crypto.randomUUID() })
  const local = await actor(project.id)
  const append = { ...data, request_id: crypto.randomUUID(), name: undefined, target_actor_id: local.id }
  const photo = await send(endpoint, append)
  assert.equal(photo.actor_id, local.id)
  assert.deepEqual(await send(endpoint, append), photo)
  const other = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  for (const [change, status] of [
    [{ target_actor_id: (await actor(null)).id }, 404],
    [{ target_actor_id: (await actor(other.id)).id }, 404],
    [{ target_actor_id: undefined, name: '  ' }, 422],
    [{}, 409],
    [{ name: '重复目标' }, 422],
    [{ file_id: source.images.find(i => i.id === first).file_id }, 409],
    [{ view_angle: 'RIGHT' }, 409],
    [{ actor_id: created.actor_id }, 409],
  ]) {
    const result = await page.request.post(endpoint, { data: { ...append, request_id: crypto.randomUUID(), ...change } })
    assert.equal(result.status(), status)
  }
  assert.deepEqual(await send(url), [source])
  await assignActor(send, entity, local.id)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async (image = selected) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    const row = page.getByRole('group').filter({ has: page.locator('img[src*="' + image.file_id + '"]') })
    await row.getByRole('button', { name: '用于演员档案' }).click()
    await page.getByText(/可能保留妆造/).waitFor()
  }
  const save = async action => {
    const pending = page.waitForResponse(r => r.url().endsWith('/profile') && r.request().method() === 'POST')
    await button(action).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  await open()
  await page.getByRole('textbox', { name: '新演员名称' }).fill('李明')
  const fresh = await save('确认新建项目演员')
  const gallery = id => actors + '/' + id + '/images'
  assert.equal((await send(actors + '/' + fresh.actor_id)).name, '李明')
  const photos = async id => reviewedPhotos(await send(gallery(id)))
  assert.equal((await photos(fresh.actor_id))[0].file_id, selected.file_id)
  const secondImage = source.images.find(i => i.id === second)
  await open(secondImage)
  await page.getByRole('radio', { name: '补入已有演员档案' }).check()
  await button('本次演员 · 未选角').click()
  await page.getByRole('radio', { name: '李明', exact: true }).check()
  await button('确认选择').click()
  await button('本次演员 · 李明').waitFor()
  const added = await save('确认补入档案')
  assert.equal(added.actor_id, fresh.actor_id)
  const members = await photos(fresh.actor_id)
  assert.equal(members.length, 2)
  assert.equal(members.find(row => row.is_primary).file_id, selected.file_id)
  assert.equal(members.find(row => row.id === added.id).file_id, secondImage.file_id)
  assert.equal((await page.request.post(entity + '/publish-to-library', { data: { name: '旧入口' } })).status(), 409)
  const publish = actors + '/' + fresh.actor_id + '/publish-to-library'
  assert.equal((await page.request.post(publish, { data: { name: '缺确认' } })).status(), 422)
  const library = await send(publish, {
    name: '李明副本', expected_profile_images: members,
  })
  assert.equal(library.source_id, fresh.actor_id)
  const copies = await photos(library.id)
  assert.equal(copies.length, 2)
  assert.ok(copies.every(row => !members.some(original => original.file_id === row.file_id)))
  const list = () => send(actors + '?project_id=' + project.id)
  const before = await list()
  await open()
  await button('仅作再生成参考').click()
  const ref = page.getByRole('img', { name: '参考图 1', exact: true })
  await ref.evaluate(img => img.decode())
  assert.ok((await ref.getAttribute('src')).includes(selected.file_id))
  await button('移除参考图 1').click({ trial: true })
  assert.deepEqual(await list(), before)
  assert.deepEqual(await photos(fresh.actor_id), members)
  assert.deepEqual(await send(url), [source])
  assert.equal((await send(entity)).default_actor_id, local.id)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + selected.file_id + '/download')).body(), files[2].buffer)
  process.stdout.write(JSON.stringify({ role: role.id, source: source.id, files: source.images.map(i => i.file_id),
    newActor: fresh.actor_id, members, library: library.id, copies, cast: local.id }) + '\n')
} finally {
  await cleanup()
}
