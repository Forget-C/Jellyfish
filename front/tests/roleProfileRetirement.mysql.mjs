import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t35-', port: 28135, apiPort: 29135, env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id: project_id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const roles = studio + '/entities/character'
  const historical = roles + '/object-browser-character'
  const gallery = historical + '/images'
  const before = await send(gallery)
  const [legacy] = before.items
  const reject = async (url, method, data, client = page.request) => {
    const response = await client.fetch(url, { method, data })
    assert.equal(response.status(), 409, await response.text())
    assert.match(await response.text(), /演员.*参考.*定妆照/)
  }
  await reject(gallery, 'POST', { view_angle: 'FRONT' })
  const actors = studio + '/entities/actor'
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const open = async (name = '林渡', project = project_id) => {
    await page.goto(origin + '/projects/' + project + '?tab=roles')
    await click(name)
  }
  const picture = color => ({
    name: color + '.png', mimeType: 'image/png',
    buffer: execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64',
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']),
  })
  const file = id => studio + '/files/' + id
  const download = async id => {
    const response = await page.request.get(file(id) + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  const legacyBytes = await download(legacy.file_id)
  // 复现 chapterDelivery 带图分支的原请求，拒绝后仍能读回同一成员与原件。
  assert.equal(legacy.file_id, 'object-browser-image')
  await reject(gallery + '/' + legacy.id, 'PATCH', { file_id: 'costume-image' })
  assert.deepEqual(await send(gallery), before)
  assert.deepEqual(await download(legacy.file_id), legacyBytes)
  await open('已有角色', 'canvas-project')
  await click('查看多角度图片')
  await page.getByRole('dialog').getByText('主图', { exact: true }).waitFor()
  assert.match(await page.getByRole('dialog').last().innerText(), /停写.*演员.*参考.*定妆照/)
  assert.equal(await page.getByRole('button', { name: /局部修改|设为主图|设为正面默认/ }).count(), 0)
  assert.deepEqual(await send(gallery), before)
  const blue = picture('blue'), red = picture('red'), green = picture('green')
  await page.goto(origin + '/projects/' + project_id + '?tab=roles')
  await click('新建制作角色')
  await page.getByText('角色档案照已停写，请前往演员详情维护档案照。').waitFor()
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('林渡')
  const creation = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await click('保存设定')
  const response = await creation
  assert.ok(response.ok(), await response.text())
  const created = (await response.json()).data
  const role = roles + '/' + created.id
  await open()
  await button('默认演员 · 未选角').waitFor()
  const text = page.getByRole('textbox', { name: '角色设定', exact: true })
  await text.fill('青年船长')
  const save = async name => {
    const receipt = page.waitForResponse(r => r.url().endsWith(new URL(role).pathname) && r.request().method() === 'PATCH')
    await click(name)
    const response = await receipt
    assert.ok(response.ok(), await response.text())
  }
  await save('保存设定')
  await click('定妆照')
  await click('新建定妆照')
  await page.getByRole('textbox', { name: '套名' }).fill('工装')
  await page.getByLabel('上传图片', { exact: true }).setInputFiles(blue)
  await page.getByText('待上传', { exact: true }).waitFor()
  await click('保存定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  await open()
  await button('默认演员 · 未选角').waitFor()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="角色设定"]')?.value === '青年船长')
  assert.equal(await text.inputValue(), '青年船长')
  assert.deepEqual((await send(actors + '?project_id=' + project_id)).items, [])
  assert.deepEqual((await send(role + '/images')).items, [])
  await click('定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  await click('生成定妆照')
  await button('本次演员 · 未选角').waitFor()
  await button('取消').last().click()
  await open()
  await click('选择参考服装')
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  await page.locator('.resource-reference-page input[type=file]').setInputFiles(green)
  const reference = (await (await upload).json()).data.id
  await save('保存长期参考')
  const actor = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const actorPath = actors + '/' + actor.id
  await open()
  await click('默认演员 · 未选角')
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await click('保存选角')
  await click('管理江涛的档案照')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('上传档案照')])
  await chooser.setFiles(red)
  await page.getByRole('radio', { name: '正面', exact: true }).check()
  const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
  await click('确认加入档案')
  const photo = (await (await confirmed).json()).data
  await button('预览正面图片 ' + photo.id).waitFor()
  const [look] = await send(role + '/looks')
  const [image] = look.images
  const source = { look_id: look.id, image_id: image.id, file_id: image.file_id }
  const originals = [[legacy.file_id, legacyBytes], [image.file_id, blue.buffer], [reference, green.buffer], [photo.file_id, red.buffer]]
  const snapshot = () => Promise.all([
    send(role), send(gallery), send(role + '/images'), send(role + '/looks'), send(actorPath + '/images'),
    send(actors + '?project_id=' + project_id), ...originals.map(([id]) => send(file(id))),
    send(historical), send(historical + '/looks'), send(actorPath),
    ...[project_id, 'canvas-project'].flatMap(project => [
      send(studio + '/files?project_id=' + project), send(api + '/api/v1/film/tasks?project_id=' + project),
    ]),
  ])
  await send(controls, { subject: ['default', 'admin'] })
  const saved = await snapshot()
  assert.deepEqual(saved[1], before)
  assert.deepEqual(saved[2].items, [])
  assert.equal(saved[5].items.length, 1)
  assert.ok(saved[7].asset_locations.some(row => row.look_id === look.id && row.look_image_id === image.id))
  assert.ok(saved[8].asset_locations.some(row => row.asset_id === created.id))
  assert.ok(saved[9].asset_locations.some(row => row.asset_id === actor.id))
  assert.equal(saved[0].description, '青年船长')
  assert.equal((await send(actorPath)).description || '', '')
  assert.equal(saved[0].default_actor_id, actor.id)
  assert.equal(saved[0].references[0].file_id, reference)
  for (const [target, file_id] of [[historical, 'costume-image'], [role, photo.file_id]]) {
    await reject(target + '/images', 'POST', { file_id, view_angle: 'LEFT' })
    await reject(target + '/images', 'POST', { view_angle: 'FRONT' })
    await reject(target + '/profile-images', 'POST', { source, view_angle: 'FRONT' })
    const mixed = target.replace('/character/', '/ChArAcTeR/') + '/images'
    await reject(mixed, 'POST', { file_id, view_angle: 'LEFT' })
    // 无图角色也重放已知成员编号，不能跨角色改写。
    await reject(mixed + '/' + legacy.id, 'PATCH', { file_id })
    await reject(mixed + '/' + legacy.id, 'DELETE')
  }
  for (const patch of [{ file_id: image.file_id }, { is_primary: true }, { is_view_default: true }, { view_angle: 'LEFT' }]) {
    await reject(gallery + '/' + legacy.id, 'PATCH', patch)
  }
  await reject(gallery + '/' + legacy.id, 'DELETE')
  const choice = { source, view_angle: 'FRONT' }
  const other = await device({})
  const replay = () => reject(role + '/profile-images', 'POST', choice, other.request)
  await Promise.all([reject(role + '/profile-images', 'POST', choice), replay()])
  await replay()
  await reject(role + '/profile-images', 'POST', { source: {
    role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: photo.id,
    view_angle: 'FRONT', file_id: photo.file_id,
  }, view_angle: 'FRONT' })
  await open()
  await button('管理江涛的档案照').waitFor()
  const thumbnail = page.getByRole('img', { name: '江涛', exact: true }).first()
  await thumbnail.waitFor()
  assert.ok((await thumbnail.getAttribute('src')).includes(photo.file_id))
  assert.equal(await text.inputValue(), '青年船长')
  assert.equal(await button('生成图片').count(), 0)
  assert.equal(await button('从参考图补选').count(), 0)
  await click('定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  assert.equal(await button('补入档案照').count(), 0)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project_id, 'canvas-project'] })
  for (const [url, data] of [[role + '/profile-images', choice], [gallery, { file_id: photo.file_id }]]) {
    const denied = await page.request.post(url, { data })
    assert.ok([403, 404].includes(denied.status()), await denied.text())
  }
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await snapshot(), saved)
  for (const [id, bytes] of originals) assert.deepEqual(await download(id), bytes)
} finally { await cleanup() }
