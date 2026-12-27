import { editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t26-ref-', port: 25266, apiPort: 25267,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const bytes = new Map()
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const role = entities + 'character/' + (await create('character', '林渡')).id
  const looks = role + '/looks'
  const picture = async (name, color) => {
    await page.setContent(`<body style="background:${color};font-size:40px">${name}</body>`)
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } }) }
  }
  const response = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: await picture('工装', 'gray'),
  } })
  assert.ok(response.ok(), await response.text())
  const look = (await response.json()).data
  const reference = async (source_kind, resource, color, view_angle = 'FRONT') => {
    const file = await picture(resource.name + view_angle, color)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    bytes.set(file_id, file.buffer)
    const member = await send(entities + source_kind + '/' + resource.id + '/images', { file_id, view_angle })
    return { file_id, role: source_kind === 'actor' ? 'identity' : source_kind,
      source_kind, source_id: resource.id, source_image_id: member.id, view_angle }
  }
  const actor = await create('actor', '江涛', null)
  const front = await reference('actor', actor, 'yellow')
  const left = await reference('actor', actor, 'cyan', 'LEFT')
  const coat = await reference('costume', await create('costume', '大衣'), 'orange')
  const glasses = await reference('prop', await create('prop', '眼镜'), 'lime')
  const bag = await reference('prop', await create('prop', '背包'), 'pink')
  await send(entities + 'prop/' + glasses.source_id, { references: [bag] }, 'PATCH')
  const resources = async kind => (await send(entities + kind + '?project_id=' + id)).items.map(item => item.id).sort()
  const expired = await reference('prop', await create('prop', '已移除'), 'black')
  const props = await resources('prop')
  const all = [front, left, coat, glasses, bag]
  const save = references => editLook(send, looks + '/' + look.id, { references, props: '红色发夹' })
  const read = async () => (await send(looks))[0]
  const missing = { unavailable_media_key: 'files/' + glasses.file_id + '.png' }
  await send(controls, missing)
  await assert.rejects(save(all), /409/)
  assert.deepEqual((await read()).references, [])
  await send(controls, { unavailable_media_key: null })
  const standalone = await page.request.post(studio + '/files/upload', {
    multipart: { project_id: id, file: await picture('独立参考', 'purple') },
  })
  const standaloneId = (await standalone.json()).data.id
  await save([{ file_id: standaloneId, role: 'identity' }])
  const standalonePath = studio + '/files/' + standaloneId
  const detail = await send(standalonePath)
  assert.equal(detail.usage_count, 1)
  assert.equal(detail.asset_locations[0].look_id, look.id)
  const filtered = async state => (await send(studio + '/files?project_id=' + id + '&usage_status=' + state))
    .items.some(item => item.id === standaloneId)
  assert.ok(await filtered('in_use'))
  assert.ok(!await filtered('unused'))
  assert.equal((await page.request.delete(standalonePath + '/projects/' + id + '?request_id=' + crypto.randomUUID())).status(), 409)
  const wardrobe = () => Promise.all([coat, glasses].map(async ref => {
    const path = entities + ref.source_kind + '/' + ref.source_id
    const original = await page.request.get(studio + '/files/' + ref.file_id + '/download')
    assert.deepEqual(await original.body(), bytes.get(ref.file_id))
    return [await send(path), await send(path + '/images')]
  }))
  const before = await wardrobe()
  await save(all)
  await editLook(send, looks + '/' + look.id, { props: '换成绿色发夹' })
  assert.equal((await read()).props, '换成绿色发夹')
  assert.deepEqual((await read()).references, all)
  assert.deepEqual(await wardrobe(), before)
  await save(all)
  assert.ok(await filtered('unused'))
  const target = await project()
  const membership = standalonePath + '/projects/' + target.id
  const join = membership + '?request_id=' + crypto.randomUUID()
  for (let attempt = 0; attempt < 2; attempt++) assert.ok((await page.request.put(join)).ok())
  assert.deepEqual(Object.keys((await send(standalonePath)).projects).sort(), [id, target.id].sort())
  assert.ok((await page.request.delete(membership + '?request_id=' + crypto.randomUUID())).ok())
  assert.deepEqual(Object.keys((await send(standalonePath)).projects), [id])
  const runtime = await send(controls)
  assert.deepEqual(runtime.media_calls, [])
  assert.deepEqual(runtime.calls, [])
  await send(controls, missing)
  const member = look.images[0]
  await assert.rejects(send(looks + '/' + look.id + '/derive', {
    request_id: crypto.randomUUID(), name: '缺图', references: [glasses],
    images: [{ image_id: member.id, file_id: member.file_id }],
  }), /409/)
  await send(controls, { unavailable_media_key: null })
  assert.deepEqual((await read()).references, all)
  const imageUrl = ref => entities + ref.source_kind + '/' + ref.source_id + '/images/' + ref.source_image_id
  const otherActor = await reference('actor', await create('actor', '吴凡'), 'gold')
  const otherCoat = await reference('costume', await create('costume', '雨衣'), 'blue')
  assert.ok((await page.request.delete(imageUrl(expired))).ok())
  for (const invalid of [otherActor, otherCoat, expired, { ...glasses, role: 'identity' },
    { ...left, file_id: front.file_id }, { ...left, view_angle: 'BACK' }]) {
    await assert.rejects(save([...all, invalid]), /^AssertionError.*400/)
    assert.deepEqual((await read()).references, all)
  }
  const next = await reference('actor', actor, 'green')
  await send(imageUrl(next), { is_view_default: true, expected_choice: {
    file_id: next.file_id, view_angle: next.view_angle, view_default: front.source_image_id,
  } }, 'PATCH')
  await send(entities + 'prop/' + glasses.source_id, { name: '圆框眼镜' }, 'PATCH')
  assert.equal((await read()).props, '红色发夹')
  assert.equal((await send(role)).default_actor_id, null)
  assert.deepEqual((await read()).references, all)
  assert.equal((await page.request.delete(imageUrl(glasses))).status(), 409)
  assert.equal((await page.request.delete(entities + 'prop/' + glasses.source_id)).status(), 409)
  assert.equal((await page.request.delete(studio + '/files/' + glasses.file_id)).status(), 409)
  const directory = await device({ viewport: { width: 1440, height: 900 } })
  await directory.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  await directory.goto(origin + '/files')
  await directory.getByRole('button', { name: '预览眼镜FRONT', exact: true }).click()
  const [linked] = await Promise.all([
    directory.waitForEvent('popup'),
    directory.getByRole('link', { name: /林渡.*定妆照.*工装.*长期参考/ }).click(),
  ])
  await linked.getByText('文件定位', { exact: true }).waitFor({ timeout: 10000 })
  assert.equal(new URL(linked.url()).searchParams.get('sourceImage'), String(glasses.source_image_id))
  await save([front])
  await linked.reload()
  await linked.getByText('未找到指定图片，请重新核对用途').waitFor({ timeout: 10000 })
  assert.equal(await linked.getByText('文件定位', { exact: true }).count(), 0)
  await linked.close()
  await directory.close()
  assert.deepEqual((await read()).references, [front])
  assert.equal((await page.request.delete(imageUrl(bag))).status(), 409)
  await send(entities + 'prop/' + glasses.source_id, { references: [] }, 'PATCH')
  assert.ok((await page.request.delete(imageUrl(bag))).ok())
  await save([])
  assert.deepEqual((await read()).references, [])
  await save([front])
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
  }
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(new URL(r.url()).pathname)
  })
  await open()
  await button('编辑定妆照').click()
  const chooseLeft = async () => {
    await button('参考主体').click({ timeout: 4000 })
    await page.getByLabel('选择参考资源 江涛', { exact: true }).click()
    await page.locator('.reference-picture .ant-image').first().click()
    await page.locator('.ant-image-preview-img').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.ant-image-preview-img').waitFor({ state: 'hidden' })
    await button('侧面 #' + left.source_image_id).click()
    await button('应用参考').click()
  }
  await chooseLeft()
  await button('取消编辑').click()
  await button('继续编辑').click()
  await button('继续编辑').waitFor({ state: 'hidden' })
  await page.locator('img[src*="' + left.file_id + '"]').waitFor()
  await button('取消编辑').click()
  await button('放弃修改并离开').click()
  assert.deepEqual((await read()).references, [front])
  await button('编辑定妆照').click()
  await chooseLeft()
  for (const [type, name, ref] of [['参考服装', '大衣', coat], ['参考道具', '圆框眼镜', glasses]]) {
    await button(type).click()
    await page.getByRole('dialog').last().getByText('项目资源', { exact: true }).click()
    await page.getByLabel('选择参考资源 ' + name, { exact: true }).click()
    await button('正面 #' + ref.source_image_id).click()
    await button('应用参考').click()
  }
  await button('保存定妆照').click()
  await button('编辑定妆照').waitFor()
  await open()
  for (const ref of [front, left, coat, glasses]) {
    const downloaded = await page.request.get(studio + '/files/' + ref.file_id + '/download')
    assert.deepEqual(await downloaded.body(), bytes.get(ref.file_id))
    await page.locator('img[alt^="参考"][src*="' + ref.file_id + '"]').waitFor()
  }
  assert.deepEqual((await read()).references, [front, left, coat, glasses])
  await page.getByText('道具 · 圆框眼镜', { exact: false }).waitFor()
  assert.deepEqual(writes, [new URL(looks).pathname + '/' + look.id])
  assert.deepEqual(await resources('prop'), props)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.deepEqual(await resources('actor'), [otherActor.source_id])
  assert.deepEqual((await send(role)).references, [])
  assert.equal((await send(role)).default_actor_id, null)
  console.log(look.id, (await read()).references)
} finally {
  await cleanup()
}
