import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = "1"
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a1_t15-', port: 28115, apiPort: 29115,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const tasks = await send(api + '/api/v1/film/tasks')
  const entities = studio + '/entities/'
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const create = async (kind, name, project_id = id) => {
    const item = await send(entities + kind, {
      id: crypto.randomUUID(), name, project_id,
      ...(kind === 'actor' ? { facial_features: '高鼻梁' } : { description: '青年' }),
    })
    return entities + kind + '/' + item.id
  }
  const originals = new Map()
  const add = async (url, color, view_angle, project_id = id) => {
    const png = await page.evaluate(color => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL().split(',')[1]
    }, color)
    const response = await page.request.post(studio + '/files/upload', { multipart: {
      ...(project_id ? { project_id } : {}),
      file: { name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
    } })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    originals.set(file_id, Buffer.from(png, 'base64'))
    return send(url + '/images', { file_id, view_angle })
  }
  const library = await create('actor', '江涛', null)
  const libId = (await send(library)).id
  const main = await add(library, 'purple', 'FRONT', null)
  const photo = await add(library, 'green', 'FRONT', null)
  const actorId = (await send(await create('actor', '江涛'))).id
  const list = async kind => (await send(entities + kind + '?project_id=' + id)).items
  const roles = origin + '/projects/' + id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const reference = { role: 'identity', source_kind: 'actor', source_id: libId,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }
  assert.ok(!photo.is_primary && !photo.is_view_default)
  const otherId = await project()
  const other = await create('actor', '江涛', otherId)
  const foreign = await add(other, 'blue', 'FRONT', otherId)
  await send(library, { expected_references: [], references: [{ file_id: main.file_id, role: 'style' }] }, 'PATCH')
  const libraryBefore = await send(library)
  const sourceBefore = await send(library + '/images')
  const ownership = (await send(studio + '/files/' + photo.file_id)).usages
  const url = await create('character', '林渡')
  const open = async () => {
    await page.goto(roles)
    await button('林渡').click()
    await button('选择参考主体').waitFor({ timeout: 6000 })
  }
  const file = id => studio + '/files/' + id
  const locations = async fileId => (await send(file(fileId))).asset_locations.map(row =>
    [row.kind, row.project_id, row.asset_id, row.image_id, row.reference_role, row.source_image_id])
  const check = async references => {
    const role = await send(url)
    assert.equal(role.default_actor_id, null)
    assert.equal(role.description, '青年')
    assert.deepEqual(role.references, references)
    assert.deepEqual((await send(url + '/images')).items, [])
    assert.deepEqual((await list('actor')).map(item => item.id), [actorId])
    assert.deepEqual((await send(file(photo.file_id))).usages, ownership)
    const expected = [['actor', null, libId, photo.id, null, null]]
    if (references.length) expected.push(['character', id, role.id, null, 'identity', photo.id])
    assert.deepEqual(await locations(photo.file_id), expected)
    for (const ref of references.filter(item => item.role === 'costume')) {
      assert.deepEqual(await locations(ref.file_id), [['character', id, role.id, null, 'costume', null]])
    }
  }
  await open()
  await check([])
  page.setDefaultTimeout(7500)
  const select = async () => {
    await button('选择参考主体').click()
    await button('选择参考资源 江涛').click()
    const tile = page.locator('.reference-picture').filter({ has: page.locator('img[src*="' + photo.file_id + '"]') })
    await tile.locator('.ant-image').click()
    await page.locator('.ant-image-preview-img').waitFor()
    await page.keyboard.press('Escape')
    await tile.getByRole('button', { name: '正面 #' + photo.id }).click()
  }
  const save = async () => {
    const result = page.waitForResponse(r => r.url().endsWith(new URL(url).pathname) && r.request().method() === 'PATCH')
    await button('保存长期参考').click()
    const response = await result
    assert.ok(response.ok(), await response.text())
    await button('保存长期参考').waitFor({ state: 'hidden' })
  }
  await select()
  await button('返回表单').click()
  await check([])
  await open()
  const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
  await draft.fill('尚未保存的设定')
  await select()
  await save()
  await check([reference])
  assert.equal(await draft.inputValue(), '尚未保存的设定')
  await button('选择参考服装').click()
  await button('上传参考图').waitFor()
  const upload = page.waitForResponse(r => r.url().includes('/files/upload'))
  const buffer = originals.get(main.file_id)
  await page.locator('.resource-reference-page input[type=file]').setInputFiles({ name: 'purple.png', mimeType: 'image/png', buffer })
  const uploaded = (await (await upload).json()).data.id
  const costume = { role: 'costume', file_id: uploaded, source_kind: null, source_id: null, source_image_id: null, view_angle: null }
  await save()
  await draft.fill('青年')
  await open()
  await check([reference, costume])
  for (const id of [photo.file_id, uploaded]) {
    await page.locator('section img[src*="' + id + '"]').first().waitFor()
    assert.deepEqual(await (await page.request.get(file(id) + '/download')).body(), originals.get(id) ?? buffer)
    console.log(id, await locations(id))
  }
  const preview = async references => (await send(studio + '/generation-prompts/assets/draft/render', {
    asset_type: 'character', view_angle: 'FRONT', model_id: 'story-image-model', references,
    resource: { id: (await send(url)).id, project_id: id, name: '林渡', description: '青年', references: [reference, costume] },
  })).recommended_media.references
  assert.deepEqual(await preview(), [])
  assert.deepEqual((await preview([reference])).map(item => item.file_id), [photo.file_id])
  for (const invalid of [
    { ...reference, source_id: (await send(other)).id, file_id: foreign.file_id, source_image_id: foreign.id },
    { ...reference, source_image_id: main.id },
    { ...reference, view_angle: 'LEFT' },
  ]) {
    await assert.rejects(send(url, { expected_references: [reference, costume], references: [invalid] }, 'PATCH'), /^AssertionError.*400/)
    await check([reference, costume])
  }
  const protectedPhotoPath = library + '/images/' + photo.id
  const photoReview = await send(protectedPhotoPath + '/removal')
  await assert.rejects(send(protectedPhotoPath + '?review=' + photoReview.review, undefined, 'DELETE'), /^AssertionError.*409/)
  await assert.rejects(send(file(uploaded), undefined, 'DELETE'), /^AssertionError.*409/)
  for (const purpose of ['服装', '主体']) {
    await button('选择参考' + purpose).click()
    await button('查看已选').click()
    await button('移除').click()
    await save()
    await open()
    await check(purpose === '服装' ? [reference] : [])
    assert.deepEqual(await (await page.request.get(file(uploaded) + '/download')).body(), buffer)
    assert.equal((await send(file(uploaded))).usage_count, 0)
  }
  assert.deepEqual(await (await page.request.get(file(photo.file_id) + '/download')).body(), originals.get(photo.file_id))
  assert.deepEqual(await send(library), libraryBefore)
  assert.deepEqual(await send(library + '/images'), sourceBefore)
  assert.deepEqual(await send(api + '/api/v1/film/tasks'), tasks)
  console.log(id, reference, costume)
} finally {
  await cleanup()
}
