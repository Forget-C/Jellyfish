import { rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup, output } = await storyRuntime({
  prefix: 's05a1_t31-', port: 28131, apiPort: 29131, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  await page.setContent('<body style="background:navy;color:white;font-size:40px">张晨 · 侧面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } })
  await page.goto(url + '?tab=actors')
  await button(page, '新建').first().click()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await field(page, '名称').fill('张晨')
  // 成功响应到达测试代理后主动丢弃，浏览器只持有原请求。
  const discard = async (path, action) => {
    const lost = Promise.withResolvers()
    await page.route('**' + path, async route => {
      const response = await route.fetch()
      console.log(path, response.status())
      await route.abort()
      lost.resolve([response.status(), route.request().postDataJSON()])
    }, { times: 1 })
    await button(page, action).click()
    const [status, data] = await lost.promise
    assert.ok([200, 201].includes(status))
    return data
  }
  const creation = await discard('/entities/actor', '保存设定')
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
  const images = actor(b) + '/images'
  const media = output + '/media'
  const photos = async () => (await read(images)).items.filter(item => item.file_id)
  await rename(media, media + '-away')
  let failed
  try {
    const attempt = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button(page, '确认加入档案').click()
    failed = await attempt
    assert.equal(failed.status(), 409)
    assert.deepEqual(await photos(), [])
  } finally {
    await rename(media + '-away', media)
  }
  const link = await discard('/actor/' + b.id + '/images', '确认加入档案')
  const added = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await button(page, '确认加入档案').click()
  assert.ok((await added).ok(), await (await added).text())
  assert.ok(link.request_id)
  assert.deepEqual((await added).request().postDataJSON(), link)
  const member = (await (await added).json()).data
  assert.deepEqual((await saved).request().postDataJSON(), creation)
  const actors = entities + 'actor'
  assert.equal((await read(actors, creation)).id, b.id)
  await assert.rejects(read(actors, { ...creation, name: '改名' }), /409/)
  assert.deepEqual(failed.request().postDataJSON(), link)
  assert.deepEqual(await photos(), [member])
  await assert.rejects(read(actor(a) + '/images', link), /409/)
  await assert.rejects(read(images, { ...link, view_angle: 'FRONT' }), /409/)
  const detail = await read(file)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].asset_id, b.id)
  assert.deepEqual(await (await other.request.get(file + '/download')).body(), buffer)
  const cast = role + '/default-actor'
  const open = async (tab, current) => {
    await tab.goto(url + '?tab=roles')
    await button(tab, '林渡').click()
    await button(tab, '默认演员 · ' + current).waitFor()
  }
  const choose = async (tab, current, next) => {
    await open(tab, current)
    await button(tab, '默认演员 · ' + current).click()
    await tab.getByRole('radio', { name: next, exact: true }).check()
  }
  await choose(page, '未选角', b.name)
  const decision = await discard('/default-actor', '保存选角')
  assert.ok(decision.request_id)
  await choose(other, b.name, '解除选角')
  const unset = other.waitForResponse(r => r.url().endsWith('/default-actor'))
  await button(other, '保存选角').click()
  assert.equal((await unset).status(), 200)
  const retried = page.waitForResponse(r => r.url().endsWith('/default-actor'))
  await button(page, '保存选角').click()
  assert.equal((await retried).status(), 200)
  assert.deepEqual((await retried).request().postDataJSON(), decision)
  await page.getByRole('dialog', { name: '选择本项目演员' }).waitFor({ state: 'hidden' })
  await button(page, '默认演员 · 未选角').waitFor()
  await assert.rejects(read(cast, { ...decision, actor_id: a.id }, 'PUT'), /409/)
  assert.equal((await read(role)).default_actor_id, null)
  console.log({ id, role, file, member: member.id })
  const looks = role + '/looks'
  const uploadLook = await page.request.post(looks + '/uploads', {
    multipart: { file: { name: 'night.png', mimeType: 'image/png', buffer } },
  })
  const batch = { request_id: crypto.randomUUID(), name: '夜班', images: [
    { upload_id: (await uploadLook.json()).data, view_angle: 'FRONT' },
  ] }
  const confirm = looks + '/confirm-uploads'
  await rename(media, media + '-away')
  try {
    await assert.rejects(read(confirm, batch), /409/)
    assert.deepEqual(await read(looks), [])
  } finally {
    await rename(media + '-away', media)
  }
  const lost = await page.request.post(confirm, { data: batch })
  assert.ok(lost.ok(), String(lost.status()))
  await lost.dispose()
  const look = await read(confirm, batch)
  assert.deepEqual(await read(looks), [look])
  assert.equal(look.images.length, 1)
  const original = studio + '/files/' + look.images[0].file_id
  assert.deepEqual(await (await other.request.get(original + '/download')).body(), buffer)
  await assert.rejects(read(images, { ...link, file_id: look.images[0].file_id }), /409/)
  await assert.rejects(read(confirm, { ...batch, name: '更改' }), /409/)
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  for (const [path, body, method] of [[actors, creation], [images, link], [cast, decision, 'PUT'], [confirm, batch]]) {
    await assert.rejects(read(path, body, method), /403/)
  }
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(url + '?tab=actors')
  await button(page, b.name).click()
  await button(page, '预览侧面图片 ' + member.id).click()
  await button(page, '查看多角度图片').click()
  await button(page, '移除档案照 ' + member.id).click()
  const removed = page.waitForResponse(r => r.request().method() === 'DELETE')
  await button(page, '确认移除').click()
  assert.equal((await removed).status(), 200)
  await assert.rejects(read(images, link), /409/)
  assert.deepEqual(await photos(), [])
  assert.equal((await read(file)).usage_count, 0)
  await page.goto(url + '?tab=actors')
  await page.getByRole('button', { name: b.name + '更多操作' }).click()
  await page.getByRole('menuitem', { name: '删除项目对象' }).click()
  const deletion = page.waitForResponse(r => r.url().includes(b.id + '?review=') && r.request().method() === 'DELETE')
  await page.getByRole('dialog').getByRole('button', { name: '删除项目对象' }).click()
  assert.equal((await deletion).status(), 200)
  await assert.rejects(read(actors, creation), /404/)
  const next = { ...creation, id: crypto.randomUUID() }
  const [replacement, concurrent] = await Promise.all([send(actors, next), read(actors, next)])
  assert.equal(replacement.id, concurrent.id)
  assert.notEqual(replacement.id, b.id)
  assert.deepEqual((await read(actors + '?project_id=' + id)).items.map(row => row.id).sort(), [a.id, replacement.id].sort())
  await open(other, '未选角')
  assert.deepEqual(await read(looks), [look])
  assert.deepEqual(await read(tasks), before)
} finally {
  await cleanup()
}
