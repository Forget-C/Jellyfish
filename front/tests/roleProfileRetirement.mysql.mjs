import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t35-', port: 28135, apiPort: 29135, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project_id = 'canvas-project'
  const roles = studio + '/entities/character'
  const historical = roles + '/object-browser-character'
  const created = await send(roles, { id: crypto.randomUUID(), name: '林渡', project_id, description: '船长' })
  const role = roles + '/' + created.id
  const gallery = historical + '/images'
  const before = await send(gallery)
  const [legacy] = before.items
  const reject = async (url, method, data) => {
    const response = await page.request.fetch(url, { method, data })
    assert.equal(response.status(), 409, await response.text())
    assert.match(await response.text(), /演员.*参考.*定妆照/)
  }
  await reject(gallery, 'POST', { view_angle: 'FRONT' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const actorPath = actors + '/' + actor.id
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const open = async () => {
    await page.goto(origin + '/projects/' + project_id + '?tab=roles')
    await click('林渡')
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
  const blue = picture('blue'), red = picture('red'), green = picture('green')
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
  await click('返回档案照')
  await click('选择参考服装')
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  await page.locator('.resource-reference-page input[type=file]').setInputFiles(green)
  const reference = (await (await upload).json()).data.id
  await save('保存长期参考')
  await click('默认演员 · 未选角')
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  await click('保存选角')
  await click('管理江涛的档案照')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('上传档案照')])
  await chooser.setFiles(red)
  await page.getByText('正面', { exact: true }).last().click()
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
  ])
  const saved = await snapshot()
  assert.deepEqual(saved[1], before)
  assert.equal(saved[0].description, '青年船长')
  assert.equal(saved[0].default_actor_id, actor.id)
  assert.equal(saved[0].references[0].file_id, reference)
  await reject(gallery.replace('/character/', '/Character/'), 'POST', { file_id: photo.file_id, view_angle: 'LEFT' })
  for (const patch of [{ file_id: image.file_id }, { is_primary: true }, { is_view_default: true }, { view_angle: 'LEFT' }]) {
    await reject(gallery + '/' + legacy.id, 'PATCH', patch)
  }
  await reject(gallery + '/' + legacy.id, 'DELETE')
  await reject(role + '/profile-images', 'POST', { source, view_angle: 'FRONT' })
  await reject(role + '/profile-images', 'POST', { source: {
    role: 'identity', source_kind: 'actor', source_id: actor.id, source_image_id: photo.id,
    view_angle: 'FRONT', file_id: photo.file_id,
  }, view_angle: 'FRONT' })
  await open()
  await button('管理江涛的档案照').waitFor()
  assert.equal(await text.inputValue(), '青年船长')
  assert.equal(await button('生成图片').count(), 0)
  assert.equal(await button('从参考图补选').count(), 0)
  await click('定妆照')
  await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
  assert.equal(await button('补入档案照').count(), 0)
  assert.deepEqual(await snapshot(), saved)
  for (const [id, bytes] of originals) assert.deepEqual(await download(id), bytes)
} finally { await cleanup() }
