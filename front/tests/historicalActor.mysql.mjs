import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
async function start(phase) {
  const runtime = await (phase === 'before' ? old.storyRuntime : storyRuntime)({
    prefix: 's05a5-t03-', port: 25408, apiPort: 25409,
    env: { PORTRAIT_CUTOVER: phase, CHAPTER_IDENTITY_TEST: '1' },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  return { ...runtime, page, ...storyboardRequests(page, runtime.api + '/test/runtime-controls') }
}
const project_id = crypto.randomUUID()
const id = crypto.randomUUID()
const first = await start('before')
const role = first.studio + '/entities/character/' + id
const actors = first.studio + '/entities/actor'
const files = first.studio + '/files/'
const character = { id, project_id, name: '林渡', description: '旧角色' }
let actor, member, original, side, gallery, publication
try {
  const { send, page, studio } = first
  await send(studio + '/projects', { id: project_id, name: '甲', style: '真人都市' })
  await send(studio + '/entities/character', character)
  await page.setContent('<body style="background:orange">')
  original = await page.screenshot()
  const upload = await page.request.post(files + 'upload', { multipart: {
    project_id, file: { name: 'role.png', mimeType: 'image/png', buffer: original },
  } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const image = await send(role + '/images', { file_id, view_angle: 'FRONT' })
  publication = { name: '历史演员', expected_profile_images: [{
    id: image.id, file_id, view_angle: 'FRONT', is_primary: true, is_view_default: true,
  }] }
  const copy = await send(role + '/publish-to-library', publication)
  assert.equal((await send(role)).library_copy_id, copy.id)
  // 旧版公开上传第二张照片，保留不同角度成员与首图，升级后重放旧选图。
  await page.setContent('<body style="background:blue">')
  const secondUpload = await page.request.post(files + 'upload', { multipart: {
    project_id, file: { name: 'side.png', mimeType: 'image/png', buffer: await page.screenshot() },
  } })
  assert.ok(secondUpload.ok(), await secondUpload.text())
  side = await send(role + '/images', { file_id: (await secondUpload.json()).data.id, view_angle: 'LEFT' })
  gallery = (await send(role + '/images')).items
  assert.equal(gallery.length, 2)
  assert.equal(gallery.find(row => row.is_primary).id, image.id)
  actor = actors + '/' + copy.id
  member = (await send(actor + '/images')).items[0]
  assert.notEqual(member.file_id, file_id)
  await send(actor, { details_editable: true, age_appearance: '30岁', expected_settings: { age_appearance: null } }, 'PATCH')
} finally { await first.cleanup() }

migratePortraitFixture()
const next = await start('resume')
try {
  const { page, send, api, origin, studio } = next
  const controls = api + '/test/runtime-controls'
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  const check = async (source, age) => {
    const detail = await send(actor)
    const list = await send(actors + '?source=role_conversion')
    for (const row of [detail, list.items[0]]) {
      assert.equal(row.source_character_id, source)
      assert.equal(row.source_id, source)
      assert.equal(row.age_appearance, age)
      assert.equal(actors + '/' + row.id, actor)
    }
    const [photo] = (await send(actor + '/images')).items
    assert.equal(photo.id, member.id)
    assert.equal(photo.file_id, member.file_id)
    const download = await page.request.get(files + photo.file_id + '/download')
    assert.equal(download.status(), 200)
    const bytes = await download.body()
    assert.equal(digest(bytes), digest(original))
    assert.deepEqual(bytes, original)
    await page.goto(origin + '/assets?tab=actor')
    await page.getByRole('link', { name: '历史演员', exact: true }).click()
    await page.locator('input[value="历史演员"]').waitFor()
    const link = page.getByRole('link', { name: /原角色/ })
    if (source) {
      await link.waitFor()
      assert.equal(await link.getAttribute('href'), '/projects/' + project_id + '/roles/' + source + '/edit')
      assert.ok((await link.innerText()).includes((await send(role)).name))
    } else assert.equal(await link.count(), 0)
  }
  await check(id, '30岁')
  const album = role + '/images'
  const lookup = () => Promise.all([send(role), send(album), send(role + '/looks'), send(actor), send(actor + '/images'),
    send(studio + '/files?project_id=' + project_id), send(api + '/api/v1/film/tasks?project_id=' + project_id)])
  const before = await lookup()
  assert.deepEqual(before[1].items.map(row => row.id), gallery.map(row => row.id))
  const primary = gallery.find(row => row.is_primary)
  assert.equal(before[1].items.find(row => row.is_primary).id, primary.id)
  const libraryBefore = await send(actors)
  const replay = await page.request.post(role + '/publish-to-library', { data: publication })
  assert.equal(replay.status(), 409, await replay.text())
  const update = await page.request.post(actors + '/' + id + '/update-library-copy', { data: {
    request_id: crypto.randomUUID(), target_id: before[3].id, expected_source: { age_appearance: null },
    expected_target: { age_appearance: '30岁' }, values: { age_appearance: '50岁' },
  } })
  assert.equal(update.status(), 409, await update.text())
  assert.match(await update.text(), /直接关联/)
  assert.deepEqual(await send(actors), libraryBefore)
  assert.deepEqual(await lookup(), before)
  const item = album.replace('/character/', '/CHARACTER/') + '/' + side.id
  for (const [url, method, data] of [
    [album, 'POST', { file_id: primary.file_id, view_angle: 'BACK' }],
    [album, 'POST', { view_angle: 'TOP' }],
    [item, 'PATCH', { file_id: primary.file_id }],
    [item, 'PATCH', { is_primary: true }],
    [item, 'PATCH', { view_angle: 'FRONT' }],
    [item, 'PATCH', { is_view_default: true }],
    [item, 'DELETE'],
  ]) {
    const response = await page.request.fetch(url, { method, data })
    assert.equal(response.status(), 409, await response.text())
    assert.match(await response.text(), /停写.*演员.*参考.*定妆照/)
  }
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await page.getByRole('button', { name: '林渡', exact: true }).click()
  await page.getByRole('button', { name: '默认演员 · 未选角' }).waitFor()
  assert.deepEqual(await lookup(), before)
  const second = await send(studio + '/projects', { id: crypto.randomUUID(), name: '乙', style: '真人都市' })
  const projectCopy = await send(actors + '/image-source', {
    id: crypto.randomUUID(), project_id: second.id, name: '项目副本', source_id: (await send(actor)).id,
    expected_actor_fields: {}, expected_profile_images: [{
      id: member.id, file_id: member.file_id, view_angle: member.view_angle,
      is_primary: member.is_primary, is_view_default: member.is_view_default,
    }],
  })
  const copyPath = actors + '/' + projectCopy.id
  const copyBefore = await send(copyPath)
  const photoBefore = (await send(copyPath + '/images')).items[0]
  assert.notEqual(photoBefore.file_id, member.file_id)
  await send(role, { name: '改名', expected_settings: { name: '林渡' } }, 'PATCH')
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await page.getByRole('button', { name: '改名', exact: true }).click()
  assert.equal((await page.request.post(role + '/publish-to-library', { data: {} })).status(), 409)
  await check(id, '30岁')
  await send(controls, { subject: ['default', 'library-manager'], denied_projects: [project_id] })
  assert.ok([403, 404].includes((await page.request.get(role)).status()))
  await check(null, '30岁')
  await send(actor, { age_appearance: '31岁', expected_settings: { age_appearance: '30岁' } }, 'PATCH')
  await check(null, '31岁')
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(role)).default_actor_id, null)
  const chosen = await send(actors, {
    id: crypto.randomUUID(), project_id, name: '现任演员', age_appearance: '青年',
  })
  await assignActor(send, role, chosen.id)
  const chosenPath = actors + '/' + chosen.id
  const cast = await lookup()
  assert.equal(cast[0].default_actor_id, chosen.id)
  assert.equal((await send(chosenPath)).library_copy_id, null)
  const inherited = await page.request.post(chosenPath + '/update-library-copy', { data: {
    request_id: crypto.randomUUID(), target_id: cast[3].id, expected_source: { age_appearance: '青年' },
    expected_target: { age_appearance: '31岁' }, values: { age_appearance: '青年' },
  } })
  assert.equal(inherited.status(), 409, await inherited.text())
  assert.match(await inherited.text(), /直接关联/)
  assert.deepEqual(await lookup(), cast)
  await assignActor(send, role, null)
  const { review } = await send(role + '/removal')
  await send(role + '?review=' + review, undefined, 'DELETE')
  await check(null, '31岁')
  await send(actor, { age_appearance: '32岁', expected_settings: { age_appearance: '31岁' } }, 'PATCH')
  assert.equal((await page.request.get(role)).status(), 404)
  const replacement = await send(studio + '/entities/character', { ...character, id: crypto.randomUUID() })
  assert.equal(replacement.default_actor_id, null)
  assert.equal(replacement.library_copy_id, null)
  const newRole = studio + '/entities/character/' + replacement.id
  const restore = await page.request.patch(newRole, { data: { library_copy_id: (await send(actor)).id } })
  assert.equal(restore.status(), 422, await restore.text())
  assert.equal((await send(newRole)).library_copy_id, null)
  await check(null, '32岁')
  assert.deepEqual(await send(copyPath), copyBefore)
  assert.deepEqual((await send(copyPath + '/images')).items[0], photoBefore)
  const copyDownload = await page.request.get(files + photoBefore.file_id + '/download')
  assert.deepEqual(await copyDownload.body(), original)
  assert.deepEqual((await send(api + '/api/v1/film/tasks?project_id=' + project_id)).items, [])
} finally { await next.cleanup() }
