import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a32-', port: 15132, apiPort: 18132,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
    ...(kind === 'character' ? { description: name + '短发' } : {}),
  })
  const a = await create('actor', '江涛')
  const first = await create('character', '林渡')
  const second = await create('character', '林海')
  const role = r => entities + 'character/' + r.id
  const cast = (r, actor_id) => assignActor(send, role(r), actor_id)
  for (const r of [first, second]) {
    assert.equal((await send(role(r))).default_actor_id, null)
    await cast(r, a.id)
    const saved = await send(role(r))
    assert.equal(saved.default_actor_id, a.id)
  }
  const actor = entities + 'actor/' + a.id
  const inspect = url => send(url + '/removal')
  assert.deepEqual((await inspect(actor)).roles.sort(), ['林海', '林渡'].sort())
  await cast(first, null)
  assert.deepEqual((await inspect(actor)).roles, [second.name])
  assert.equal((await page.request.delete(actor)).status(), 409)
  assert.equal((await send(role(first))).default_actor_id, null)
  const looks = role(first) + '/looks'
  const add = async (name, color) => {
    await page.setContent('<body style="background:' + color + '"></body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
    const response = await page.request.post(looks, { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT',
      file: { name: 'look.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const work = await add('工装', 'blue')
  const dinner = await add('晚宴', 'red')
  const image = work.images[0]
  await send(role(second) + '/looks/borrowed', {
    source_character_id: first.id, look_id: work.id, image_id: image.id, file_id: image.file_id, purpose: '袖口细节',
  })
  const impact = await inspect(role(first))
  assert.deepEqual(impact.looks.find(l => l.id === work.id).borrowers, [second.name])
  assert.equal(impact.looks.find(l => l.id === dinner.id).name, dinner.name)
  assert.equal((await page.request.delete(role(first))).status(), 409)
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  assert.equal((await page.request.get(role(first) + '/removal')).status(), 403)
  assert.equal((await page.request.delete(role(first) + '?review=' + impact.review)).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await inspect(role(first)), impact)
  const stale = impact
  await cast(first, a.id)
  await cast(second, null)
  assert.deepEqual((await inspect(actor)).roles, [first.name])
  const safe = await create('character', '赵恒')
  const prior = await inspect(role(safe))
  await cast(safe, a.id)
  assert.equal((await page.request.delete(role(safe))).status(), 409)
  assert.equal((await page.request.delete(role(safe) + '?review=' + prior.review)).status(), 409)
  assert.equal((await send(role(safe))).default_actor_id, a.id)
  await cast(safe, null)
  const chapter = await send(studio + '/chapters', {
    id: crypto.randomUUID(), project_id: id, index: 0, title: '归航', raw_text: '林渡回来了。',
  })
  await page.setContent('<body style="background:green"></body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { file: { name: 'actor.png', mimeType: 'image/png', buffer } },
  })
  const fileId = (await upload.json()).data.id
  await send(actor + '/images', { file_id: fileId, view_angle: 'FRONT' })
  const copy = await send(actor + '/publish-to-library', {
    expected_profile_images: reviewedPhotos(await send(actor + '/images')),
    name: '演员副本' })
  const unaffected = () => Promise.all([
    role(second), role(second) + '/looks/borrowed', looks, entities + 'actor/' + copy.id,
    entities + 'actor/' + copy.id + '/images', studio + '/chapters/' + chapter.id,
  ].map(url => send(url)))
  const before = await unaffected()
  await assert.rejects(cast(first, crypto.randomUUID()), /422/)
  assert.equal((await send(role(first))).default_actor_id, a.id)
  page.setDefaultTimeout(20000)
  const open = async (tab, name, action) => {
    await page.goto(origin + '/projects/' + id + '?tab=' + tab)
    await page.getByRole('button', { name: name + '更多操作' }).click()
    await page.getByRole('menuitem', { name: action }).click()
    return page.getByRole('dialog')
  }
  const actorDialog = await open('actors', a.name, '删除项目对象')
  await actorDialog.getByText(first.name, { exact: true }).waitFor()
  assert.ok(await actorDialog.getByRole('button', { name: '删除项目对象' }).isDisabled())
  await page.keyboard.press('Escape')
  assert.equal((await send(actor)).name, a.name)
  const roleDialog = await open('roles', first.name, '删除角色')
  await roleDialog.getByText(/工装.*林海/).last().waitFor()
  await roleDialog.getByText(/晚宴/).last().waitFor()
  assert.ok(await roleDialog.getByRole('button', { name: '删除角色' }).isDisabled())
  await page.keyboard.press('Escape')
  assert.deepEqual((await inspect(role(first))).looks, stale.looks)
  const safeDialog = await open('roles', safe.name, '删除角色')
  await safeDialog.getByRole('button', { name: '重新核对删除范围' }).waitFor()
  await cast(safe, a.id)
  const staleResponse = page.waitForResponse(r => r.url().includes('/' + safe.id + '?review=') && r.request().method() === 'DELETE')
  await safeDialog.getByRole('button', { name: '删除角色' }).click()
  assert.equal((await staleResponse).status(), 409)
  await safeDialog.getByRole('button', { name: '重新核对删除范围' }).click()
  await safeDialog.getByText(/将解除与/).waitFor()
  assert.equal((await send(role(safe))).default_actor_id, a.id)
  const done = page.waitForResponse(r => r.url().includes('/' + safe.id + '?review=') && r.request().method() === 'DELETE')
  await safeDialog.getByRole('button', { name: '删除角色' }).click()
  assert.ok((await done).ok())
  assert.equal((await page.request.get(role(safe))).status(), 404)
  await cast(first, null)
  const clear = await open('actors', a.name, '删除项目对象')
  const removed = page.waitForResponse(r => r.url().includes('/' + a.id + '?review=') && r.request().method() === 'DELETE')
  await clear.getByRole('button', { name: '删除项目对象' }).click()
  assert.ok((await removed).ok())
  assert.equal((await page.request.get(actor)).status(), 404)
  assert.deepEqual(await unaffected(), before)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + fileId + '/download')).body(), buffer)
  await send(role(second) + '/looks/borrowed/' + image.id, undefined, 'DELETE')
  for (const look of [work, dinner]) {
    const member = looks + '/' + look.id + '/images/' + look.images[0].id
    assert.equal((await page.request.delete(member)).status(), 409)
    const confirmed = (await send(looks)).find(item => item.id === look.id)
    assert.deepEqual(confirmed, look)
    await send(member, confirmed, 'DELETE')
  }
  const cleared = await inspect(role(first))
  assert.deepEqual(cleared.looks, [])
  await send(role(first) + '?review=' + cleared.review, undefined, 'DELETE')
  assert.equal((await page.request.get(role(first))).status(), 404)
  assert.ok((await page.request.get(studio + '/files/' + image.file_id + '/download')).ok())
  assert.equal((await send(role(second))).name, second.name)
} finally { await cleanup() }
