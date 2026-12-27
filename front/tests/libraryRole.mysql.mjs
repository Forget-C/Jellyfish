import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a2_t16-', port: 38416, apiPort: 39416, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
    ...(kind === 'character' ? { description: name + '短发' } : {}),
  })
  const library = await create('actor', '青峰', null)
  const role = await create('character', '林风')
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('新建制作角色').click()
    await page.getByText('角色档案照已停写，请前往演员详情维护档案照。', { exact: true }).waitFor()
    await page.getByRole('button', { name: /^从演员选角/ }).click({ timeout: 4000 })
  }

  await page.setContent('<body style="background:teal;color:white;font-size:30px">青峰正面</body>')
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 240, height: 120 } })
  const upload = await page.request.post(studio + '/files/upload', {
    multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer } },
  })
  const file_id = (await upload.json()).data.id
  const photo = await send(entities + 'actor/' + library.id + '/images', { file_id, view_angle: 'FRONT' })
  const roles = entities + 'character'
  const old = { id: crypto.randomUUID(), project_id: id, source_id: library.id, name: '直接建角' }
  await assert.rejects(send(roles + '/image-source', old), /409 .*演员档案照/)
  const path = roles + '/' + role.id
  await assert.rejects(send(path + '/images', { file_id, view_angle: 'FRONT' }), /409|422/)
  const reference = { role: 'identity', source_kind: 'actor', source_id: library.id,
    source_image_id: photo.id, file_id, view_angle: 'FRONT' }
  await send(path, { expected_references: [], references: [reference] }, 'PATCH')
  assert.deepEqual((await send(path)).references, [reference])
  assert.equal((await send(path)).default_actor_id, null)
  await send(path, { expected_references: [reference], references: [] }, 'PATCH')
  const member = { id: photo.id, file_id, view_angle: 'FRONT', is_primary: true, is_view_default: true }
  const draft = { ...old, expected_actor_fields: {}, expected_profile_images: [member] }
  const importUrl = entities + 'actor/image-source'
  await assert.rejects(send(importUrl, { ...draft, expected_profile_images: [{ ...member, id: photo.id + 999 }] }), /409/)
  await assert.rejects(send(importUrl, { ...draft, project_id: crypto.randomUUID() }), /404/)
  const controls = api + '/test/runtime-controls'
  await send(controls, { subject: ['default', 'member'], denied_projects: [id] })
  await assert.rejects(send(importUrl, draft), /403/)
  await send(controls, { subject: ['default', 'admin'] })
  const count = async kind => (await send(entities + kind + '?project_id=' + id)).pagination.total
  assert.equal(await count('actor'), 0)
  assert.equal(await count('character'), 1)
  const imports = []
  page.on('request', r => { if (r.url().endsWith('/actor/image-source')) imports.push(r.postDataJSON()) })
  await open()
  const drawer = page.locator('.resource-selection-drawer')
  await drawer.getByText('资产库', { exact: true }).click()
  await button('选择青峰').click()
  await page.getByLabel('副本名称', { exact: true }).fill('青峰乙')
  await button('导入项目演员').click()
  const newRole = button('用此演员新建制作角色')
  await newRole.waitFor()
  const copy = imports[0]
  const profile = entities + 'actor/' + copy.id
  const images = (await send(profile + '/images')).items.filter(row => row.file_id)
  assert.equal(images.length, 1)
  assert.ok(images[0].is_primary && images[0].is_view_default)
  assert.notEqual(images[0].file_id, photo.file_id)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + images[0].file_id + '/download')).body(), buffer)
  await drawer.getByRole('button', { name: '返回', exact: true }).click()
  assert.equal((await send(path)).default_actor_id, null)
  const resume = async () => {
    await open()
    await button('选择青峰乙').click()
    await button('选用项目演员').click()
  }
  await resume()
  await button('选择林风').click()
  await button('核对选角').click()
  await button('保存选角').waitFor()
  const alternate = await create('actor', '李泉')
  await assignActor(send, path, alternate.id)
  await button('保存选角').click()
  await button('核对后保存').waitFor()
  assert.equal((await send(path)).default_actor_id, alternate.id)
  await button('核对后保存').click()
  await page.getByText('选角已保存').waitFor()
  assert.equal((await send(path)).default_actor_id, copy.id)
  await page.setViewportSize({ width: 390, height: 844 })
  await resume()
  assert.ok(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth))
  await newRole.click()
  await button('默认演员 · 青峰乙').waitFor()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('林雪')
  const saved = page.waitForResponse(r => r.url().endsWith('/entities/character') && r.request().method() === 'POST')
  await button('创建并选用').click()
  const created = (await (await saved).json()).data
  assert.equal((await send(roles + '/' + created.id)).default_actor_id, copy.id)
  for (const url of [path, roles + '/' + created.id]) {
    assert.equal((await send(url + '/images')).items.filter(row => row.file_id).length, 0)
  }
  assert.equal(imports.length, 1)
  assert.equal(await count('actor'), 2)
  assert.equal(await count('character'), 2)
  console.log({ actor: copy.id, role: role.id, created: created.id })
} finally {
  await cleanup()
}
