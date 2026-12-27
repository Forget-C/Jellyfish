import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t21-', port: 28121, apiPort: 29121, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const rows = async () => (await send(actors + '/' + local.id + '/images')).items.filter(item => item.file_id)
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
  const add = async (color, label) => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('上传档案照').click()])
    await chooser.setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    await page.getByRole('dialog').filter({ hasText: '确认加入档案' }).waitFor({ state: 'hidden' })
    await button('预览' + label + '图片 ' + data.id).waitFor()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  await reopen()
  page.setDefaultTimeout(6000)
  const name = page.getByRole('textbox', { name: '名称', exact: true })
  await name.fill('演员草稿')
  const front = await add('red', '正面')
  const side = await add('blue', '侧面')
  await button('预览侧面图片 ' + side.id).click()
  await button('查看多角度图片').click()
  await button('设为主图侧面图片 1').click()
  await page.getByText('主图已保存').waitFor()
  await button('校正视角 ' + side.id).click()
  await page.getByRole('menuitem', { name: '背面', exact: true }).click()
  await page.getByText('视角校正已保存').waitFor()
  await button('关闭').last().click()
  assert.equal(await name.inputValue(), '演员草稿')
  assert.equal((await send(actors + '/' + local.id)).name, '江涛')
  const leave = async (decision, actions = '档案照、主图、视角校正') => {
    await button('返回').last().click()
    await page.getByRole('dialog').getByText(actions + '已生效').waitFor()
    await button(decision).click()
  }
  await name.fill('')
  await button('保存设定').click()
  await page.getByText('请输入名称', { exact: true }).first().waitFor()
  assert.equal(await name.inputValue(), '')
  assert.equal((await rows()).find(m => m.is_primary).id, side.id)
  await name.fill('演员草稿')
  await leave('继续编辑')
  assert.equal(await name.inputValue(), '演员草稿')
  await leave('放弃修改并离开')
  await name.waitFor({ state: 'hidden' })
  await reopen()
  assert.deepEqual((await rows()).filter(m => m.is_primary).map(m => m.id), [side.id])
  assert.equal((await rows()).find(m => m.id === side.id).view_angle, 'BACK')
  await button('预览正面图片 ' + front.id).click()
  await button('返回').last().click()
  await name.waitFor({ state: 'hidden' })
  const roles = studio + '/entities/character'
  const role = await send(roles, { id: crypto.randomUUID(), project_id: project.id, name: '林渡', description: '青年' })
  const url = roles + '/' + role.id
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(role.name).click()
    await button('默认演员 · ' + current).waitFor()
  }
  await open('未选角')
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await page.getByRole('button', { name: /^取\s*消$/ }).click()
  await button('返回').last().click()
  await draft.waitFor({ state: 'hidden' })
  await open('未选角')
  await draft.fill('二十二岁')
  await button('定妆照').click()
  await button('返回档案照').click()
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await button('保存选角').click()
  await button('默认演员 · 江涛').waitFor()
  await button('选择参考服装').click()
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  const buffer = originals.get(side.file_id)
  await page.locator('.resource-reference-page input[type=file]').setInputFiles({ name: 'blue.png', mimeType: 'image/png', buffer })
  const uploaded = (await (await upload).json()).data.id
  originals.set(uploaded, buffer)
  const confirmed = page.waitForResponse(r => r.url().endsWith(new URL(url).pathname) && r.request().method() === 'PATCH')
  await button('保存长期参考').click()
  const receipt = await confirmed
  assert.ok(receipt.ok(), await receipt.text())
  await button('保存长期参考').waitFor({ state: 'hidden' })
  assert.equal(await draft.inputValue(), '二十二岁')
  const saved = await send(url)
  assert.equal(saved.description, '青年')
  assert.equal(saved.default_actor_id, local.id)
  assert.equal(saved.references[0].file_id, uploaded)
  const other = await device({ viewport: { width: 1280, height: 800 } })
  const reset = await other.request.put(url + '/default-actor', { data: { expected_actor_id: local.id, actor_id: null } })
  assert.ok(reset.ok(), await reset.text())
  await leave('保存并离开', '选角、长期参考')
  await draft.waitFor({ state: 'hidden' })
  await open('未选角')
  assert.equal(await draft.inputValue(), '二十二岁')
  assert.deepEqual((await send(url)).references, saved.references)
  assert.equal((await send(url)).default_actor_id, null)
  for (const [id, original] of originals) {
    const file = studio + '/files/' + id
    const locations = (await send(file)).asset_locations
    assert.ok(locations.some(location => location.asset_id === (id === uploaded ? role.id : local.id)))
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
    console.log(id, locations)
  }
  assert.deepEqual(await send(url + '/looks'), [])
  assert.deepEqual(await send(identities), originalIdentities)
  assert.deepEqual(await send(tasks), before)
} finally { await cleanup() }
