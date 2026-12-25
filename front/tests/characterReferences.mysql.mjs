import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a07-', port: 15107, apiPort: 18107,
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
  const actorId = (await send(await create('actor', '江涛'))).id
  const list = async kind => (await send(entities + kind + '?project_id=' + id)).items
  const roles = origin + '/projects/' + id + '?tab=roles'
  const button = name => page.getByRole('button', { name, exact: true })
  const reference = { role: 'identity', source_kind: 'actor', source_id: libId,
    source_image_id: photo.id, file_id: photo.file_id, view_angle: 'FRONT' }
  const side = await add(library, 'red', 'LEFT', null)
  const otherId = await project()
  const other = await create('actor', '江涛', otherId)
  const foreign = await add(other, 'blue', 'FRONT', otherId)
  for (const [name, cast] of [['林渡', null], ['林海', actorId]]) {
    const url = await create('character', name)
    if (cast) await assignActor(send, url, cast)
    await add(url, 'orange', 'BACK')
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
      await button('生成图片').click()
    }
    const choose = async () => {
      await button('添加参考图片').click()
      await page.getByRole('menuitem', { name: '选择参考主体' }).click()
      const source = button('选择参考资源 江涛')
      await source.click()
      await source.and(page.locator('[aria-pressed=true]')).waitFor()
      await button('查看已选').click()
      await page.locator('.reference-picture .ant-image').click()
      await page.locator('.ant-image-preview-img').waitFor()
      await page.keyboard.press('Escape')
      await check([])
      await button('应用参考').click()
      await page.locator('.asset-reference-item img[src*="' + photo.file_id + '"]').waitFor()
      await check([])
    }
    await send(library + '/images/' + photo.id, {
      is_primary: true, expected_choice: { file_id: photo.file_id, view_angle: photo.view_angle,
        primary: (await send(library + '/images')).items.find(m => m.is_primary).id },
    }, 'PATCH')
    await open()
    await choose()
    await button('取消').click()
    await open()
    await button('添加参考图片').waitFor()
    assert.equal(await page.locator('.asset-reference-item').count(), 0)
    await choose()
    await button('取消').click()
    const draft = page.getByRole('textbox', { name: '角色设定', exact: true })
    await draft.fill('尚未保存的设定')
    await button('生成图片').click()
    await button('保存长期参考').waitFor()
    const saved = page.waitForResponse(r => r.url().endsWith(new URL(url).pathname) && r.request().method() === 'PATCH')
    await button('保存长期参考').click()
    assert.ok((await saved).ok())
    await page.getByText('长期参考已保存', { exact: true }).waitFor()
    await check([reference])
    await button('取消').click()
    assert.equal(await draft.inputValue(), '尚未保存的设定')
    await draft.fill('青年')
    await send(library + '/images/' + side.id, {
      is_primary: true, expected_choice: { file_id: side.file_id, view_angle: side.view_angle,
        primary: (await send(library + '/images')).items.find(m => m.is_primary).id },
    }, 'PATCH')
    await open()
    await page.locator('.asset-reference-item img[src*="' + photo.file_id + '"]').waitFor()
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
  await button('新建制作角色').first().click()
  await page.getByRole('button', { name: /^从资产库导入/ }).click()
  const form = page.getByRole('dialog', { name: '从资产库导入', exact: true })
  await form.getByRole('button', { name: '选择江涛', exact: true }).click()
  await form.getByRole('textbox', { name: '名称', exact: true }).fill('借图建档')
  await form.getByRole('button', { name: '导入', exact: true }).click()
  await form.waitFor({ state: 'hidden' })
  await button('借图建档').click()
  await page.getByText('资产库导入', { exact: true }).waitFor()
  assert.ok(await page.getByRole('textbox', { name: '角色设定', exact: true }).isDisabled())
  const characters = await list('character')
  assert.equal(characters.length, 3)
  const copy = entities + 'character/' + characters.find(item => item.name === '借图建档').id
  const role = await send(copy)
  assert.equal(role.default_actor_id, null)
  assert.equal(role.source_kind, 'actor')
  assert.equal(role.source_id, libId)
  assert.ok(!role.facial_features && !role.description)
  const images = (await send(copy + '/images')).items
  assert.equal(images.length, 2)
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
  assert.deepEqual((await list('actor')).map(item => item.id), [actorId])
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ id, actorId, reference, copy: role.id, files: images.map(item => item.file_id) })
} finally {
  await cleanup()
}
