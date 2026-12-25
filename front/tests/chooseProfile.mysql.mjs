import { chmod, stat } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, output, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a13-', port: 15113, apiPort: 18113,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const character = await create('character', '林渡')
  const role = entities + 'character/' + character.id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const pick = role + '/profile-images'
  const image = look.images[0]
  const source = { look_id: look.id, image_id: image.id, file_id: image.file_id }
  const request = { source, view_angle: 'LEFT' }
  const first = await send(pick, request)
  assert.equal(first.file_id, image.file_id)
  assert.equal(first.view_angle, 'LEFT')
  assert.ok(first.is_primary && first.is_view_default)
  assert.deepEqual(await send(pick, request), first)
  assert.deepEqual(await send(looks), [look])
  const actor = await create('actor', '江涛', null)
  const photos = entities + 'actor/' + actor.id + '/images'
  const file = await picture('演员', 'orange')
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
  const photo = await send(photos, { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const ref = { role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: photo.id,
    file_id: photo.file_id, view_angle: 'FRONT' }
  const external = { source: ref, view_angle: 'LEFT' }
  const media = join(output, 'media')
  const { mode } = await stat(media)
  await chmod(media, 0o500)
  try {
    await assert.rejects(send(pick, external), /409 .*图片复制失败/)
    assert.deepEqual((await send(role + '/images')).items, [first])
  } finally {
    await chmod(media, mode)
  }
  await send(controls, { subject: ['default', 'member'] })
  const copy = await send(pick, external)
  assert.deepEqual(Object.keys((await send(studio + '/files/' + copy.file_id)).projects), [id])
  await send(controls, { subject: ['default', 'admin'] })
  assert.notEqual(copy.file_id, photo.file_id)
  assert.ok(!copy.is_primary && !copy.is_view_default)
  assert.deepEqual(await send(pick, external), copy)
  const download = async id => (await page.request.get(studio + '/files/' + id + '/download')).body()
  assert.deepEqual(await download(copy.file_id), file.buffer)
  assert.deepEqual(await send(looks), [look])
  const second = await create('character', '林海')
  const target = entities + 'character/' + second.id
  const testLook = await page.request.post(target + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '晚宴', view_angle: 'BACK', file: await picture('晚宴', 'cyan'),
  } })
  const evening = (await testLook.json()).data
  const extra = await page.request.post(target + '/looks/uploads', { multipart: { file: await picture('侧面', 'pink') } })
  const saved = await send(target + '/looks/' + evening.id + '/uploads', {
    images: [{ upload_id: (await extra.json()).data, view_angle: 'LEFT' }],
  })
  const profiles = async () => (await send(target + '/images')).items
  const addProfile = target + '/profile-images'
  await assert.rejects(send(addProfile, request), /404/)
  await assert.rejects(send(pick, { source }), /422/)
  await assert.rejects(send(pick, { source: { ...source, file_id: photo.file_id }, view_angle: 'BACK' }), /404/)
  await assert.rejects(send(pick, { source: { ...ref, role: 'costume' }, view_angle: 'BACK' }), /422/)
  const foreign = await create('actor', '江涛', (await project()).id)
  const otherPhoto = await send(entities + 'actor/' + foreign.id + '/images', { file_id: photo.file_id, view_angle: 'FRONT' })
  await assert.rejects(send(addProfile, {
    source: { ...ref, source_id: foreign.id, source_image_id: otherPhoto.id }, view_angle: 'BACK',
  }), /400 .*其他项目/)
  const button = name => page.getByRole('button', { name, exact: true })
  const confirm = async () => {
    const posted = page.waitForResponse(r => r.url().endsWith('/profile-images') && r.request().method() === 'POST')
    await button('确认补入档案').click()
    assert.equal((await posted).status(), 200)
    await page.getByRole('dialog').filter({ hasText: '档案照视角' }).waitFor({ state: 'hidden' })
  }
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林海').click()
  }
  await open()
  await button('定妆照').click()
  const side = page.getByRole('group', { name: /侧面图片/ })
  await side.locator('.ant-image').click()
  await page.locator('.ant-image-preview-img').waitFor()
  await page.keyboard.press('Escape')
  await side.getByText('补入档案照').click()
  await button('取消补选').click()
  assert.deepEqual(await profiles(), [])
  await side.getByText('补入档案照').click()
  await page.getByRole('radio', { name: '正面' }).check()
  await confirm()
  await button('返回档案照').click()
  await open()
  const [portrait] = await profiles()
  assert.equal(portrait.file_id, saved.images.find(row => row.view_angle === 'LEFT').file_id)
  await page.locator('.actor-feature-trigger img[src*="' + portrait.file_id + '"]').waitFor()
  assert.equal(await page.locator('.actor-thumbnails img').count(), 1)
  assert.equal(portrait.view_angle, 'FRONT')
  assert.ok(portrait.is_primary && portrait.is_view_default)
  assert.deepEqual(await send(target + '/looks'), [saved])
  await button('从参考图补选').click()
  await button('选择参考资源 江涛').click()
  await button('正面 #' + photo.id).click()
  await button('应用参考').click()
  await confirm()
  const members = await profiles()
  assert.equal(members.length, 2)
  const adopted = members.find(row => !row.is_primary)
  assert.ok(!adopted.is_view_default)
  assert.notEqual(adopted.file_id, photo.file_id)
  assert.deepEqual(await download(adopted.file_id), file.buffer)
  const replacement = await page.request.post(studio + '/files/upload', { multipart: {
    file: { ...file, buffer: await download(saved.images.find(row => row.view_angle === 'BACK').file_id) },
  } })
  await send(photos + '/' + photo.id, { file_id: (await replacement.json()).data.id }, 'PATCH')
  await assert.rejects(send(addProfile, external), /400/)
  assert.deepEqual(await profiles(), members)
  assert.deepEqual(await download(adopted.file_id), file.buffer)
  await open()
  await page.locator('.actor-thumbnails img[src*="' + adopted.file_id + '"]').waitFor()
  await page.locator('.actor-feature-trigger img[src*="' + portrait.file_id + '"]').waitFor()
  assert.equal((await send(target)).default_actor_id, null)
  assert.equal((await send(target)).library_copy_id, null)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log(second.id, portrait.id, adopted.id)
} finally {
  await cleanup()
}
