import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t28-', port: 38428, apiPort: 39428, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const side = await add('red', '侧面')
  const other = await add("blue", '正面')
  const review = ({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default })
  const library = await send(actors + '/' + local.id + '/publish-to-library', {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [review(front)],
  })
  const [copy] = await rows(library)
  assert.notEqual(copy.file_id, front.file_id)
  const source = await rows(local)
  const media = async () => (await readdir(output + '/media')).sort()
  const initial = await media()
  const region = page.getByRole('region', { name: '档案照对照' })
  async function open() {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '更新入库副本', exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const choice = (label, row = other) => region.getByRole('checkbox', { name: label + ' #' + row.id, exact: true })
  const primary = '设为主图'
  const angle = '设为视角默认'
  const append = '追加档案照'
  const confirm = async () => {
    const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return response.request().postDataJSON()
  }
  const dependency = { appended: true, id: other.id, file_id: other.file_id, view_angle: 'FRONT',
    position: 'view_default', previous_id: copy.id }
  for (const [status, append_images, change] of [
    [422, [], dependency],
    [422, [review(other)], { ...dependency, view_angle: 'LEFT' }],
    [409, [{ ...review(other), view_angle: 'LEFT' }], { ...dependency, view_angle: 'LEFT' }],
    [409, [review(other)], { ...dependency, previous_id: null }],
  ]) {
    const response = await page.request.post(actors + '/' + local.id + '/update-library-copy', { data: {
      request_id: crypto.randomUUID(), target_id: library.id, expected_source: {}, expected_target: {}, values: {},
      append_images, retained_images: append_images.length ? [review(copy)] : null, display_choices: [change],
    } })
    assert.equal(response.status(), status, await response.text())
  }
  await open()
  await choice(primary).check({ timeout: 5000 })
  await choice(angle).check()
  assert.ok(await choice(append).isChecked())
  await choice(append).uncheck()
  for (const label of [primary, angle]) assert.ok(!await choice(label).isChecked())
  await choice(angle).check()
  await choice(primary).check()
  await page.getByRole('combobox', { name: '全部视角' }).selectOption('LEFT')
  await button('预览更新').click()
  for (const label of [primary, angle]) {
    await page.getByText('正面 · ' + label + ' · #' + copy.id + ' → 追加档案照 #' + other.id, { exact: true }).waitFor({ timeout: 5000 })
  }
  await page.getByText('追加档案照 · 1', { exact: true }).waitFor()
  assert.deepEqual(await rows(library), [copy])
  assert.deepEqual(await media(), initial)
  const body = await confirm()
  assert.deepEqual(body.append_images, [review(other)])
  const target = await rows(library)
  assert.equal(target.length, 2)
  const added = target.find(row => row.id !== copy.id)
  console.log('library', target.map(review))
  assert.ok(added.is_primary && added.is_view_default)
  assert.notEqual(added.file_id, other.file_id)
  const file = row => studio + '/files/' + row.file_id
  const download = async row => (await page.request.get(file(row) + '/download')).body()
  assert.deepEqual(await download(added), await download(other))
  assert.equal((await send(file(added))).usage_count, 1)
  const copied = await media()
  assert.equal(copied.length, initial.length + 1)
  await open()
  await choice(primary, copy).check()
  await button('预览更新').click()
  const display = await confirm()
  assert.ok(!display.append_images?.length)
  const expected = target.map(row => ({ ...review(row), is_primary: row.id === copy.id }))
  assert.deepEqual((await rows(library)).map(review), expected)
  assert.deepEqual(await media(), copied)
  assert.deepEqual(await rows(local), source)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
