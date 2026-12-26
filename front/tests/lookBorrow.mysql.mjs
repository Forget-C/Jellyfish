import { selectImage, assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a33-', port: 15133, apiPort: 18133,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
  })
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks'
  // 在进入应用前生成可从颜色、编号和宽度区分的合成图。
  await page.setContent('<body style="margin:0">' + ['coral', 'cyan', 'lime', 'gold', 'pink'].map((color, i) =>
    '<div style="height:100px;background:' + color + '">' + (i + 1) + '</div>').join('') + '</body>')
  const files = await Promise.all([80, 90, 100, 110, 120].map(async (width, index) => ({
    name: width + '.png', mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: index * 100, width, height: 100 } }),
  })))
  const upload = async (file, status = 200) => {
    const response = await page.request.post(url + '/uploads', { multipart: { file } })
    assert.equal(response.status(), status, await response.text())
    return (await response.json()).data
  }
  const ids = []
  for (const file of files) ids.push(await upload(file))
  const create = (name, images) => send(url + '/confirm-uploads', {
    name, request_id: crypto.randomUUID(), images,
  })
  const [a, b, c, d, e] = ids
  const front = upload_id => ({ upload_id, view_angle: 'FRONT' })
  const saved = await create('工装', [front(a), front(b), front(c), { upload_id: d, view_angle: 'LEFT' }])
  const other = await create('晚宴', [{ upload_id: e, view_angle: 'BACK' }])
  const base = url + '/' + saved.id
  const roles = studio + '/entities/character'
  const newRole = (name, project_id = project.id) => send(roles, { id: crypto.randomUUID(), project_id, name })
  const target = await newRole('叶青')
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '周宁',
  })
  const targetUrl = roles + '/' + target.id
  await assignActor(send, targetUrl, actor.id)
  const path = role => roles + '/' + role.id + '/looks/borrowed'
  const file = saved.images.find(i => i.id === d).file_id
  const body = { source_character_id: role.id, look_id: saved.id, image_id: d, file_id: file, purpose: '袖口细节' }
  const borrow = async (to, data, status) => {
    const response = await page.request.post(path(to), { data })
    assert.equal(response.status(), status, await response.text())
  }
  await borrow(target, body, 200)
  const location = await send(studio + '/files/' + file)
  assert.equal(location.usage_status, 'in_use')
  assert.equal(location.usage_count, 2)
  assert.deepEqual(location.asset_locations.map(row =>
    [row.asset_id, row.look_id, row.look_image_id, row.view_angle, row.borrowed]),
  [[role.id, saved.id, d, 'LEFT', false], [target.id, saved.id, d, 'LEFT', true]])
  const linked = await device({ viewport: { width: 1440, height: 900 } })
  await linked.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await linked.goto(origin + '/projects/' + project.id + '?tab=files')
  await linked.getByRole('button', { name: '预览' + location.name, exact: true }).click()
  for (const label of [/林渡.*定妆照.*工装.*侧面/, /叶青.*借用定妆照.*工装.*侧面.*袖口细节/]) {
    const [detail] = await Promise.all([linked.waitForEvent('popup'), linked.getByRole('link', { name: label }).click()])
    await detail.getByText('文件定位', { exact: true }).waitFor({ timeout: 10000 })
    assert.equal(new URL(detail.url()).searchParams.get('member'), d)
    await detail.close()
  }
  await linked.close()
  const [reference] = await send(path(target))
  assert.deepEqual(reference, { ...body, character_id: target.id, source_name: '林渡', look_name: '工装', borrowed_source_name: '林渡', borrowed_look_name: '工装', view_angle: 'LEFT' })
  assert.deepEqual(await send(roles + '/' + target.id + '/looks'), [])
  await send(controls, { subject: ['default', 'member'], read_only: true })
  assert.deepEqual(await send(path(target)), [reference])
  assert.equal((await page.request.put(path(target) + '/' + d, { data: { ...body, purpose: '越权', expected_purpose: body.purpose } })).status(), 403)
  assert.equal((await page.request.patch(base, { data: { name: '借用方误改', expected: { name: saved.name } } })).status(), 403)
  assert.deepEqual((await send(url)).find(item => item.id === saved.id), saved)
  await send(controls, { subject: ['default', 'admin'] })
  await borrow(target, body, 200)
  await borrow(target, { ...body, purpose: ' ' }, 422)
  await borrow(target, { ...body, look_id: other.id }, 409)
  await borrow(target, { ...body, file_id: other.images[0].file_id }, 409)
  const elsewhere = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  await borrow(await newRole('叶青', elsewhere.id), body, 400)
  await editLook(send, base, { name: '旧工装' })
  await selectImage(send, base, b, 'primary')
  await send(base + '/uploads', { images: [front(await upload(files[4]))] })
  assert.deepEqual(await send(path(target)), [{ ...reference, look_name: '旧工装' }])
  assert.equal((await send(targetUrl)).default_actor_id, actor.id)
  assert.equal((await send(targetUrl)).project_id, project.id)
  assert.equal((await page.request.patch(targetUrl + '/looks/' + saved.id, { data: { name: '冒用', expected: { name: saved.name } } })).status(), 404)
  const member = base + '/images/' + d
  // 来源成员不支持就地覆写，连同借用关系一起重读确认。
  assert.equal((await page.request.patch(member, { data: { file_id: other.images[0].file_id } })).status(), 405)
  assert.equal((await send(path(target)))[0].file_id, file)
  const blocked = await page.request.delete(member)
  assert.equal(blocked.status(), 409)
  assert.match(await blocked.text(), /叶青.*袖口细节/)
  const current = async () => (await send(url)).find(item => item.id === saved.id)
  const before = await current()
  const remove = data => page.request.post(base + '/remove', { data })
  const inUse = await remove(before)
  assert.equal(inUse.status(), 409)
  assert.match(await inUse.text(), /叶青.*袖口细节/)
  assert.deepEqual(await current(), before)
  const replace = data => page.request.put(path(target) + '/' + d, { data: { expected_purpose: body.purpose, ...data } })
  assert.equal((await replace({ ...body, purpose: '外套剪裁' })).status(), 200)
  assert.deepEqual(await send(path(target)), [{ ...reference, look_name: '旧工装', purpose: '外套剪裁' }])
  const uses = (await send(studio + '/files/' + file)).asset_locations
  assert.equal(uses.find(row => row.borrowed).borrowed_purpose, '外套剪裁')
  assert.equal((await replace({ ...body, purpose: '旧窗口' })).status(), 409)
  assert.equal((await replace({ ...body, expected_purpose: '外套剪裁' })).status(), 200)
  const replacement = { ...body, image_id: a, file_id: saved.images.find(i => i.id === a).file_id }
  assert.equal((await replace({ ...replacement, file_id: file })).status(), 409)
  assert.deepEqual(await send(path(target)), [{ ...reference, look_name: '旧工装' }])
  const fileUrl = studio + '/files/' + file
  assert.equal((await page.request.delete(fileUrl)).status(), 409)
  assert.equal((await page.request.delete(roles + '/' + target.id)).status(), 409)
  const third = await newRole('秦风')
  await borrow(third, body, 200)
  assert.equal((await replace(replacement)).status(), 200)
  assert.equal((await send(path(target)))[0].file_id, replacement.file_id)
  assert.equal((await replace(replacement)).status(), 409)
  assert.equal((await page.request.delete(path(target) + '/' + a)).status(), 200)
  assert.deepEqual(await send(path(target)), [])
  assert.equal((await page.request.delete(member)).status(), 409)
  assert.equal((await send(path(third)))[0].file_id, file)
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), files[3].buffer)
  const enter = async browserPage => {
    await browserPage.goto(origin + '/projects/' + project.id + '?tab=roles')
    const button = name => browserPage.getByRole('button', { name, exact: true })
    await button('叶青').click()
    await button('定妆照').click()
    return button
  }
  const button = await enter(page)
  await button('借用定妆图片').click({ timeout: 4000 })
  await page.getByRole('dialog').getByRole('button', { name: '林渡', exact: true }).click()
  await page.getByRole('button', { name: /^旧工装 · 侧面 #/ }).click()
  await page.getByLabel('借用用途').fill('袖口细节')
  assert.deepEqual(await send(path(target)), [])
  assert.equal((await send(fileUrl)).usage_count, 2)
  await page.getByText('保存为长期参考', { exact: true }).waitFor()
  await page.getByText(file, { exact: false }).first().waitFor()
  const picture = page.locator('img').filter({ visible: true }).and(page.locator('img[src*="' + file + '"]')).first()
  assert.equal(await picture.evaluate(async img => { await img.decode(); return img.naturalWidth }), 110)
  await button('确认借用').click()
  await button('解除借用').waitFor()
  const next = await device({ viewport: { width: 1440, height: 900 } })
  const nextButton = await enter(next)
  await next.getByText('林渡 · 旧工装 · 侧面').waitFor()
  await next.getByText('袖口细节').waitFor()
  assert.deepEqual(await storyboardRequests(next).send(path(target)), [{ ...reference, look_name: '旧工装', borrowed_look_name: '旧工装' }])
  await nextButton('修改用途').click()
  await next.getByLabel('借用用途').fill('版型')
  await nextButton('保存借用用途').click()
  await next.getByText('版型', { exact: true }).waitFor()
  const revised = await send(path(target))
  assert.deepEqual(revised, [{ ...reference, look_name: '旧工装', borrowed_look_name: '旧工装', purpose: '版型' }])
  assert.equal((await send(fileUrl)).asset_locations.find(row => row.asset_id === target.id).borrowed_purpose, '版型')
  assert.deepEqual(await current(), before)
  assert.deepEqual(await send(targetUrl + '/looks'), [])
  assert.deepEqual((await send(targetUrl)).references, [])
  assert.equal((await send(entity)).default_actor_id, null)
  await nextButton('替换借图').click({ timeout: 4000 })
  await next.getByRole('dialog').getByRole('button', { name: '林渡', exact: true }).click()
  await next.getByRole('button', { name: /^晚宴 · .* #/ }).click()
  await nextButton('确认替换').click()
  await next.getByText(/林渡 · 晚宴 ·/).waitFor()
  assert.equal((await send(path(target)))[0].file_id, other.images[0].file_id)
  assert.equal((await send(path(third)))[0].file_id, file)
  await nextButton('解除借用').click()
  await nextButton('确认解除').click()
  await nextButton('解除借用').waitFor({ state: 'hidden' })
  assert.deepEqual(await send(path(target)), [])
  assert.deepEqual((await send(studio + '/files/' + other.images[0].file_id)).asset_locations.map(row => row.asset_id), [role.id])
  assert.equal((await send(path(third)))[0].purpose, '袖口细节')
  assert.equal((await page.request.delete(path(third) + '/' + d)).status(), 200)
  assert.equal((await page.request.delete(member)).status(), 200)
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), files[3].buffer)
  assert.equal((await send(fileUrl)).usage_status, 'unused')
  const removeProject = fileUrl + '/projects/' + project.id + '?request_id=' + crypto.randomUUID()
  assert.equal((await page.request.delete(removeProject)).status(), 200)
  assert.equal((await page.request.delete(removeProject)).status(), 200)
  assert.deepEqual((await send(fileUrl)).projects, {})
  assert.equal((await send(targetUrl)).default_actor_id, actor.id)
  assert.equal((await remove(before)).status(), 409)
  const remaining = await current()
  assert.equal(remaining.images.length, 4)
  assert.equal(remaining.images.find(i => i.is_primary).id, b)
  assert.equal(remaining.images.filter(i => i.is_view_default).length, 1)
  const derived = await send(base + '/derive', {
    name: '夜班', request_id: crypto.randomUUID(), images: [{ image_id: a, file_id: replacement.file_id }],
  })
  await editLook(send, base, { references: [{ file_id: other.images[0].file_id, role: 'identity' }] })
  const last = url + '/' + other.id + '/images/' + e
  assert.equal((await page.request.delete(last, { data: other })).status(), 409)
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('定妆照').click()
  const suit = page.locator('button[aria-pressed]').getByText('旧工装', { exact: true })
  await suit.click()
  await button('移除整套').click({ timeout: 4000 })
  await button('取消').click()
  assert.equal((await current()).images.length, 4)
  await button('移除整套').click()
  const removed = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/' + saved.id + '/remove'))
  await button('确认移除整套').click()
  assert.equal((await removed).status(), 200, await (await removed).text())
  await suit.waitFor({ state: 'hidden' })
  assert.deepEqual((await send(url)).find(item => item.id === derived.id), derived)
  assert.deepEqual((await send(url)).find(item => item.id === other.id), other)
  assert.equal((await page.request.delete(last, { data: other })).status(), 200)
  assert.deepEqual(await send(url), [derived])
  assert.equal((await send(studio + '/files/' + replacement.file_id)).usages
    .filter(item => item.usage_kind === 'character_look').length, 1)
  const pending = await send(url + '/prepare', { name: '旧工装', request_id: crypto.randomUUID() })
  await borrow(target, body, 409)
  assert.equal((await page.request.post(url + '/' + pending.id + '/remove', { data: pending })).status(), 200)
  assert.deepEqual(await send(url + '?include_pending=true'), [derived])
  assert.deepEqual(await (await page.request.get(studio + '/files/' + replacement.file_id + '/download')).body(), files[0].buffer)
  console.log({ project: project.id, reference })
} finally {
  await cleanup()
}
