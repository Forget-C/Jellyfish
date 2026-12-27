import { selectImage } from './lookConfirmations.mjs'
import { rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a11-', port: 15111, apiPort: 18111,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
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
  const remove = async (id, status = 200, look = base) => {
    const response = await page.request.delete(look + '/images/' + id)
    assert.equal(response.status(), status, await response.text())
  }
  const check = async (members, primary, defaults) => {
    const looks = await send(url)
    assert.deepEqual(looks.find(item => item.id === other.id), other)
    const images = looks.find(item => item.id === saved.id)?.images ?? []
    assert.deepEqual(images.map(i => i.id), members.sort())
    assert.deepEqual(images.filter(i => i.is_primary).map(i => i.id), primary ? [primary] : [])
    assert.deepEqual(images.filter(i => i.is_view_default).map(i => i.id), defaults.sort())
  }
  const spare = await upload(files[4])
  await send(base + '/uploads', { images: [front(spare)] })
  await remove(spare)
  await check([a, b, c, d], a, [a, d])
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡的演员',
  })
  const portraits = studio + '/entities/actor/' + actor.id + '/images'
  const profile = await send(portraits, { file_id: saved.images.find(i => i.id === a).file_id, view_angle: 'FRONT' })
  const select = await page.request.put(base + '/images/' + b + '/selection/view-default', { data: { expected_angle: 'FRONT', expected_image_id: a } })
  assert.ok(select.ok())
  await remove(e, 404)
  await remove(a, 404, url + '/' + other.id)
  await remove(a)
  const cover = [b, c, d].sort()[0]
  await check([b, c, d], cover, [b, d])
  await remove(a, 404)
  assert.equal((await page.request.post(base + '/uploads', { data: { images: [front(a)] } })).status(), 409)
  const fileUrl = id => studio + '/files/' + saved.images.find(image => image.id === id).file_id
  const download = async id => {
    const result = await page.request.get(fileUrl(id) + '/download')
    assert.deepEqual(await result.body(), files[ids.indexOf(id)].buffer)
  }
  await download(a)
  assert.deepEqual((await send(entity + '/images')).items, [])
  assert.equal((await send(portraits)).items.find(row => row.file_id === profile.file_id).id, profile.id)
  const usages = (await send(fileUrl(a))).usages
  assert.deepEqual(usages.map(item => item.usage_kind), ['generation_upload'])
  await selectImage(send, base, c, 'primary')
  await remove(b)
  await check([c, d], c, [c, d])
  const peer = await device()
  const stale = (await storyboardRequests(peer).send(url)).find(item => item.id === saved.id)
  await remove(d)
  const staleRemoval = await peer.request.delete(base + '/images/' + c, { data: stale })
  assert.equal(staleRemoval.status(), 409)
  await check([c], c, [c])
  const last = (await send(url)).find(item => item.id === saved.id)
  const ref = { file_id: other.images[0].file_id, role: 'identity' }
  const changes = references => ({ references, expected: { references: references.length ? [] : [ref] } })
  await send(base, changes([ref]), 'PATCH')
  assert.equal((await peer.request.delete(base + '/images/' + c, { data: last })).status(), 409)
  await send(base, changes([]), 'PATCH')
  const fileId = saved.images.find(item => item.id === c).file_id
  await send(entity, { expected_references: [], references: [{ file_id: fileId, role: 'identity' }] }, 'PATCH')
  assert.equal((await page.request.delete(fileUrl(c))).status(), 409)
  await remove(c, 409)
  await check([c], c, [c])
  await download(c)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('定妆照').click()
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).click()
  const removeButton = button('移除图片')
  await removeButton.waitFor({ timeout: 3000 })
  await removeButton.press('Enter')
  await page.getByText(/最后一张图片/).waitFor()
  await button('取消').click()
  await check([c], c, [c])
  const confirm = async status => {
    await removeButton.tap()
    const response = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/images/' + c))
    await button('确认移除').click()
    assert.equal((await response).status(), status)
  }
  await confirm(409)
  await page.getByText(/长期参考.*林渡/).waitFor()
  await send(entity, { expected_references: (await send(entity)).references, references: [] }, 'PATCH')
  const media = output + '/media'
  await rename(media, media + '-away')
  try {
    await confirm(409)
    await check([c], c, [c])
  } finally {
    await rename(media + '-away', media)
  }
  await page.getByText(/图片不可用/).waitFor()
  await confirm(200)
  await page.locator('button[aria-pressed]').getByText('工装', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(await send(url), [other])
  for (const id of [a, b, c, d]) await download(id)
  const projectUrl = studio + '/projects/' + project.id
  assert.equal((await page.request.delete(projectUrl)).status(), 409)
  await send(url + '/' + other.id + '/remove', other)
  assert.equal((await page.request.delete(projectUrl)).status(), 200)
  console.log({ role: role.id, look: saved.id, ids })
} finally {
  await cleanup()
}
