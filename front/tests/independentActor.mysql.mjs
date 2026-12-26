import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t39-', port: 28139, apiPort: 29139, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const id = 'canvas-project'
  const entities = studio + '/entities/'
  const character = await send(entities + 'character/object-browser-character')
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
  const button = name => page.getByRole('button', { name, exact: true })
  const cast = await send(entities + 'actor', { id: crypto.randomUUID(), project_id: id, name: '项目演员' })
  await assignActor(send, role, cast.id)
  const images = async path => (await send(path + '/images')).items
  const source = entities + 'actor/' + cast.id
  const legacy = async () => page.request.post(role + '/publish-to-library', { data: {
    name: '林渡副本', expected_profile_images: reviewedPhotos(await send(role + '/images')),
  } })
  assert.equal((await legacy()).status(), 409)
  const portrait = await picture('正面', 'purple')
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file: portrait, project_id: id } })
  assert.ok(upload.ok(), await upload.text())
  const member = await send(source + '/images', { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const publish = async name => send(source + '/publish-to-library', {
    name, expected_profile_images: reviewedPhotos(await send(source + '/images')),
  })
  const shared = await publish('江涛副本')
  const actor = entities + 'actor/' + shared.id
  assert.equal(shared.source_id, cast.id)
  assert.ok(!shared.source_character_id && shared.details_editable)
  const patch = (path, data) => send(path, data, 'PATCH')
  const remove = path => send(path, undefined, 'DELETE')
  const removeReviewed = async path => remove(path + '?review=' + (await send(path + '/removal')).review)
  const original = await images(role)
  assert.equal(original.length, 1)
  const originals = new Map()
  for (const [view_angle, color] of [['FRONT', 'orange'], ['LEFT', 'blue']]) {
    const file = await picture(color, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    const file_id = (await upload.json()).data.id
    originals.set(file_id, file.buffer)
    const data = { file_id, view_angle }
    assert.equal((await page.request.post(role + '/images', { data })).status(), 409)
    await send(actor + '/images', data)
  }
  const initial = await images(actor)
  const selectBoth = (member, rows) => ({
    is_primary: true, is_view_default: true,
    expected_choice: { file_id: member.file_id, view_angle: member.view_angle,
      primary: rows.find(m => m.is_primary).id,
      view_default: rows.find(m => m.view_angle === member.view_angle && m.is_view_default).id },
  })
  const alternate = initial.find(row => !row.is_view_default)
  await patch(actor + '/images/' + alternate.id, selectBoth(alternate, initial))
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: shared.name, exact: true }).click()
  await page.locator('input[value="江涛副本"]').waitFor()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('独立演员')
  const result = page.waitForResponse(r => r.url().endsWith('/actor/' + shared.id) && r.request().method() === 'PATCH')
  await button('保存设定').click()
  assert.ok((await result).ok())
  assert.equal((await send(actor)).details_editable, true)
  assert.equal((await send(actor)).name, '独立演员')
  await patch(actor, { supplementary_info: '仅库中维护', expected_settings: { supplementary_info: (await send(actor)).supplementary_info } })
  console.log('详情通过')
  const other = await project()
  const imported = await send(entities + 'actor/image-source', {
    id: crypto.randomUUID(), project_id: other.id, source_id: shared.id, name: '异地演员',
    expected_profile_images: reviewedPhotos(await send(actor + '/images')),
  })
  assert.equal(imported.project_id, other.id)
  assert.equal(imported.origin, 'library')
  assert.equal(imported.source_id, shared.id)
  assert.ok(!imported.source_character_id && !imported.supplementary_info && !imported.references?.length)
  assert.deepEqual((await send(entities + 'character?project_id=' + other.id)).items, [])
  const local = entities + 'actor/' + imported.id
  const library = await images(actor)
  assert.ok(library.some(row => row.id === alternate.id && row.is_primary && row.is_view_default))
  const received = await images(local)
  const all = [member, ...original, ...library, ...received]
  assert.equal(new Set(all.map(row => row.file_id)).size, 8)
  // 角色与演员的图片成员使用各自的编号空间。
  assert.equal(new Set(original.map(row => row.id)).size, 1)
  assert.equal(new Set([member, ...library, ...received].map(row => row.id)).size, 7)
  const bytes = async row => {
    const download = await page.request.get(studio + '/files/' + row.file_id + '/download')
    assert.ok(download.ok())
    return download.body()
  }
  const verify = async (rows, source) => {
    assert.equal(rows.length, source.length)
    for (const row of rows) {
      const match = source.find(item => item.view_angle === row.view_angle && item.is_view_default === row.is_view_default)
      assert.equal(row.is_primary, match.is_primary)
      assert.deepEqual(await bytes(row), await bytes(match))
    }
  }
  await verify(received, library)
  assert.deepEqual(await bytes(initial.find(row => row.is_primary)), portrait.buffer)
  assert.notDeepEqual(await bytes(original[0]), portrait.buffer)
  const snapshots = new Map()
  for (const row of all) snapshots.set(row.file_id, await bytes(row))
  for (const row of initial.filter(row => originals.has(row.file_id))) assert.deepEqual(snapshots.get(row.file_id), originals.get(row.file_id))
  const change = async (path, rows, name, angle) => {
    const expected_settings = { name: (await send(path)).name }
    await patch(path, { supplementary_info: '仅项目', expected_settings: { supplementary_info: imported.supplementary_info } })
    assert.equal((await send(path)).supplementary_info, '仅项目')
    assert.equal((await send(actor)).supplementary_info, '仅库中维护')
    const data = { name, expected_settings }
    await patch(path, data)
    assert.equal((await page.request.patch(path, { data })).status(), 409)
    const chosen = rows.find(row => row.view_angle === angle && !row.is_primary)
    await patch(path + '/images/' + chosen.id, selectBoth(chosen, rows))
    const prior = path + '/images/' + rows.find(row => row.is_primary).id
    await removeReviewed(prior)
    const current = await images(path)
    assert.equal(current.length, 2)
    assert.ok(current.some(row => row.id === chosen.id && row.is_primary && row.is_view_default))
    assert.equal((await send(path)).name, name)
    return current
  }
  assert.equal((await page.request.delete(role + '/images/' + original[0].id)).status(), 409)
  const current = await images(role)
  assert.deepEqual(current, original)
  await assert.rejects(publish('不要同步'), /409 .*已有入库副本/)
  assert.equal((await publish('江涛副本')).id, shared.id)
  assert.deepEqual(await images(actor), library)
  assert.equal((await send(actor)).name, '独立演员')
  assert.deepEqual(await images(local), received)
  const remaining = await change(local, received, '独立项目演员', 'LEFT')
  assert.deepEqual(await images(actor), library)
  await removeReviewed(actor + '/images/' + alternate.id)
  assert.equal((await images(actor)).length, 2)
  for (const row of await images(actor)) assert.deepEqual(await bytes(row), snapshots.get(row.file_id))
  assert.equal((await page.request.delete(actor)).status(), 409)
  await removeReviewed(actor)
  assert.equal((await page.request.get(actor)).status(), 404)
  assert.equal((await send(role)).library_copy_id, null)
  assert.equal((await legacy()).status(), 409)
  assert.equal((await send(source)).library_copy_id, null)
  const replacement = await publish('再入库')
  assert.notEqual(replacement.id, shared.id)
  const fresh = await images(entities + 'actor/' + replacement.id)
  assert.equal(fresh.length, 1)
  assert.deepEqual(await bytes(fresh[0]), snapshots.get(member.file_id))
  assert.ok(fresh.every(row => !all.some(old => old.file_id === row.file_id)))
  assert.deepEqual(await images(local), remaining)
  assert.deepEqual(await images(role), current)
  assert.deepEqual(await send(looks), [look])
  assert.equal((await send(role)).default_actor_id, cast.id)
  for (const row of [...current, ...remaining]) assert.deepEqual(await bytes(row), snapshots.get(row.file_id))
  console.log({ role, actor, local, replacement: replacement.id, files: fresh.map(row => row.file_id) })
} finally { await cleanup() }
