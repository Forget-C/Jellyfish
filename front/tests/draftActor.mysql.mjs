import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-draft-actor-', port: 28112, apiPort: 29112,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const other = await device({ viewport: { width: 1440, height: 900 } })
  const read = storyboardRequests(other).send
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('新建制作角色').click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const start = async () => {
    await open()
    await field('名称').fill('林渡')
    await field('角色设定').fill('长发')
    await button('新建项目演员并待选').click({ timeout: 5000 })
  }
  const dialog = name => page.getByRole('dialog', { name, exact: true })
  const back = name => dialog(name).getByRole('button', { name: '返回', exact: true }).click()
  const create = async (name, status = 201) => {
    const drawer = dialog('新建演员')
    await drawer.getByRole('textbox', { name: '名称', exact: true }).fill(name)
    await drawer.getByRole('textbox', { name: '外观年龄' }).fill('二十岁')
    const result = page.waitForResponse(r => r.url().endsWith('/entities/actor') && r.request().method() === 'POST')
    await drawer.getByRole('button', { name: '保存设定' }).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
    if (status === 201) {
      await button('上传档案照').waitFor()
      return (await response.json()).data
    }
  }
  const check = async name => {
    await button('默认演员 · ' + name).waitFor()
    await page.getByText(/^演员已独立保存/).waitFor()
    assert.equal(await field('角色设定').inputValue(), '长发')
    assert.equal(await field('名称').inputValue(), '林渡')
  }
  const roles = entities + 'character'
  const list = async kind => (await read(entities + kind + '?project_id=' + id)).items
  const submit = async status => {
    const result = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
    await button('创建并选用').click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  await page.setContent('<body style="background:navy;color:white;font-size:40px">江涛 · 侧面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } })
  await start()
  const a = await create('江涛')
  const chooser = page.waitForEvent('filechooser')
  await button('上传档案照').click()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  await (await chooser).setFiles({ name: 'side.png', mimeType: 'image/png', buffer })
  const file = studio + '/files/' + (await (await upload).json()).data.id
  await page.getByText('侧面', { exact: true }).click()
  const added = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await button('确认加入档案').click()
  assert.ok((await added).ok())
  const actorPath = entities + 'actor/' + a.id
  await back(a.name)
  await check(a.name)
  await button('新建项目演员并待选').click()
  await create(a.name, 409)
  await page.getByText('当前范围内已存在同名对象', { exact: true }).first().waitFor()
  await back('新建演员')
  await button('放弃修改并离开').click()
  await dialog('新建演员').waitFor({ state: 'hidden' })
  await check(a.name)
  await back('新建制作角色')
  await button('放弃修改并离开').click()
  await dialog('新建制作角色').waitFor({ state: 'hidden' })
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await button(a.name).click()
  await page.locator('input[value="二十岁"]').waitFor()
  assert.equal((await read(actorPath)).age_appearance, '二十岁')
  assert.deepEqual((await read(actorPath + '/removal')).roles, [])
  assert.deepEqual(await list('character'), [])
  const detail = await read(file)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].asset_id, a.id)
  assert.deepEqual(await (await other.request.get(file + '/download')).body(), buffer)
  await send(roles, { id: crypto.randomUUID(), project_id: id, name: '林渡', description: '同名对照' })
  await start()
  const b = await create('吴凡')
  await back(b.name)
  await check(b.name)
  const writes = []
  page.on('request', r => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.startsWith(new URL(entities).pathname)) writes.push(new URL(r.url()).pathname)
  })
  await submit(409)
  await page.getByText('当前范围内已存在同名对象', { exact: true }).first().waitFor()
  assert.deepEqual((await read(entities + 'actor/' + b.id + '/removal')).roles, [])
  await check(b.name)
  await field('名称').fill('青年林渡')
  const role = await submit(201)
  assert.deepEqual(writes, Array(2).fill(new URL(roles).pathname))
  assert.equal((await read(roles + '/' + role.id)).default_actor_id, b.id)
  assert.deepEqual((await read(entities + 'actor/' + b.id + '/removal')).roles, ['青年林渡'])
  assert.equal((await list('actor')).length, 2)
  console.log({ actor: a.id, cast: b.id, role: role.id })
} finally {
  await cleanup()
}
