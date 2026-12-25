import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t22-', port: 28122, apiPort: 29122, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const controls = api + '/test/runtime-controls'
  const reopen = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button('江涛').click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const identities = studio + '/projects/' + project.id + '/story-identities'
  const originalIdentities = await send(identities)
  const before = await send(tasks)
  const originals = new Map()
  async function add(color, label) {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传档案照').click()])
    await chooser.setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    await page.getByText('文件已归档，待确认加入演员档案').waitFor({ state: 'hidden' })
    await button('预览' + label + '图片 ' + data.id).waitFor()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  await reopen()
  page.setDefaultTimeout(6000)
  const name = page.getByRole('textbox', { name: '名称', exact: true })
  const picture = await add('red', '正面')
  await name.fill('演员草稿')
  await page.getByRole('textbox', { name: '外观年龄' }).fill('二十岁')
  await page.getByRole('combobox', { name: '视频风格' }).click()
  await page.getByText('真人科幻', { exact: true }).last().click()
  const drafts = () => page.evaluate(() => Object.values(localStorage).filter(item => item.includes('演员草稿')))
  const stored = await drafts()
  assert.equal(stored.length, 1)
  assert.doesNotMatch(stored[0], /fixture-private|base64|api_key|selectedAngles|references|iVBOR/)
  assert.ok(!stored[0].includes(picture.file_id))
  const restore = button('恢复本机草稿')
  const admin = ['default', 'admin']
  for (const params of [{ subject: ['default', 'member'] }, { subject: admin, denied_actions: ['update'] }]) {
    await send(controls, params)
    await reopen()
    assert.equal(await restore.count(), 0)
    assert.deepEqual(await drafts(), stored)
  }
  await send(controls, { subject: admin })
  const access = '**/entities/drafts/access?*'
  await page.route(access, route => route.abort())
  await reopen()
  await page.getByText('暂时无法核实本机草稿，重新打开后可重试').waitFor()
  assert.equal(await restore.count(), 0)
  assert.deepEqual(await drafts(), stored)
  await page.unroute(access)
  await reopen()
  await button('恢复本机草稿').click()
  await page.locator('input[value="演员草稿"]').waitFor()
  assert.equal(await page.getByRole('textbox', { name: '外观年龄' }).inputValue(), '二十岁')
  await page.getByText('真人科幻', { exact: true }).first().waitFor()
  assert.equal((await send(actors + '/' + local.id)).name, '江涛')
  await button('返回').last().click()
  await button('放弃修改并离开').click()
  await name.waitFor({ state: 'hidden' })
  await reopen()
  assert.equal(await restore.count(), 0)
  assert.deepEqual(await drafts(), [])
  const file = studio + '/files/' + picture.file_id
  assert.ok((await send(file)).asset_locations.some(location => location.asset_id === local.id))
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), originals.get(picture.file_id))
  assert.deepEqual(await send(identities), originalIdentities)
  assert.deepEqual(await send(tasks), before)
  console.log('编辑稿、主体、撤销更新权、网络失败、放弃、原件通过', project.id, picture.file_id)
  const roles = studio + '/entities/character'
  const openNew = async id => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('新建制作角色').first().click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
    await button('默认演员 · 未选角').waitFor()
    assert.equal(await name.inputValue(), '')
  }
  await openNew(project.id)
  await name.fill('林渡')
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await button('随建档保存').click()
  await button('默认演员 · 江涛').waitFor()
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '对照', style: '真人都市' })
  await openNew(other.id)
  assert.equal(await restore.count(), 0)
  await openNew(project.id)
  await restore.waitFor()
  await name.fill('另一操作')
  await openNew(project.id)
  await page.getByRole('alert').filter({ hasText: '林渡' }).getByRole('button', { name: '恢复本机草稿' }).click()
  await button('默认演员 · 江涛').waitFor()
  assert.equal(await name.inputValue(), '林渡')
  const list = async () => (await send(roles + '?project_id=' + project.id)).items
  assert.deepEqual(await list(), [])
  const success = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').click()
  const response = await success
  assert.ok(response.ok(), await response.text())
  await page.getByRole('dialog', { name: '林渡', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  await name.waitFor({ state: 'hidden' })
  await openNew(project.id)
  await restore.waitFor()
  assert.equal(await restore.count(), 1)
  await restore.click()
  await page.locator('input[value="另一操作"]').waitFor()
  await button('默认演员 · 未选角').waitFor()
  assert.deepEqual((await list()).map(row => [row.name, row.default_actor_id]), [['林渡', local.id]])
  console.log('新建隔离、选角与保存通过')
  const library = origin + '/assets?tab=actor'
  const libraryId = crypto.randomUUID()
  await send(actors, { id: libraryId, name: '江涛' })
  const openLibrary = async () => {
    await page.goto(library)
    await page.getByRole('link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  await openLibrary()
  await name.fill('库演员草稿')
  await reopen()
  assert.equal(await restore.count(), 0)
  await send(controls, { subject: ['other', 'admin'] })
  await send(actors, { id: crypto.randomUUID(), name: '江涛' })
  await openLibrary()
  assert.equal(await restore.count(), 0)
  await send(controls, { subject: admin })
  await openLibrary()
  await restore.click()
  await page.locator('input[value="库演员草稿"]').waitFor()
  assert.deepEqual(await send(tasks), before)
  console.log('库、项目、租户通过')
} finally { await cleanup() }
