import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t13-', port: 38413, apiPort: 39413, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id, name }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name, exact: true }).click()
    await page.locator('input[value="' + name + '"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const originals = new Map()
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '绝密任务' + color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const path = actor => actors + '/' + actor.id
  const publish = async (actor, name) => {
    await reopen(actor)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '进入资产库' }).click({ timeout: 4000 })
    await page.getByRole('textbox', { name: '副本名称' }).fill(name)
    const url = path(actor) + '/publish-to-library'
    const pending = page.waitForResponse(r => r.url().endsWith('/publish-to-library') && r.request().method() === 'POST')
    await button('确认入库').click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    const copy = (await response.json()).data
    assert.equal((await send(url, response.request().postDataJSON())).id, copy.id)
    assert.equal((await send(path(actor))).library_copy_id, copy.id)
    return copy
  }
  const source = await publish(local, local.name)
  const [photo] = await rows(source)
  const { id, file_id, view_angle, is_primary, is_view_default } = photo
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '项目乙', style: '真人都市' })
  const imported = await send(actors + '/image-source', {
    id: crypto.randomUUID(), project_id: other.id, name: '青年江涛', source_id: source.id,
    expected_actor_fields: {}, expected_profile_images: [{ id, file_id, view_angle, is_primary, is_view_default }],
  })
  const [second] = await rows(imported)
  const controls = api + '/test/runtime-controls'
  const url = path(source)
  const remove = async () => page.request.delete(url + '?review=' + (await send(url + '/removal')).review)
  const characters = studio + '/entities/character'
  const role = await send(characters, {
    id: crypto.randomUUID(), project_id: other.id, name: '林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: source.id,
      source_image_id: id, file_id, view_angle }],
  })
  const file = row => studio + '/files/' + row.file_id
  const member = images(source) + '/' + id
  const openRemoval = async () => {
    await page.goto(origin + '/assets?tab=actor')
    await button(source.name + '更多操作').click()
    await page.getByRole('menuitem', { name: '删除' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('重新核对删除范围').waitFor()
    assert.ok(await dialog.getByRole('button', { name: /^删\s*除$/ }).isDisabled())
    return dialog.innerText()
  }
  assert.match(await openRemoval(), /长期参考.*项目乙.*林渡/)
  assert.equal((await send(file(photo))).usage_count, 2)
  assert.equal((await remove()).status(), 409)
  const review = (await send(url + '/removal')).review
  await send(controls, { subject: ['default', 'admin'], unavailable_projects: [other.id] })
  const blocked = await page.request.delete(url + '?review=' + review)
  assert.ok([409, 503].includes(blocked.status()), await blocked.text())
  assert.doesNotMatch(await blocked.text(), /项目乙|林渡|个对象/)
  console.log('unavailable project permission', blocked.status())
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await rows(source), [photo])
  assert.deepEqual((await send(characters + '/' + role.id)).references, role.references)
  await send(controls, { subject: ['default', 'admin'], denied_projects: [other.id] })
  const hidden = await openRemoval()
  assert.match(hidden, /素材仍被业务使用/)
  assert.doesNotMatch(hidden, /项目乙|林渡|个对象/)
  const detail = await send(file(photo))
  assert.equal(detail.visible_usage_count, 1)
  assert.equal(detail.usage_count, null)
  for (const value of [other.id, other.name, role.name, role.id]) {
    assert.ok(!JSON.stringify(detail).includes(value))
  }
  for (const target of [url, member]) {
    const scope = await send(target + '/removal')
    assert.deepEqual(scope.blockers, ['素材仍被业务使用'])
    const denied = await page.request.delete(target + '?review=' + scope.review)
    assert.equal(denied.status(), 409)
    assert.doesNotMatch(await denied.text(), /项目乙|林渡|个对象/)
  }
  assert.equal((await page.request.delete(file(photo))).status(), 409)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await rows(source), [photo])
  assert.deepEqual(await rows(imported), [second])
  const released = await page.request.patch(characters + '/' + role.id, { data: { references: [], expected_references: role.references } })
  assert.ok(released.ok(), await released.text())
  await send(controls, { subject: ['default', 'member'] })
  assert.equal((await page.request.delete(url)).status(), 403)
  await send(controls, { subject: ['default', 'admin'], unavailable_media_key: 'files/' + file_id + '.png' })
  assert.equal((await send(file(photo))).usage_count, 1)
  assert.ok(!(await page.request.get(file(photo) + '/download')).ok())
  assert.equal((await send(path(imported))).source_id, source.id)
  assert.equal((await send(path(local))).library_copy_id, source.id)
  await send(controls, { unavailable_media_key: null })
  const removed = await remove()
  assert.ok(removed.ok(), await removed.text())
  assert.equal((await page.request.get(url)).status(), 404)
  assert.equal((await send(path(imported))).source_id, null)
  assert.equal((await send(path(local))).library_copy_id, null)
  assert.equal((await send(file(photo))).visible_usage_count, 0)
  const replacement = await create(null)
  const same = await add('red', '正面', replacement)
  assert.notEqual(replacement.id, source.id)
  const retained = () => Promise.all([local, imported, replacement].map(actor => send(path(actor))))
  const unchanged = await retained()
  for (const copy of [local, imported]) {
    for (const [from, to] of [[copy, replacement], [replacement, copy]]) {
      const rejected = await page.request.post(path(from) + '/update-library-copy', { data: {
        request_id: crypto.randomUUID(), target_id: to.id, expected_source: { age_appearance: null },
        expected_target: { age_appearance: null }, values: { age_appearance: '青年' },
      } })
      assert.equal(rejected.status(), 409, await rejected.text())
      assert.match(await rejected.text(), /直接关联/)
    }
  }
  assert.deepEqual(await retained(), unchanged)
  const files = new Set()
  const check = async row => {
    assert.ok(row.is_primary && row.is_view_default && row.view_angle === 'FRONT')
    assert.ok(!files.has(row.file_id))
    files.add(row.file_id)
    assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), originals.get(front.file_id))
  }
  await check(photo)
  await check(same)
  for (const [actor, image] of [[local, front], [imported, second]]) {
    await reopen(actor)
    assert.deepEqual(await rows(actor), [image])
    await check(image)
    const updated = await page.request.patch(path(actor), { data: { name: actor.name + '改', expected_settings: { name: actor.name } } })
    assert.ok(updated.ok(), await updated.text())
    const current = await send(path(actor))
    assert.equal(current.name, actor.name + '改')
    assert.equal(current.source_id, null)
    assert.equal(current.library_copy_id, null)
    const copy = await publish(current, current.name)
    assert.equal(copy.source_id, actor.id)
    await check((await rows(copy))[0])
  }
  assert.equal((await send(actors)).items.length, 3)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
