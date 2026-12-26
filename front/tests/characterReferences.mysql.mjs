import { reviewedPhotos } from './actorPhotoReview.mjs'
import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1' },
  prefix: 's05a2_t04-', port: 38404, apiPort: 39404,
})
try {
  const page = await device({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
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
    return send(url + '/images', { file_id: (await response.json()).data.id, view_angle })
  }
  const library = await create('actor', '江涛', null)
  const libId = (await send(library)).id
  const photo = await add(library, 'green', 'FRONT', null)
  const local = await create('actor', '江涛')
  const actorId = (await send(local)).id
  await add(local, 'yellow', 'FRONT')
  const localBefore = await send(local)
  const list = async kind => (await send(entities + kind + '?project_id=' + id)).items
  const roles = origin + '/projects/' + id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const reference = { role: 'identity', source_kind: 'actor', source_id: libId,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }
  const side = await add(library, 'red', 'LEFT', null)
  const otherId = await project()
  const other = await create('actor', '江涛', otherId)
  const foreign = await add(other, 'blue', 'FRONT', otherId)
  const file = studio + '/files/' + photo.file_id
  const originalBytes = await (await page.request.get(file + '/download')).body()
  const locations = async names => {
    const detail = await send(file)
    assert.equal(detail.usage_count, names.length + 1)
    assert.ok(detail.asset_locations.some(row => row.asset_id === libId && row.image_id === photo.id))
    const uses = detail.asset_locations.filter(row => row.reference_role === 'identity')
    assert.deepEqual(uses.map(row => row.asset_name).sort(), [...names].sort())
    assert.ok(uses.every(row => row.project_id === id && row.source_image_id === photo.id))
    assert.equal((await send(studio + '/files/' + side.file_id)).usage_count, 1)
  }
  const borrowers = []
  for (const [name, cast] of [['林渡', null], ['林海', actorId]]) {
    const url = await create('character', name)
    if (cast) await assignActor(send, url, cast)
    await assert.rejects(add(url, 'orange', 'BACK'), /^AssertionError.*409/)
    const original = await send(url + '/images')
    const check = async references => {
      assert.deepEqual((await list('actor')).map(item => item.id), [actorId])
      const role = await send(url)
      assert.equal(role.default_actor_id, cast)
      assert.deepEqual(await send(url + '/images'), original)
      assert.deepEqual(role.references, references)
      assert.equal(role.description, '青年')
      assert.deepEqual((await send(controls)).media_calls, [])
    }
    const open = async () => {
      await page.goto(roles)
      await button(name).click()
      await button('默认演员 · ' + (cast ? '江涛' : '未选角')).waitFor()
      await button('选择参考主体').waitFor()
    }
    const choose = async () => {
      await button('选择参考主体').click()
      await button('选择参考资源 江涛').click()
      const tile = page.locator('.reference-picture').filter({ has: page.locator('img[src*="' + photo.file_id + '"]') })
      await tile.locator('.ant-image').click()
      await page.locator('.ant-image-preview-img').waitFor()
      await page.keyboard.press('Escape')
      await tile.getByRole('button', { name: '正面 #' + photo.id }).click()
      await check([])
    }
    await send(library + '/images/' + photo.id, {
      is_primary: true, expected_choice: { file_id: photo.file_id, view_angle: photo.view_angle,
        primary: (await send(library + '/images')).items.find(m => m.is_primary).id },
    }, 'PATCH')
    const snapshot = () => Promise.all([send(library), list('actor'), list('character'), send(file)])
    const before = await snapshot()
    await open()
    await choose()
    await button('返回表单').click()
    await check([])
    assert.deepEqual(await snapshot(), before)
    await locations(borrowers)
    await open()
    const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
    await draft.fill('尚未保存的设定')
    await choose()
    await button('保存长期参考').waitFor()
    const saved = page.waitForResponse(r => r.url().endsWith(new URL(url).pathname) && r.request().method() === 'PATCH')
    await button('保存长期参考').click()
    assert.ok((await saved).ok())
    await button('保存长期参考').waitFor({ state: 'hidden' })
    borrowers.push(name)
    await locations(borrowers)
    await check([reference])
    const unrelated = await page.request.post(local + '/update-library-copy', { data: {
      request_id: crypto.randomUUID(), target_id: libId, expected_source: { hair: localBefore.hair },
      expected_target: { hair: (await send(library)).hair }, values: { hair: '未经授权的修改' },
    } })
    assert.equal(unrelated.status(), 409, await unrelated.text())
    assert.match(await unrelated.text(), /直接关联/)
    await check([reference])
    assert.equal(await draft.inputValue(), '尚未保存的设定')
    await draft.fill('青年')
    await send(library + '/images/' + side.id, {
      is_primary: true, expected_choice: { file_id: side.file_id, view_angle: side.view_angle,
        primary: (await send(library + '/images')).items.find(m => m.is_primary).id },
    }, 'PATCH')
    await open()
    await page.locator('section img[src*="' + photo.file_id + '"]').first().waitFor()
    await check([reference])
    const outside = { ...reference, source_id: (await send(other)).id, file_id: foreign.file_id, source_image_id: foreign.id }
    await assert.rejects(send(url, { expected_references: [reference], references: [outside] }, 'PATCH'), /^AssertionError.*400/)
    await check([reference])
  }
  const protectedPhotoPath = library + '/images/' + photo.id
  const photoReview = await send(protectedPhotoPath + '/removal')
  await assert.rejects(send(protectedPhotoPath + '?review=' + photoReview.review, undefined, 'DELETE'), /^AssertionError.*409/)
  await assert.rejects(send(library, undefined, 'DELETE'), /^AssertionError.*409/)
  await assert.rejects(send(studio + '/files/' + photo.file_id, undefined, 'DELETE'), /^AssertionError.*409/)
  await page.goto(roles)
  await button('林渡').click()
  await button('选择参考主体').click()
  await button('查看已选').click()
  await button('移除').click()
  await button('保存长期参考').click()
  await button('保存长期参考').waitFor({ state: 'hidden' })
  await locations(['林海'])
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), originalBytes)
  const characters = await list('character')
  const role = entities + 'character/' + characters.find(row => row.name === '林渡').id
  const second = entities + 'character/' + characters.find(row => row.name === '林海').id
  assert.deepEqual((await send(second)).references, [reference])
  assert.equal((await send(second)).default_actor_id, actorId)
  const borrow = ref => send(role, { expected_references: [], references: [ref] }, 'PATCH')
  await assert.rejects(assignActor(send, role, libId), /422/)
  assert.ok((await page.request.get(studio + '/files/' + foreign.file_id + '/download')).ok())
  await assert.rejects(borrow({ role: 'identity', file_id: foreign.file_id }), /403/)
  await send(controls, { unavailable_media_key: 'files/' + photo.file_id + '.png' })
  await assert.rejects(borrow(reference), /409/)
  await send(controls, { unavailable_media_key: '', subject: ['other', 'admin'] })
  const outsider = await create('actor', '隔离演员', null)
  const hidden = await add(outsider, 'purple', 'FRONT', null)
  await send(controls, { subject: ['default', 'admin'] })
  await assert.rejects(borrow({ role: 'identity', file_id: hidden.file_id }), /404/)
  assert.deepEqual((await send(role)).references, [])
  assert.equal((await send(role)).default_actor_id, null)
  await locations(['林海'])
  assert.deepEqual(await send(local), localBefore)
  await send(controls, { subject: ['default', 'member'], denied_actions: ['update'] })
  assert.ok((await page.request.get(file + '/download')).ok())
  await assert.rejects(borrow(reference), /403/)
  await send(controls, { subject: ['default', 'member'], denied_actions: [] })
  await borrow(reference)
  await assert.rejects(send(library, { name: '项目改名' }, 'PATCH'), /403/)
  assert.equal((await send(file)).usage_count, null)
  assert.deepEqual((await send(role)).references, [reference])
  await send(controls, { subject: ['default', 'admin'] })
  await locations(['林渡', '林海'])
  await send(controls, { subject: ['default', 'member'] })
  await send(role, { expected_references: [reference], references: [] }, 'PATCH')
  await send(controls, { subject: ['default', 'admin'] })
  await locations(['林海'])
  assert.equal((await send(library)).name, '江涛')
  assert.deepEqual(await send(local), localBefore)
  const source = { id: crypto.randomUUID(), project_id: id, source_id: libId, name: '借图建档' }
  const snapshot = () => Promise.all([send(role), send(local), send(library), send(library + '/images'),
    send(file), send(studio + '/files/' + side.file_id), list('actor'), list('character'), send(api + '/api/v1/film/tasks')])
  const replay = async () => {
    const before = await snapshot()
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(send(entities + 'character/image-source', source), /^AssertionError.*409/)
      await assert.rejects(send(entities + 'actor/image-source', source), /^AssertionError.*422/)
    }
    assert.deepEqual(await snapshot(), before)
  }
  await replay()
  assert.equal((await list('character')).length, 2)
  const reviewed = { ...source, id: crypto.randomUUID(), expected_profile_images: reviewedPhotos(await send(library + '/images')) }
  const imported = await send(entities + 'actor/image-source', reviewed)
  const copy = entities + 'actor/' + imported.id
  const actor = await send(copy)
  assert.equal(actor.source_kind, 'actor')
  assert.equal(actor.source_id, libId)
  assert.ok(!actor.facial_features && !actor.description)
  const images = (await send(copy + '/images')).items
  assert.equal(images.length, 2)
  const copiedFiles = () => Promise.all(images.map(image => send(studio + '/files/' + image.file_id)))
  const usages = await copiedFiles()
  await replay()
  assert.equal((await send(entities + 'actor/image-source', reviewed)).id, actor.id)
  assert.deepEqual(await send(copy), actor)
  assert.deepEqual((await send(copy + '/images')).items, images)
  assert.deepEqual(await copiedFiles(), usages)
  const download = async file => {
    const response = await page.request.get(studio + '/files/' + file + '/download')
    assert.ok(response.ok())
    return response.body()
  }
  for (const source of [photo, side]) {
    const image = images.find(item => item.view_angle === source.view_angle)
    assert.notEqual(image.file_id, source.file_id)
    assert.equal(image.is_primary, source === side)
    assert.deepEqual(await download(image.file_id), await download(source.file_id))
  }
  assert.deepEqual((await list('actor')).map(item => item.id).sort(), [actorId, actor.id].sort())
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ id, actorId, reference, copy: actor.id, files: images.map(item => item.file_id) })
} finally {
  await cleanup()
}
