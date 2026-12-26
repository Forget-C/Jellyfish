import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = "1"
const { studio, origin, api, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: "1" }, prefix: 'jellyfish-s05a4-t24-', port: 25242, apiPort: 25243,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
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
  const second = await upload(files[1])
  assert.deepEqual(await send(url), [])
  const first = await upload(files[0])
  const third = await upload(files[2])
  const confirm = url + '/confirm-uploads'
  const batch = {
    name: '工装', request_id: crypto.randomUUID(),
    images: [
      { upload_id: first, view_angle: 'FRONT' },
      { upload_id: second, view_angle: 'FRONT' },
      { upload_id: third, view_angle: 'LEFT' },
    ],
  }
  const source = await send(confirm, batch)
  const base = url + '/' + source.id
  const derive = base + '/derive'
  const member = id => source.images.find(i => i.id === id)
  const choice = id => ({ image_id: id, file_id: member(id).file_id })
  const body = { name: '夜班', request_id: crypto.randomUUID(), images: [choice(second), choice(first)] }
  const [saved, replay] = await Promise.all([send(derive, body), send(derive, body)])
  assert.deepEqual(saved, replay)
  assert.notEqual(saved.id, source.id)
  assert.equal(saved.images.length, 2)
  assert.equal(saved.derived_from.look_id, source.id)
  assert.equal(saved.derived_from.look_name, '工装')
  assert.equal(saved.images.find(i => i.is_primary).file_id, member(first).file_id)
  assert.equal(saved.images.find(i => i.is_view_default).file_id, member(first).file_id)
  for (const image of saved.images) {
    assert.equal(member(image.id), undefined)
    assert.equal(image.source, 'derived')
  }
  assert.deepEqual((await send(url)).find(l => l.id === source.id), source)
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const actor = await create('actor', '江涛')
  await send(base + '/images/' + second + '/actor', { actor_id: actor.id }, 'PUT')
  const reference = async (kind, name, file) => {
    const resource = await create(kind, name)
    const upload = await page.request.post(studio + '/files/upload', { multipart: { file } })
    const file_id = (await upload.json()).data.id
    const image = await send(studio + '/entities/' + kind + '/' + resource.id + '/images', { file_id, view_angle: 'FRONT' })
    return { file_id, role: kind, source_kind: kind, source_id: resource.id, source_image_id: image.id, view_angle: 'FRONT' }
  }
  const coat = await reference('costume', '大衣', files[3])
  const glasses = await reference('prop', '眼镜', files[4])
  const description = '夜班领口'
  await editLook(send, base, { description, hair_makeup: '短发', references: [coat, glasses] })
  const selected = { name: '夜班', request_id: crypto.randomUUID(), description, references: [coat],
    images: [{ ...choice(second), actor_id: actor.id }, choice(third)] }
  const copy = await send(derive, selected)
  assert.deepEqual(copy.references, [coat])
  assert.equal(copy.description, description)
  assert.equal(copy.hair_makeup, null)
  assert.equal(copy.images.find(i => i.is_primary).actual_actor.id, actor.id)
  assert.ok(copy.images.every(i => i.is_view_default))
  for (const [change, status] of [[{ images: [choice(first), choice(second)] }, 409], [{ description: '其他' }, 409], [{ references: [{ ...coat, file_id: glasses.file_id }] }, 409],
    [{ images: [] }, 422], [{ images: [choice(first), choice(first)] }, 409],
    [{ images: [choice(first), { ...choice(second), file_id: member(first).file_id }] }, 409],
    [{ images: [{ ...choice(first), actor_id: actor.id }] }, 409]]) {
    const response = await page.request.post(derive, { data: { ...selected, request_id: crypto.randomUUID(), ...change } })
    assert.equal(response.status(), status, await response.text())
  }
  assert.equal((await send(url)).length, 3)
  assert.equal((await page.request.post(derive, { data: { ...selected, name: '改动' } })).status(), 409)
  const revised = await editLook(send, url + '/' + copy.id, { name: '雨夜', description: '防雨' })
  assert.deepEqual(await send(derive, selected), revised)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async name => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  }
  const currentActor = await create('actor', '张晨')
  await assignActor(send, entity, currentActor.id)
  await open('工装')
  await button('衍生新套').click({ timeout: 5000 })
  const name = page.getByRole('textbox', { name: '新套名称' })
  await name.fill('取消')
  await button('取消衍生').click()
  await button('放弃修改并离开').click()
  assert.equal((await send(url)).length, 3)
  await button('衍生新套').click()
  await name.fill('冬装')
  assert.ok(await button('保存新套').isDisabled())
  const checkbox = name => page.getByRole('checkbox', { name })
  await checkbox(/正面图片/).first().check()
  await checkbox(/正面图片/).last().check()
  await page.getByText('实际演员 · 江涛', { exact: true }).first().waitFor()
  await page.getByText('实际演员未记录', { exact: true }).first().waitFor()
  await checkbox(/造型说明/).check()
  await page.getByRole('textbox', { name: '造型说明', exact: true }).fill('冬夜领口')
  await checkbox('保留参考图 1').check()
  await checkbox('保留参考图 2').check()
  const usage = async id => (await send(studio + '/files/' + member(id).file_id)).usage_count
  const counts = () => Promise.all([first, second, third].map(usage))
  const before = await counts()
  const renamed = await editLook(send, base, { name: '工装二版' })
  const conflict = page.waitForResponse(res => res.url().endsWith('/derive') && res.status() === 409)
  await button('保存新套').click()
  await conflict
  assert.equal((await send(url)).length, 3)
  assert.deepEqual(await counts(), before)
  await page.getByText(/衍生自.*工装二版/).waitFor()
  assert.equal(await name.inputValue(), '冬装')
  assert.equal(await checkbox(/正面图片/).and(page.locator(':checked')).count(), 2)
  await button('核对后保存').click()
  await page.locator('button[aria-pressed=true]').getByText('冬装', { exact: true }).waitFor()
  const winter = (await send(url)).find(i => i.name === '冬装')
  assert.deepEqual(await counts(), [before[0] + 1, before[1] + 1, before[2]])
  assert.equal(winter.derived_from.look_name, '工装二版')
  for (const item of winter.images) {
    const original = winter.derived_from.source_images[item.id]
    assert.notEqual(item.id, original)
    assert.equal(item.file_id, member(original).file_id)
    assert.deepEqual(item.actual_actor, renamed.images.find(image => image.id === original).actual_actor)
  }
  assert.deepEqual(winter.references, [coat, glasses])
  assert.equal(winter.description, '冬夜领口')
  assert.equal(winter.hair_makeup, null)
  assert.equal(winter.images.length, 2)
  const inherited = winter.images.find(i => i.actual_actor)
  assert.equal(inherited.actual_actor.id, actor.id)
  assert.equal(inherited.file_id, member(second).file_id)
  const set = (look, image, choice) => send(look + '/images/' + image + '/selection/' + choice, undefined, 'PUT')
  const target = url + '/' + winter.id
  await set(target, inherited.id, 'primary')
  await set(target, inherited.id, 'view-default')
  await editLook(send, target, { name: '冬季', description: '加厚' })
  assert.deepEqual((await send(url)).find(i => i.id === source.id), renamed)
  const expectedWinter = (await send(url)).find(i => i.id === winter.id)
  await set(base, third, 'primary')
  await editLook(send, base, { name: '工装改', description: '夏季' })
  const extra = await upload(files[4])
  await send(base + '/uploads', { images: [{ upload_id: extra, view_angle: 'BACK' }] })
  await send(base + '/images/' + second, undefined, 'DELETE')
  await open('冬季')
  await page.getByText(/衍生自.*工装/).waitFor()
  const list = await send(url)
  const current = list.find(i => i.id === winter.id)
  assert.deepEqual(current, expectedWinter)
  assert.equal((await send(entity)).default_actor_id, currentActor.id)
  assert.equal(current.description, '加厚')
  assert.equal(current.images.length, 2)
  assert.equal(current.images.find(i => i.is_primary && i.is_view_default).id, inherited.id)
  const old = list.find(i => i.id === source.id)
  assert.equal(old.description, '夏季')
  assert.equal(old.images.find(i => i.is_primary).id, third)
  assert.ok(old.images.some(i => i.id === extra))
  assert.deepEqual(await send(derive, selected), revised)
  const dropped = current.images.find(i => i.id !== inherited.id)
  await send(target + '/images/' + dropped.id, undefined, 'DELETE')
  const after = await send(url)
  assert.deepEqual(after.find(i => i.id === source.id), old)
  assert.deepEqual(after.find(i => i.id === winter.id).images, [current.images.find(i => i.id === inherited.id)])
  assert.equal((await page.request.delete(studio + '/files/' + dropped.file_id)).status(), 409)
  const download = studio + '/files/' + inherited.file_id
  assert.equal((await page.request.delete(download)).status(), 409)
  assert.deepEqual(await (await page.request.get(download + '/download')).body(), files[1].buffer)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ source: source.id, winter: winter.id, inherited, before, origin: winter.derived_from, currentActor: currentActor.id })
} finally {
  await cleanup()
}
