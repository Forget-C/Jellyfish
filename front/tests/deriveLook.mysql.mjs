import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, api, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: "1" }, prefix: 'jellyfish-s05a18-', port: 15118, apiPort: 18118,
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
  const saved = await send(derive, body)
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
  await send(base, { description, hair_makeup: '短发', references: [coat, glasses] }, 'PATCH')
  const selected = { name: '夜班', request_id: crypto.randomUUID(), description, references: [coat],
    images: [{ ...choice(second), actor_id: actor.id }, choice(third)] }
  const copy = await send(derive, selected)
  assert.deepEqual(copy.references, [coat])
  assert.equal(copy.description, description)
  assert.equal(copy.hair_makeup, null)
  assert.equal(copy.images.find(i => i.is_primary).actual_actor.id, actor.id)
  assert.ok(copy.images.every(i => i.is_view_default))
  for (const [change, status] of [[{ description: '其他' }, 409], [{ references: [{ ...coat, file_id: glasses.file_id }] }, 409],
    [{ images: [] }, 422], [{ images: [choice(first), choice(first)] }, 409],
    [{ images: [choice(first), { ...choice(second), file_id: member(first).file_id }] }, 409],
    [{ images: [{ ...choice(first), actor_id: actor.id }] }, 409]]) {
    const response = await page.request.post(derive, { data: { ...selected, request_id: crypto.randomUUID(), ...change } })
    assert.equal(response.status(), status, await response.text())
  }
  assert.equal((await send(url)).length, 3)
  assert.equal((await page.request.post(derive, { data: { ...selected, name: '改动' } })).status(), 409)
  const revised = await send(url + '/' + copy.id, { name: '雨夜', description: '防雨' }, 'PATCH')
  assert.deepEqual(await send(derive, selected), revised)
} finally {
  await cleanup()
}
