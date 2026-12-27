import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t14-', port: 28614, apiPort: 29614, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const button = name => page.getByRole('button', { name, exact: true })
  const project = name => send(studio + '/projects', { id: crypto.randomUUID(), name, style: '真人都市' })
  const a = await project('项目甲')
  const b = await project('项目乙')
  const actors = studio + '/entities/actor'
  const roles = studio + '/entities/character'
  const actor = item => actors + '/' + item.id
  const role = item => roles + '/' + item.id
  const create = (name, description) => send(roles, { id: crypto.randomUUID(), project_id: b.id, name, description })
  const first = await create('林渡', '眼神坚定')
  const second = await create('林海', '步履蹒跚')
  const borrowed = await create('仅借图', '沉默')
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const local = await send(actors, { id: crypto.randomUUID(), project_id: a.id, name: '江涛', hair: '短发' })
  await page.setContent('<body style="background:coral">Jiang</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 150, height: 100 } })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { project_id: a.id, file: { name: 'portrait.png', mimeType: 'image/png', buffer } },
  })
  assert.ok(upload.ok())
  await send(actor(local) + '/images', { file_id: (await upload.json()).data.id, view_angle: 'FRONT' })
  const search = async field => {
    await field.fill(local.name)
    await field.press('Enter')
  }
  const browse = async item => {
    await page.goto(origin + (item.project_id ? '/projects/' + item.project_id + '?tab=actors' : '/assets?tab=actor'))
    await search(page.getByLabel(item.project_id ? '搜索项目资源' : '搜索演员', { exact: true }))
    await page.getByRole(item.project_id ? 'button' : 'link', { name: local.name, exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const submit = async (name, suffix, method = 'POST') => {
    const pending = page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === method)
    await button(name).click()
    const response = await pending
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  await browse(local)
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: '进入资产库' }).click()
  const library = await submit('确认入库', '/publish-to-library')
  await browse(library)
  const target = origin + '/projects/' + b.id
  const copy = async repeat => {
    await page.goto(target + '?tab=actors')
    await button('新建').first().click()
    await page.getByRole('button', { name: /^从资产库导入/ }).click()
    await button('选择江涛').click()
    if (repeat) await button('再次导入').click()
    await page.getByText('将复制 1 张档案照').waitFor()
    const name = repeat ? '江涛乙二' : local.name
    await page.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    const saved = await submit('导入', '/actor/image-source')
    assert.equal(saved.name, name)
    assert.equal(saved.source_id, library.id)
    assert.equal(saved.project_id, b.id)
    assert.equal((await send(role(first))).default_actor_id, null)
    return saved
  }
  const one = await copy(false)
  const two = await copy(true)
  await send(actor(one), { facial_features: '眉尾浅疤', expected_settings: { facial_features: one.facial_features } }, 'PATCH')
  const people = [local, library, one, two]
  const photos = await Promise.all(people.map(async item =>
    (await send(actor(item) + '/images')).items.find(row => row.is_primary)))
  assert.equal(new Set(photos.map(row => row.file_id)).size, 4)
  const file = row => studio + '/files/' + row.file_id
  for (const row of photos) assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), buffer)
  const photo = photos[2]
  await send(role(borrowed), { expected_references: [], references: [{ role: 'identity', source_kind: 'actor',
    source_id: one.id, source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }] }, 'PATCH')
  const reference = await send(role(borrowed))
  assert.equal(reference.default_actor_id, null)
  assert.equal(reference.references[0].file_id, photo.file_id)
  for (let i = 0; i < 8; i++) await send(actors, { id: crypto.randomUUID(), project_id: b.id, name: '江涛试镜' + i })
  const open = async (item, current = '未选角') => {
    await page.goto(target + '?tab=roles')
    await button(item.name).click()
    await button('默认演员 · ' + current).waitFor()
  }
  const snapshot = () => Promise.all([...people.map(actor), ...photos.map(file), role(first), role(second)].map(url => send(url)))
  const initial = await snapshot()
  await open(first)
  await button('默认演员 · 未选角').click()
  const picker = page.getByRole('dialog', { name: '选择本项目演员' })
  await picker.getByPlaceholder('搜索名称或描述').fill('江涛')
  await picker.locator('.ant-pagination-next').click()
  await picker.locator('.ant-pagination-prev:not(.ant-pagination-disabled)').waitFor()
  await picker.getByRole('combobox', { name: '全部来源' }).selectOption({ label: '资产库导入' })
  for (const row of photos.slice(2)) {
    const thumbnail = picker.locator('img[src*="' + row.file_id + '"]')
    await thumbnail.waitFor()
    const card = picker.locator('div.flex').filter({ has: page.locator('img[src*="' + row.file_id + '"]') }).last()
    await card.getByText('资产库导入', { exact: true }).waitFor()
    await card.getByRole('button', { name: '查看档案' }).click()
    const profile = page.getByRole('dialog', { name: '演员档案 · ' + (row === photo ? one : two).name, exact: true })
    await profile.locator('img[src*="' + row.file_id + '"]').waitFor()
    await page.keyboard.press('Escape')
    await profile.waitFor({ state: 'hidden' })
    await card.getByRole('radio').check()
  }
  await picker.getByRole('button', { name: /^取\s*消$/ }).click()
  assert.deepEqual(await snapshot(), initial)
  const choose = async item => {
    await open(item)
    await button('默认演员 · 未选角').click()
    await button('从资产库导入演员').click()
    await search(page.getByLabel('搜索来源资产', { exact: true }))
    await button('选择江涛').click()
    await button('再次导入').waitFor()
    const options = button('查看已有演员')
    assert.equal(await options.count(), 2)
    await options.first().click()
    if (!await page.getByText('眉尾浅疤', { exact: true }).isVisible()) await options.first().click()
    const selected = page.getByText('眉尾浅疤', { exact: true }).locator('../..')
    await selected.locator('img[src*="' + photo.file_id + '"]').waitFor()
    await selected.getByRole('radio').check()
    assert.equal((await send(role(item))).default_actor_id, null)
    await submit('选用项目演员', '/default-actor', 'PUT')
    assert.equal((await send(role(item))).default_actor_id, one.id)
  }
  await choose(first)
  await choose(second)
  const check = async (row, names) => {
    await page.goto(target + '?tab=actors')
    await search(page.getByLabel('搜索项目资源', { exact: true }))
    const entry = button((row === photo ? one : two).name)
    await button('江涛试镜7').waitFor()
    if (!await entry.isVisible()) await button('下一页').click()
    await entry.click()
    const list = page.getByRole('region', { name: '当前出演' })
    if (names.length) await list.getByRole('button').first().waitFor()
    else await list.getByText('暂无出演角色').waitFor()
    assert.deepEqual((await list.getByRole('button').allTextContents()).sort(), names.sort())
  }
  await check(photo, [first.name, second.name])
  await check(photos[3], [])
  await open(first, local.name)
  await button('默认演员 · 江涛').click()
  await picker.getByRole('radio', { name: '解除选角' }).check()
  await submit('保存选角', '/default-actor', 'PUT')
  await open(first)
  await open(second, local.name)
  await check(photo, [second.name])
  await check(photos[3], [])
  for (const [item, expected] of [[first, null], [second, one.id]]) {
    const saved = await send(role(item))
    assert.equal(saved.default_actor_id, expected)
    assert.equal(saved.description, item.description)
  }
  assert.deepEqual(await send(role(borrowed)), reference)
  assert.deepEqual((await snapshot()).slice(0, 4), initial.slice(0, 4))
  assert.deepEqual(await send(tasks), before)
  process.stdout.write(JSON.stringify({ projects: [a.id, b.id], actors: people.map(item => item.id), files: photos.map(file => file.file_id),
    roles: [first.id, second.id, borrowed.id] }) + '\n')
} finally {
  await cleanup()
}
