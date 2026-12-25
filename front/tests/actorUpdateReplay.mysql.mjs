import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t39-', port: 38439, apiPort: 39439, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(9000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { hair: "短发", age_appearance: "青年", supplementary_info: "左手", build: "高挑", id: crypto.randomUUID(), name: '江涛', project_id })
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
  const originals = new Map()
  async function add(color, label, actor = local) {
    await reopen(actor)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: '同名.png', mimeType: 'image/png', buffer })
    await page.getByRole("dialog").last().getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    console.log(color, data.id, data.file_id, data.view_angle)
    originals.set(data.file_id, buffer)
    return data
  }
  const front = await add('red', '正面')
  const middle = await add('green', '正面')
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
  const region = page.getByRole('region', { name: '档案照对照' })
  async function open() {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: "更新入库副本", exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const choice = (label, row = other) => region.getByRole('checkbox', { name: label + ' #' + row.id, exact: true })
  const primary = '设为主图'
  const angle = '设为视角默认'
  const read = actor => send(actors + '/' + actor.id)
  const choose = (name, action) => page.getByRole('region', { name, exact: true }).getByRole('button', {
    name: action, exact: true,
  }).click()

  const target = actors + '/' + library.id
  const url = actors + '/' + local.id + '/update-library-copy'
  const file = row => studio + '/files/' + row.file_id
  const state = () => Promise.all([read(local), rows(local), read(library), rows(library), media()])
  const initial = await state()
  await open()
  await choose('补充信息', /^手\s*改$/)
  await page.getByLabel('手改补充信息').fill('惯用左手')
  await choice(primary).check()
  await choice(angle).check()
  await button('预览更新').click()
  await page.route('**/update-library-copy', route => route.fulfill({ status: 503, json: { detail: '图片复制中断' } }), { times: 1 })
  await button('确认更新').click()
  await button('取消预览').click({ timeout: 4000 })
  assert.ok(await choice(primary).isChecked())
  assert.equal(await page.getByLabel('手改补充信息').inputValue(), '惯用左手')
  await button('预览更新').click()
  let data, receipt
  await page.route('**/update-library-copy', async route => {
    const result = await route.fetch()
    data = route.request().postDataJSON()
    receipt = await result.json()
    console.log(result.status(), receipt)
    await route.abort('connectionreset')
  }, { times: 1 })
  await button('确认更新').dblclick()
  const retry = button('重试更新')
  await retry.waitFor({ timeout: 3000 })
  const committed = await state()
  const response = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
  await retry.click()
  const retried = await response
  await page.getByText('更新已提交，请重新核对当前资料').waitFor({ timeout: 4000 })
  assert.deepEqual(retried.request().postDataJSON(), data)
  const replay = { ...receipt, data: { request_id: data.request_id, target_id: library.id, appended_ids: {} } }
  assert.deepEqual(await retried.json(), replay)
  assert.deepEqual(await state(), committed)
  assert.deepEqual(initial[3], [copy])
  assert.ok(copy.is_primary && copy.is_view_default)
  assert.equal(initial[2].supplementary_info, '')
  assert.equal(committed[2].supplementary_info, '惯用左手')
  assert.equal(committed[3].length, 2)
  assert.equal(committed[4].length, initial[4].length + 1)
  const added = committed[3].find(item => item.id !== copy.id)
  assert.deepEqual(receipt.data, { request_id: data.request_id, target_id: library.id, appended_ids: { [other.id]: added.id } })
  assert.ok(added.is_primary && added.is_view_default)
  assert.ok(!originals.has(added.file_id))
  const usage = await send(file(added))
  assert.equal(usage.usage_count, 1)
  assert.equal(usage.asset_locations[0].image_id, added.id)
  assert.deepEqual(await (await page.request.get(file(added) + '/download')).body(), originals.get(other.file_id))
  const alternative = await send(actors, { id: crypto.randomUUID(), name: '另一个演员' })
  const untouched = await read(alternative)
  const check = async (expected, status, changes = {}, endpoint = url) => {
    const result = await page.request.post(endpoint, { data: { ...data, ...changes } })
    console.log(status, await result.text())
    assert.equal(result.status(), status)
    if (status === 200) assert.deepEqual(await result.json(), replay)
    assert.deepEqual(await state(), expected)
    assert.deepEqual(expected.slice(0, 2), [initial[0], source])
  }
  await check(committed, 409, { target_id: local.id }, target + '/update-library-copy')
  await check(committed, 409, { target_id: alternative.id })
  await check(committed, 409, {
    append_images: [review(middle)],
    display_choices: data.display_choices.map(item => ({ ...item, id: middle.id, file_id: middle.file_id })),
  })
  await check(committed, 409, { values: { supplementary_info: '惯用右手' } })
  assert.deepEqual(await read(alternative), untouched)
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  const denied = await page.request.post(url, { data })
  assert.equal(denied.status(), 403, await denied.text())
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await state(), committed)
  await send(target, {
    name: '江帆', supplementary_info: '左右手均可',
    expected_settings: { name: library.name, supplementary_info: '惯用左手' },
  }, 'PATCH')
  for (const field of ['primary', 'view_default']) {
    await send(images(library) + '/' + copy.id, {
      ['is_' + field]: true, expected_choice: { file_id: copy.file_id, view_angle: copy.view_angle, [field]: added.id },
    }, 'PATCH')
  }
  const edited = await state()
  assert.equal(edited[2].name, '江帆')
  assert.equal(edited[2].supplementary_info, '左右手均可')
  assert.ok(edited[3].some(item => item.id === copy.id && item.is_primary && item.is_view_default))
  await check(edited, 200)
  const path = images(library) + '/' + added.id
  const removal = await send(path + '/removal')
  const removed = await page.request.delete(path + '?review=' + removal.review)
  assert.ok(removed.ok(), await removed.text())
  const final = await state()
  assert.deepEqual(final[3], [copy])
  const released = await send(file(added))
  assert.deepEqual(released.asset_locations, [])
  assert.equal(released.visible_usage_count, 0)
  console.log('released', released.usage_status, released.usage_count, released.usages)
  await check(final, 200)
  assert.deepEqual(await send(file(added)), released)
  for (const row of source) {
    assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), originals.get(row.file_id))
  }
  console.log('media', initial[4].length, committed[4].length, edited[4].length, final[4].length)
  await reopen(local)
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: '江帆', exact: true }).click()
  await page.locator('input[value="江帆"]').waitFor()
  assert.deepEqual(await state(), final)
  assert.deepEqual(await send(tasks), before)
} finally {
  await cleanup()
}
