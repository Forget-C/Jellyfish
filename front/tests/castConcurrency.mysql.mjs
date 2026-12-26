import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t30-', port: 28130, apiPort: 29130, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const other = await device({ viewport: { width: 1440, height: 900 } })
  const { send: read } = storyboardRequests(other)
  const seed = (kind, name) => send(entities + kind, { id: crypto.randomUUID(), project_id: id, name })
  const a = await seed('actor', '江涛')
  const role = entities + 'character/' + (await seed('character', '林渡')).id
  const actor = person => entities + 'actor/' + person.id
  const url = origin + '/projects/' + id
  const tasks = api + '/api/v1/film/tasks'
  const before = await read(tasks)
  const button = (tab, name) => tab.getByRole('button', { name, exact: true })
  const field = (tab, name) => tab.getByRole('textbox', { name, exact: true })
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push([r.method(), new URL(r.url()).pathname])
  })
  await page.setContent('<body style="background:navy;color:white;font-size:40px">张晨 · 侧面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } })
  await page.goto(url + '?tab=actors')
  await button(page, '新建').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await field(page, '名称').fill('张晨')
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/actor') && r.request().method() === 'POST')
  await button(page, '保存设定').click()
  assert.equal((await saved).status(), 201)
  const b = (await (await saved).json()).data
  await page.goto(url + '?tab=actors')
  await button(page, b.name).click()
  const chooser = page.waitForEvent('filechooser')
  await button(page, '上传档案照').click()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  await (await chooser).setFiles({ name: 'side.png', mimeType: 'image/png', buffer })
  const file = studio + '/files/' + (await (await upload).json()).data.id
  await page.getByText('侧面', { exact: true }).click()
  const added = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await button(page, '确认加入档案').click()
  assert.ok((await added).ok())
  const open = async (tab, current) => {
    await tab.goto(url + '?tab=roles')
    await button(tab, '林渡').click()
    await button(tab, '默认演员 · ' + current).waitFor()
    // 选角先于草稿和文字字段加载，等表单可以编辑后再读取设定。
    await field(tab, '角色设定').click({ trial: true })
  }
  const choose = async (tab, current, next) => {
    await button(tab, '默认演员 · ' + current).click()
    await tab.getByRole('radio', { name: next, exact: true }).check()
  }
  const commit = async (tab, status, action = '保存选角') => {
    const result = tab.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await button(tab, action).click()
    const response = await result
    console.log(tab === page ? '甲' : '乙', response.request().postDataJSON(), response.status())
    assert.equal(response.status(), status, await response.text())
  }
  console.log({ id, role, file })
  assert.equal((await other.request.put(role + '/default-actor', { data: { actor_id: b.id } })).status(), 422)
  await Promise.all([page, other].map(tab => open(tab, '未选角')))
  await field(page, '角色设定').fill('短发')
  await choose(page, '未选角', b.name)
  await choose(other, '未选角', a.name)
  await commit(other, 200)
  const release = Promise.withResolvers()
  await page.route('**/entities/actor/' + a.id, async route => {
    await release.promise
    await route.continue()
  })
  const retry = button(page, '核对后保存')
  try {
    await commit(page, 409)
    await retry.waitFor()
    assert.ok(await retry.isDisabled(), '尚未显示新人选时不能确认覆盖')
  } finally {
    release.resolve()
  }
  await page.getByRole('alert').getByText('默认演员 · 江涛').waitFor()
  assert.equal((await read(role)).default_actor_id, a.id)
  assert.deepEqual((await read(actor(b) + '/removal')).roles, [])
  writes.length = 0
  await commit(page, 200, '核对后保存')
  assert.deepEqual(writes, [['PUT', new URL(role).pathname + '/default-actor']])
  assert.equal(await field(page, '角色设定').inputValue(), '短发')
  const save = async (tab, path) => {
    const result = tab.waitForResponse(r => new URL(r.url()).pathname === new URL(path).pathname && r.request().method() === 'PATCH')
    await button(tab, '保存设定').click()
    const response = await result
    assert.equal(response.status(), 200)
    if (path === role) {
      assert.equal((await response.json()).data.description, '短发')
      assert.equal((await read(role)).description, '短发')
    }
  }
  assert.deepEqual((await read(actor(b) + '/removal')).roles, ['林渡'])
  assert.deepEqual((await read(actor(a) + '/removal')).roles, [])
  await save(page, role)
  await open(page, b.name)
  await choose(page, b.name, '解除选角')
  await other.goto(url + '?tab=actors')
  await button(other, b.name).click()
  await field(other, '外观年龄').fill('三十岁')
  await save(other, actor(b))
  await open(other, b.name)
  await choose(other, b.name, a.name)
  await commit(other, 200)
  await commit(page, 409)
  await page.getByRole('alert').getByText('默认演员 · 江涛').waitFor()
  assert.equal((await read(role)).default_actor_id, a.id)
  await commit(page, 200, '核对后保存')
  assert.equal((await read(role)).description, '短发')
  await open(page, '未选角')
  assert.equal(await field(page, '角色设定').inputValue(), '短发')
  const current = await read(role)
  assert.equal(current.default_actor_id, null)
  assert.equal(current.description, '短发')
  assert.deepEqual(current.references, [])
  assert.deepEqual(await read(role + '/looks'), [])
  for (const person of [a, b]) assert.deepEqual((await read(actor(person) + '/removal')).roles, [])
  await page.goto(url + '?tab=actors')
  await button(page, b.name).click()
  await page.locator('input[value="三十岁"]').waitFor()
  assert.equal((await read(actor(b))).age_appearance, '三十岁')
  const list = async kind => (await read(entities + kind + '?project_id=' + id)).items.map(row => row.name).sort()
  assert.deepEqual(await list('actor'), [a.name, b.name].sort())
  assert.deepEqual(await list('character'), ['林渡'])
  const detail = await read(file)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].asset_id, b.id)
  assert.deepEqual(await (await other.request.get(file + '/download')).body(), buffer)
  assert.deepEqual(await read(tasks), before)
} finally {
  await cleanup()
}
