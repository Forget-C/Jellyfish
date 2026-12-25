import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t29-', port: 38429, apiPort: 39429, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  await add("yellow", "侧面")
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
  async function open(reverse = false) {
    await reopen(local)
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: reverse ? "从入库副本更新项目" : "更新入库副本", exact: true }).click()
    await region.waitFor({ timeout: 5000 })
  }
  const choice = (label, row = other) => region.getByRole('checkbox', { name: label + ' #' + row.id, exact: true })
  const primary = '设为主图'
  const angle = '设为视角默认'
  const append = '追加档案照'
  const confirm = async (ok = true) => {
    const pending = page.waitForResponse(r => r.url().endsWith('/update-library-copy'))
    await button('确认更新').click()
    const response = await pending
    assert.equal(response.ok(), ok, await response.text())
    if (!ok) assert.equal(response.status(), 409, await response.text())
    return response.request().postDataJSON()
  }
  const read = actor => send(actors + '/' + actor.id)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '少年', description: '旧伤', default_actor_id: local.id,
  })
  const rolePath = studio + '/entities/character/' + role.id
  const look = await page.request.post(rolePath + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '少年造型', view_angle: 'FRONT',
    file: { name: 'look.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } }) },
  } })
  assert.ok(look.ok(), await look.text())
  const casting = () => Promise.all([send(rolePath), send(rolePath + '/looks')])
  const initial = await media()
  const originalRole = await casting()
  const original = await read(local)
  const snapshot = () => Promise.all([read(library), rows(library), read(local), rows(local), media()])
  const saved = await snapshot()
  const choose = (name, action) => page.getByRole('region', { name, exact: true }).getByRole('button', {
    name: action === '手改' ? /^手\s*改$/ : action, exact: true,
  }).click()
  async function combined(previous = copy) {
    await open()
    await choose('外观年龄', '采用项目值')
    await choose('补充信息', '手改')
    await page.getByLabel('手改补充信息').fill('惯用左手')
    await choice(primary).check()
    await choice(angle).check()
    await page.getByRole('combobox', { name: '全部视角' }).selectOption('LEFT')
    await page.getByLabel('筛选字段').fill('体型')
    await button('预览更新').click()
    for (const label of ['保留库端 · 体型 · —', '手改 · 补充信息', '采用项目值 · 外观年龄',
      '正面 · 设为主图 · #' + previous.id + ' → 追加档案照 #' + other.id]) {
      await page.getByText(label, { exact: true }).waitFor()
    }
  }
  await combined()
  await button('取消预览').click()
  assert.deepEqual(await snapshot(), saved)
  await button('预览更新').click()
  await send(api + '/test/runtime-controls', { unavailable_media_key: 'files/' + other.file_id + '.png' })
  await confirm(false)
  await send(api + '/test/runtime-controls', { unavailable_media_key: null })
  assert.deepEqual(await snapshot(), saved)
  await open()
  await choice(primary).check()
  await choice(append).uncheck()
  await choose('发型发色', '采用项目值')
  await button('预览更新').click()
  const text = await confirm()
  assert.deepEqual(text.values, { hair: '短发' })
  assert.deepEqual(await rows(library), [copy])
  assert.deepEqual(await media(), initial)
  const written = await read(library)
  assert.equal(written.hair, '短发')
  await open()
  await choice(append).check()
  await button('预览更新').click()
  await confirm()
  const second = (await rows(library)).find(row => row.id !== copy.id)
  assert.ok(!second.is_primary && !second.is_view_default)
  assert.deepEqual(await read(library), written)
  await open()
  await choice(primary, second).check()
  await button('预览更新').click()
  await confirm()
  const retained = await rows(library)
  assert.equal(retained.find(row => row.is_primary).id, second.id)
  assert.equal(retained.find(row => row.is_view_default).id, copy.id)
  assert.deepEqual(await read(library), { ...written, thumbnail: written.thumbnail.replace(copy.file_id, second.file_id) })
  await combined(second)
  await confirm()
  const changed = await read(library)
  assert.equal(changed.name, library.name)
  assert.equal(changed.age_appearance, '青年')
  assert.equal(changed.supplementary_info, '惯用左手')
  assert.equal(changed.build, written.build)
  assert.deepEqual(await read(local), original)
  assert.deepEqual(await rows(local), source)
  const updated = await rows(library)
  const latest = updated.find(row => row.is_primary)
  assert.ok(latest.is_view_default && !retained.some(row => row.id === latest.id))
  await open(true)
  await choose('补充信息', '采用库端值')
  await choice(primary, latest).check()
  await choice(angle, latest).check()
  await button('预览更新').click()
  await confirm()
  const result = await read(local)
  assert.equal(result.name, local.name)
  assert.equal(result.supplementary_info, '惯用左手')
  assert.equal(result.build, original.build)
  assert.deepEqual(await read(library), changed)
  assert.deepEqual(await rows(library), updated)
  const back = (await rows(local)).find(row => row.is_primary)
  assert.ok(back.is_view_default && !source.some(row => row.id === back.id))
  for (const row of [second, latest, back]) {
    const file = await send(studio + '/files/' + row.file_id)
    assert.equal(file.usage_count, 1)
    assert.equal(file.asset_locations[0].image_id, row.id)
  }
  assert.equal(new Set([second, other, latest, back].map(row => row.file_id)).size, 4)
  assert.deepEqual(await casting(), originalRole)
  assert.deepEqual(await send(tasks), before)
  console.log([second, latest, back].map(review))
} finally {
  await cleanup()
}
