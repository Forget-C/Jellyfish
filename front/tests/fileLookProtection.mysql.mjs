// C-01 使用 file_media_access.py 的隔离装配和一次性空库。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'
import { storyboardRequests } from './browser-runtime.mjs'
import { createImageProvider } from './fileGeneration.helpers.mjs'
import { editLook } from './lookConfirmations.mjs'

const { S12A_FRONT: web, S12A_API: baseURL, SYNTH_GRANTS: grants } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/t\d{2}\.\w+\/grants\.json$/)
const studio = baseURL + '/api/v1/studio'
const files = studio + '/files/'
const roles = studio + '/entities/character'
const actors = studio + '/entities/actor'
const admin = await request.newContext({ baseURL })
const browser = await chromium.launch()
let provider
try {
  provider = await createImageProvider(admin)
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(10000)
  const { send } = storyboardRequests(page)
  const project_id = randomUUID()
  await send(studio + '/projects', { id: project_id, name: '夜班', style: '真人都市' })
  const create = (url, name) => send(url, { id: randomUUID(), project_id, name })
  const source = await create(roles, '林渡')
  const target = await create(roles, '叶青')
  const actor = await create(actors, '江涛')
  const photos = actors + '/' + actor.id + '/images'
  const original = roles + '/' + source.id + '/looks'
  const other = roles + '/' + target.id + '/looks'
  await page.setContent('<body style="background:teal">夜班</body>')
  const file = { name: 'work.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(files + 'upload', { multipart: { file, project_id } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const path = files + file_id
  const photo = await send(photos, { file_id, view_angle: 'LEFT' })
  const choice = (id, view_angle) => ({ file_id: id, upload_id: randomUUID(), view_angle })
  const work = await send(original + '/confirm-uploads', {
    name: '工装', request_id: randomUUID(), images: [choice(file_id, 'FRONT'), choice(file_id, 'LEFT')],
  })
  const primary = work.images.find(row => row.is_primary)
  const side = work.images.find(row => !row.is_primary)
  assert.equal(side.view_angle, 'LEFT')
  const base = original + '/' + work.id
  const derived = await send(base + '/derive', {
    name: '夜班', target_character_id: target.id, request_id: randomUUID(), images: [{ image_id: side.id, file_id }],
  })
  const copy = other + '/' + derived.id
  await send(other + '/borrowed', {
    source_character_id: source.id, look_id: work.id, image_id: side.id, file_id, purpose: '袖口细节',
  })
  await editLook(send, copy, { references: [{
    file_id, role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: photo.id, view_angle: 'LEFT',
  }] })
  const check = async expected => {
    const detail = await send(path)
    assert.equal(detail.usage_count, expected.length)
    assert.deepEqual(detail.asset_locations.map(row => [
      row.asset_id, row.look_id, row.look_image_id ?? row.source_image_id ?? row.image_id,
      row.view_angle, row.reference_role ?? row.borrowed_purpose,
    ]).sort(), [...expected].sort())
    if (expected.length) {
      assert.equal(detail.usage_status, 'in_use')
      assert.equal((await admin.delete(path, { params: { project_id } })).status(), 409)
    }
    assert.deepEqual(await (await admin.get(path + '/download')).body(), file.buffer)
    console.log('C-01', file_id, detail.usage_status, detail.usage_count)
  }
  const portrait = [actor.id, null, photo.id, 'LEFT', null]
  const front = [source.id, work.id, primary.id, 'FRONT', null]
  const member = [source.id, work.id, side.id, 'LEFT', null]
  const shared = [target.id, derived.id, derived.images[0].id, 'LEFT', null]
  const borrowed = [target.id, work.id, side.id, 'LEFT', '袖口细节']
  const reference = [target.id, derived.id, photo.id, 'LEFT', 'identity']
  await check([portrait, front, member, shared, borrowed, reference])
  await page.goto(web + '/files')
  await page.getByRole('button', { name: /预览work/ }).click()
  const locate = async (name, look, expected) => {
    const [editor] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name }).click()])
    await editor.getByText('文件定位', { exact: true }).waitFor({ timeout: 10000 })
    assert.deepEqual(Object.fromEntries(new URL(editor.url()).searchParams), { file: file_id, look, ...expected })
    await editor.close()
  }
  await locate(/林渡.*工装.*侧面/, work.id, { member: side.id })
  await locate(/叶青.*借用定妆照.*侧面.*袖口细节/, work.id, { member: side.id, borrowed: '1' })
  await locate(/叶青.*夜班.*侧面.*长期参考/, derived.id, { reference: 'identity', sourceImage: String(photo.id) })
  await locate(new RegExp('叶青.*夜班.*侧面.*' + shared[2]), derived.id, { member: shared[2] })

  assert.equal((await admin.post(base + '/remove', { data: work })).status(), 409)
  await send(other + '/borrowed/' + side.id, undefined, 'DELETE')
  await check([portrait, front, member, shared, reference])

  // 以原件的入库及引入副本替换长期参考，再核对两套仍然共用的成员。
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + actor.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(photo)],
  })
  const picture = async id => (await send(actors + '/' + id + '/images')).items[0]
  const published = await picture(library.id)
  const imported = await send(actors + '/image-source', {
    id: randomUUID(), project_id, name: '江流', source_id: library.id,
    expected_actor_fields: {}, expected_profile_images: [review(published)],
  })
  const independent = await picture(imported.id)
  assert.equal(new Set([file_id, published.file_id, independent.file_id]).size, 3)
  await editLook(send, copy, { references: [{
    file_id: independent.file_id, role: 'identity', source_kind: 'actor',
    source_id: imported.id, source_image_id: independent.id, view_angle: 'LEFT',
  }] })
  await check([portrait, front, member, shared])
  const separate = files + independent.file_id
  assert.deepEqual((await send(separate)).asset_locations.filter(row => row.reference_role).map(row => [
    row.look_id, row.source_image_id, row.reference_role,
  ]), [[derived.id, independent.id, 'identity']])
  const removePhoto = async (url, id) => {
    const memberUrl = url + '/' + id
    const { review } = await send(memberUrl + '/removal')
    await send(memberUrl + '?review=' + review, undefined, 'DELETE')
  }
  await removePhoto(photos, photo.id)
  await check([front, member, shared])
  await send(base + '/remove', work)
  assert.deepEqual(await send(original), [])
  await check([shared])

  // 衍生套换成独立副本后，来源记录仍在，旧图没有任何实际使用。
  const replacement = choice(independent.file_id, 'LEFT')
  await send(copy + '/uploads', { images: [replacement] })
  await check([shared])
  await send(copy + '/images/' + derived.images[0].id, undefined, 'DELETE')
  await check([])
  const [kept] = await send(other)
  assert.equal(kept.derived_from.look_id, work.id)
  assert.deepEqual(kept.images.map(row => row.file_id), [independent.file_id])
  await editLook(send, copy, { references: [] })
  await removePhoto(actors + '/' + imported.id + '/images', independent.id)
  const protectedCopy = await send(separate)
  assert.equal(protectedCopy.usage_count, 1)
  assert.deepEqual(protectedCopy.asset_locations.map(row => [row.look_id, row.look_image_id, row.view_angle]),
    [[derived.id, replacement.upload_id, 'LEFT']])
  assert.equal((await admin.delete(separate, { params: { project_id } })).status(), 409)
  assert.deepEqual(await (await admin.get(separate + '/download')).body(), file.buffer)
  await check([])
  assert.deepEqual(provider.calls, [])
  console.log({ original: work.id, derived: derived.id, independent: independent.file_id, modelCalls: provider.calls.length })
} finally {
  provider?.close()
  await browser.close()
  await admin.dispose()
}
