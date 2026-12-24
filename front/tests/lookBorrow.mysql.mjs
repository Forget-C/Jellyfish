import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a17-', port: 15117, apiPort: 18117,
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
  const roles = studio + '/entities/character'
  const newRole = (name, project_id = project.id) => send(roles, { id: crypto.randomUUID(), project_id, name })
  const target = await newRole('叶青')
  const actor = await send(studio + '/entities/actor', {
    id: crypto.randomUUID(), project_id: project.id, name: '周宁',
  })
  const targetUrl = roles + '/' + target.id
  await send(targetUrl + '/default-actor', { actor_id: actor.id }, 'PUT')
  const path = role => roles + '/' + role.id + '/looks/borrowed'
  const file = saved.images.find(i => i.id === d).file_id
  const body = { source_character_id: role.id, look_id: saved.id, image_id: d, file_id: file, purpose: '袖口细节' }
  const borrow = async (to, data, status) => {
    const response = await page.request.post(path(to), { data })
    assert.equal(response.status(), status, await response.text())
  }
  await borrow(target, body, 200)
  const [reference] = await send(path(target))
  assert.deepEqual(reference, { ...body, character_id: target.id, source_name: '林渡', look_name: '工装', view_angle: 'LEFT' })
  assert.deepEqual(await send(roles + '/' + target.id + '/looks'), [])
  await borrow(target, body, 200)
  await borrow(target, { ...body, purpose: ' ' }, 422)
  await borrow(target, { ...body, look_id: other.id }, 409)
  await borrow(target, { ...body, file_id: other.images[0].file_id }, 409)
  const elsewhere = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  await borrow(await newRole('叶青', elsewhere.id), body, 400)
  await send(base, { name: '旧工装' }, 'PATCH')
  await send(base + '/images/' + b + '/selection/primary', undefined, 'PUT')
  await send(base + '/uploads', { images: [front(await upload(files[4]))] })
  assert.deepEqual(await send(path(target)), [{ ...reference, look_name: '旧工装' }])
  assert.equal((await send(targetUrl)).default_actor_id, actor.id)
  assert.equal((await send(targetUrl)).project_id, project.id)
  assert.equal((await page.request.patch(targetUrl + '/looks/' + saved.id, { data: { name: '冒用' } })).status(), 404)
  const member = base + '/images/' + d
  assert.equal((await page.request.delete(member)).status(), 409)
  const fileUrl = studio + '/files/' + file
  assert.equal((await page.request.delete(fileUrl)).status(), 409)
  assert.equal((await page.request.delete(roles + '/' + target.id)).status(), 409)
  const third = await newRole('秦风')
  await borrow(third, body, 200)
  assert.equal((await page.request.delete(path(target) + '/' + d)).status(), 200)
  assert.deepEqual(await send(path(target)), [])
  assert.equal((await page.request.delete(member)).status(), 409)
  assert.equal((await send(path(third)))[0].file_id, file)
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), files[3].buffer)
  const enter = async browserPage => {
    await browserPage.goto(origin + '/projects/' + project.id + '?tab=roles')
    const button = name => browserPage.getByRole('button', { name, exact: true })
    await button('叶青').click()
    await button('定妆照').click()
    return button
  }
  const button = await enter(page)
  await button('借用定妆图片').click({ timeout: 4000 })
  await page.getByRole('dialog').getByRole('button', { name: '林渡', exact: true }).click()
  await page.getByRole('button', { name: /^旧工装 · 侧面 #/ }).click()
  await page.getByLabel('借用用途').fill('袖口细节')
  await button('确认借用').click()
  await button('解除借用').waitFor()
  const next = await device({ viewport: { width: 1440, height: 900 } })
  const nextButton = await enter(next)
  await next.getByText('林渡 · 旧工装 · 侧面').waitFor()
  await next.getByText('袖口细节').waitFor()
  assert.deepEqual(await storyboardRequests(next).send(path(target)), [{ ...reference, look_name: '旧工装' }])
  await nextButton('解除借用').click()
  await nextButton('确认解除').click()
  await nextButton('解除借用').waitFor({ state: 'hidden' })
  assert.deepEqual(await send(path(target)), [])
  assert.equal((await page.request.delete(path(third) + '/' + d)).status(), 200)
  assert.equal((await page.request.delete(member)).status(), 200)
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), files[3].buffer)
  assert.equal((await send(targetUrl)).default_actor_id, actor.id)
  console.log({ project: project.id, reference })
} finally {
  await cleanup()
}
