import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-create-cast-', port: 28111, apiPort: 29111,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const actor = (name, project_id = id) => send(entities + 'actor', { id: crypto.randomUUID(), name, project_id })
  const a = await actor('江涛')
  const roles = entities + 'character'
  const request = { id: crypto.randomUUID(), name: '林渡', project_id: id, description: '短发', default_actor_id: a.id }
  const saved = await send(roles, request)
  assert.equal(saved.default_actor_id, a.id)
  const list = async () => (await send(roles + '?project_id=' + id)).items
  for (const invalid of [(await actor('江涛', await project())).id, (await actor('江涛', null)).id, '']) {
    await assert.rejects(send(roles, { ...request, id: crypto.randomUUID(), name: '林海', default_actor_id: invalid }), /422/)
  }
  assert.equal((await list()).length, 1)
  const b = await actor('吴凡')
  await assignActor(send, roles + '/' + saved.id, b.id)
  const current = await send(roles + '/' + saved.id)
  assert.equal(current.default_actor_id, b.id)
  assert.deepEqual(await send(roles, request), current)
  await assert.rejects(send(roles, { ...request, default_actor_id: b.id }), /409/)
  assert.deepEqual(await send(roles + '/' + saved.id), current)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('新建制作角色').click()
    await page.getByRole('button', { name: /^填写设定/ }).click()
  }
  const choose = async (from, to) => {
    await button('默认演员 · ' + from).click()
    await page.getByRole('radio', { name: to, exact: true }).check()
    await button('随建档保存').click()
    await button('默认演员 · ' + (to === '解除选角' ? '未选角' : to)).waitFor()
  }
  const submit = async (status, action = '创建并选用') => {
    const result = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
    await button(action).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const back = async name => {
    const panel = page.getByRole('dialog', { name, exact: true })
    await panel.getByRole('button', { name: '返回', exact: true }).click()
    if (name === '新建制作角色') {
      await button('创建并选用后离开').waitFor()
      assert.equal(await button('保存并离开').count(), 0)
      await button('放弃修改并离开').click()
    }
    await panel.waitFor({ state: 'hidden' })
  }
  await page.setContent('<body style="background:navy;color:white;font-size:40px">江涛 · 侧面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } })
  const actorsUrl = origin + '/projects/' + id + '?tab=actors'
  await page.goto(actorsUrl)
  await button(a.name).click()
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
  const initial = await send(actorPath)
  await page.goto(actorsUrl)
  await button(a.name).click()
  await button('用此演员新建制作角色').click({ timeout: 5000 })
  const draft = page.getByRole('dialog', { name: '新建制作角色', exact: true })
  await draft.getByRole('button', { name: '默认演员 · ' + a.name }).waitFor()
  await draft.locator('input[value="江涛"]:enabled').waitFor()
  assert.equal(await draft.getByRole('textbox', { name: '名称', exact: true }).inputValue(), a.name)
  const pending = draft.getByText(/^演员已独立保存。选角在创建角色后生效/)
  await pending.waitFor({ timeout: 3000 })
  await choose(a.name, b.name)
  await back('新建制作角色')
  assert.equal((await list()).length, 1)
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(r.method())) writes.push([r.method(), new URL(r.url()).pathname])
  })
  await open()
  await choose('未选角', a.name)
  await back('新建制作角色')
  assert.equal((await list()).length, 1)
  await open()
  await field('名称').fill(a.name)
  await button('默认演员 · 未选角').waitFor()
  assert.equal(await pending.count(), 0)
  await choose('未选角', a.name)
  await choose(a.name, b.name)
  await choose(b.name, '解除选角')
  assert.equal(await pending.count(), 0)
  const blank = await submit(201, '保存设定')
  assert.equal((await send(roles + '/' + blank.id)).default_actor_id, null)
  await back(blank.name)
  await open()
  await field('名称').fill('林星')
  await field('角色设定').fill('长发')
  const retiring = await actor('待移除')
  await choose('未选角', retiring.name)
  await send(entities + 'actor/' + retiring.id + '?review=' + (await send(entities + 'actor/' + retiring.id + '/removal')).review, undefined, 'DELETE')
  const replacement = await actor(retiring.name)
  assert.notEqual(replacement.id, retiring.id)
  await submit(422)
  await page.getByText('请选择有效的本项目演员', { exact: true }).waitFor()
  assert.equal(await field('名称').inputValue(), '林星')
  assert.equal((await list()).length, 2)
  await choose(retiring.name, b.name)
  await field('名称').fill(saved.name)
  await submit(409)
  await page.getByText('当前范围内已存在同名对象', { exact: true }).waitFor()
  assert.equal(await field('角色设定').inputValue(), '长发')
  assert.equal((await list()).length, 2)
  await button('默认演员 · ' + b.name).waitFor()
  await field('名称').fill('林星')
  const cast = await submit(201)
  assert.equal((await send(roles + '/' + cast.id)).default_actor_id, b.id)
  await back(cast.name)
  await page.reload()
  await button(cast.name).click()
  await button('默认演员 · ' + b.name).waitFor()
  assert.equal(await field('角色设定').inputValue(), '长发')
  assert.deepEqual(await send(roles + '/' + saved.id), current)
  assert.equal((await list()).length, 3)
  assert.deepEqual(writes, Array(4).fill(['POST', new URL(roles).pathname]))
  await page.goto(actorsUrl)
  await button(a.name).click()
  await button('用此演员新建制作角色').click()
  await draft.getByRole('button', { name: '默认演员 · ' + a.name }).waitFor()
  await draft.locator('input[value="江涛"]:enabled').waitFor()
  await draft.getByRole('textbox', { name: '名称', exact: true }).fill('青年林渡')
  await draft.getByRole('textbox', { name: '角色设定' }).fill('二十二岁')
  const other = await device({ viewport: { width: 1440, height: 900 } })
  const read = storyboardRequests(other).send
  assert.deepEqual((await read(actorPath + '/removal')).roles, [])
  assert.equal((await read(roles + '?project_id=' + id)).items.length, 3)
  const created = await submit(201)
  assert.equal(created.default_actor_id, a.id)
  const rolePath = roles + '/' + created.id
  assert.equal((await read(rolePath)).default_actor_id, a.id)
  assert.deepEqual((await read(actorPath + '/removal')).roles, ['青年林渡'])
  assert.deepEqual((await read(rolePath + '/images')).items.filter(item => item.file_id), [])
  assert.deepEqual(await read(actorPath), initial)
  const detail = await read(file)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].asset_id, a.id)
  assert.deepEqual(await (await other.request.get(file + '/download')).body(), buffer)
  await other.goto(origin + '/projects/' + id + '?tab=roles')
  await other.getByRole('button', { name: '青年林渡', exact: true }).click()
  await other.getByRole('button', { name: '默认演员 · ' + a.name }).waitFor()
  assert.equal(await other.getByRole('textbox', { name: '角色设定' }).inputValue(), '二十二岁')
  assert.deepEqual(writes, Array(5).fill(['POST', new URL(roles).pathname]))
  console.log({ created: created.id, blank: blank.id, cast: cast.id, actor: b.id })
} finally {
  await cleanup()
}
