import assert from 'node:assert/strict'
import { editLook, selectImage } from './lookConfirmations.mjs'

export async function checkOriginal({
  page, dialog, read, send, target, capture, controls, before, second, third, role, studio, buffers, writes, both, open, save,
}) {
  const roles = studio + '/entities/character'
  const create = (name, project_id) => send(roles, { id: crypto.randomUUID(), name, project_id })
  const looks = id => roles + '/' + id + '/looks'
  const source = looks(role) + '/' + second.look_id
  const original = async () => (await read(looks(role))).find(row => row.id === second.look_id)
  const initial = await original()
  const member = initial.images.find(row => row.id === second.id)
  assert.ok(!member.is_primary && !member.is_view_default)
  const { id: actor } = await create('夜班护士', 'canvas-project')
  const borrowed = looks(actor) + '/borrowed'
  const ref = { image_id: second.id, file_id: second.file_id }
  await send(borrowed, { ...ref, source_character_id: role, look_id: second.look_id, purpose: '袖口' })
  const derived = await send(source + '/derive', {
    name: '夜班', target_character_id: actor, request_id: crypto.randomUUID(),
    images: [ref, { image_id: third.id, file_id: third.file_id }],
  })
  const shared = derived.images.find(row => row.file_id === second.file_id)
  assert.notEqual(shared.id, second.id)
  const project = crypto.randomUUID()
  await send(studio + '/projects', { id: project, name: '独立项目', style: '真人都市' })
  const { id: owner } = await create('护士', project)
  const buffer = buffers.get(second.id)
  const upload = await page.request.post(looks(owner) + '/uploads', {
    multipart: { file: { name: 'copy.png', mimeType: 'image/png', buffer } },
  })
  assert.ok(upload.ok(), await upload.text())
  const copy = await send(looks(owner) + '/confirm-uploads', {
    name: '独立套', request_id: crypto.randomUUID(), images: [{ upload_id: (await upload.json()).data, view_angle: 'RIGHT' }],
  })
  const [independent] = copy.images
  assert.notEqual(independent.file_id, second.file_id)
  assert.notEqual(independent.id, second.id)
  const file = image => studio + '/files/' + image.file_id
  const remove = url => page.request.fetch(url, { method: 'DELETE' })
  async function protectedFile(image, id) {
    const info = await read(file(image))
    assert.deepEqual(Object.keys(info.projects), [id])
    assert.deepEqual(await (await page.request.get(file(image) + '/download')).body(), buffer)
    assert.equal(info.deletion_status, null)
    assert.ok(info.asset_locations.every(row => row.project_id === id))
    assert.equal((await remove(file(image) + '?project_id=' + id)).status(), 409)
    return info
  }
  async function verify(plan, scenes, loan, child) {
    assert.deepEqual(await read(target), plan)
    const info = await protectedFile(second, 'canvas-project')
    const uses = plan.production_objects.flatMap(obj => obj.uses).filter(row => row.look_photo)
    assert.equal(uses.length, scenes.length)
    assert.equal(info.plan_locations.length, scenes.length)
    for (const [scene_id, participant_id, item_id, purpose] of scenes) {
      const photo = { character_id: role, look_id: second.look_id, look_image_id: second.id, file_id: second.file_id, purpose, order: 1 }
      const matches = row => row.scene_id === scene_id && row.participant_id === participant_id && row.item_id === item_id
      assert.deepEqual(uses.find(matches).look_photo, photo)
      const location = info.plan_locations.find(matches)
      assert.deepEqual(location, { ...location, ...photo, plan_id: plan.id })
    }
    const locations = info.asset_locations.map(row => [row.asset_id, row.look_id, row.look_image_id, row.borrowed, row.borrowed_purpose])
    const expected = [[role, second.look_id, second.id, false, null]]
    if (loan) expected.push([actor, second.look_id, second.id, true, '袖口'])
    if (child) expected.push([actor, derived.id, shared.id, false, null])
    assert.deepEqual(locations.sort(), expected.sort())
    assert.equal(info.usage_count, scenes.length + expected.length)
    assert.equal((await read(borrowed)).length, Number(loan))
    const [night] = await read(looks(actor))
    assert.equal(night.images.some(row => row.id === shared.id), child)
    assert.ok(night.images.some(row => row.file_id === third.file_id))
    const duplicate = await protectedFile(independent, project)
    assert.equal(duplicate.usage_count, 1)
    assert.deepEqual(duplicate.asset_locations.map(row => [row.asset_id, row.look_id, row.look_image_id]), [[owner, copy.id, independent.id]])
    assert.equal((await remove(source + '/images/' + second.id)).status(), 409)
    console.log(plan.id, info.id, info.usage_count, duplicate.id, duplicate.usage_count)
  }
  const remaining = [['s2', 'p5', 'i3', '回头侧面']]
  await verify(both, [['s1', 'p1', 'i1', '递水姿势'], ...remaining], true, true)
  await open(1)
  await capture('shared')
  const released = await save(() => dialog.getByRole('button', { name: '解除引用' }).click())
  await verify(released, remaining, true, true)
  assert.equal((await remove(borrowed + '/' + second.id)).status(), 200)
  await verify(released, remaining, false, true)
  assert.deepEqual(await original(), initial)
  assert.equal((await remove(looks(actor) + '/' + derived.id + '/images/' + shared.id)).status(), 200)
  await verify(released, remaining, false, false)
  const copyBefore = await read(looks(owner))
  await selectImage(send, source, third.id, 'view-default')
  await selectImage(send, source, third.id, 'primary')
  const changed = await original()
  assert.ok(changed.images.some(row => row.id === third.id && row.is_primary && row.is_view_default))
  assert.deepEqual(await read(looks(owner)), copyBefore)
  await editLook(send, looks(owner) + '/' + copy.id, { name: '独立改名' })
  assert.equal((await read(looks(owner)))[0].name, '独立改名')
  assert.deepEqual(await original(), changed)
  await send(controls, { subject: ['other', 'admin'] })
  try {
    for (const image of [second, independent]) {
      for (const path of [file(image), file(image) + '/download']) {
        assert.ok([403, 404].includes((await page.request.get(path)).status()))
      }
      // 全局删除对本租户查无此文件的请求幂等返回空结果，切回所属租户后核对保护和原件。
      const absent = await remove(file(image))
      assert.equal(absent.status(), 200)
      assert.equal((await absent.json()).data, null)
    }
  } finally {
    await send(controls, { subject: ['default', 'admin'] })
  }
  await verify(released, remaining, false, false)
  await open(2)
  assert.ok(await dialog.getByRole('radio', { name: /工装.*右侧.*#2/ }).isChecked())
  assert.equal(await dialog.getByLabel('参考用途').inputValue(), '回头侧面')
  await capture('remaining')
  const after = await send(controls)
  for (const key of ['analysis_calls', 'direction_calls', 'media_calls']) assert.deepEqual(after[key], before[key])
  assert.deepEqual(writes, [])
}
