import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, api, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: "1" }, prefix: 'jellyfish-s05a19-', port: 15119, apiPort: 18119,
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
  const create = (project_id, name = '替身', kind = 'character') => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id, name,
  })
  const target = await create(project.id)
  const targetUrl = studio + '/entities/character/' + target.id
  const request = { ...body, target_character_id: target.id }
  const saved = await send(derive, request)
  assert.equal(saved.character_id, target.id)
  assert.deepEqual(await send(targetUrl + '/looks'), [saved])
  assert.deepEqual(await send(url), [source])
  assert.deepEqual(await send(derive, request), saved)
  const otherProject = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const foreign = await create(otherProject.id)
  for (const [target_character_id, status] of [[foreign.id, 400], [crypto.randomUUID(), 404], ['', 422]]) {
    const response = await page.request.post(derive, { data: { ...request, target_character_id, request_id: crypto.randomUUID() } })
    assert.equal(response.status(), status, await response.text())
  }
  const actor = await create(project.id, '江涛', 'actor')
  await assignActor(send, entity, actor.id)
  await editLook(send, base, { description: '工装说明', costume: '夹克' })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async (name, look) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(name).click()
    await button('定妆照').click()
    await button(look).and(page.locator('button[aria-pressed]')).click()
  }
  await open('林渡', '工装')
  await button('衍生新套').click()
  await button('选择目标角色').click({ timeout: 5000 })
  await page.getByRole('button', { name: new RegExp(target.id) }).click()
  await page.getByRole('textbox', { name: '新套名称' }).fill('冬装')
  await page.getByRole('checkbox', { name: /侧面图片/ }).check()
  await page.getByRole('checkbox', { name: /造型说明/ }).check()
  await button('保存新套').click()
  await page.getByText('新套已保存到目标角色').waitFor()
  assert.equal(await button('冬装').count(), 0)
  const winter = (await send(targetUrl + '/looks')).find(row => row.name === '冬装')
  assert.equal(winter.description, '工装说明')
  assert.equal(winter.costume, null)
  assert.equal(winter.derived_from.character_id, role.id)
  assert.equal(winter.derived_from.look_id, source.id)
  assert.equal(winter.images.length, 1)
  assert.equal(winter.images[0].file_id, member(third).file_id)
  assert.equal((await send(targetUrl)).default_actor_id, null)
  assert.equal((await send(entity)).default_actor_id, actor.id)
  const edited = await editLook(send, targetUrl + '/looks/' + winter.id, { description: '加厚' })
  await editLook(send, base, { name: '夏装', description: '薄款' })
  await send(base + '/images/' + second + '/selection/primary', undefined, 'PUT')
  await send(base + '/uploads', { images: [{ upload_id: await upload(files[3]), view_angle: 'BACK' }] })
  await send(base + '/images/' + third, undefined, 'DELETE')
  const stale = await page.request.post(derive, { data: { ...request, images: [choice(third)], request_id: crypto.randomUUID() } })
  assert.equal(stale.status(), 409)
  await open('替身', '冬装')
  await page.getByText(/衍生自.*林渡.*工装/).waitFor()
  const list = await send(targetUrl + '/looks')
  assert.equal(list.length, 2)
  assert.deepEqual(list.find(row => row.id === winter.id), edited)
  assert.deepEqual(list.find(row => row.id === saved.id), saved)
  const file = studio + '/files/' + member(third).file_id
  assert.equal((await page.request.delete(file)).status(), 409)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), files[2].buffer)
  assert.deepEqual((await send(controls)).media_calls, [])
  console.log({ source: source.id, target: target.id, winter: winter.id, image: winter.images[0] })
  const alternate = await create(project.id, '另一替身')
  const changed = await page.request.post(derive, { data: { ...request, target_character_id: alternate.id } })
  assert.equal(changed.status(), 409, await changed.text())
  assert.deepEqual(await send(studio + '/entities/character/' + alternate.id + '/looks'), [])
  await send(base + '/remove', (await send(url)).find(item => item.id === source.id))
  await send(entity + '?review=' + (await send(entity + '/removal')).review, undefined, 'DELETE')
  assert.deepEqual(await send(derive, request), saved)
  const newRequest = { ...request, request_id: crypto.randomUUID() }
  assert.equal((await page.request.post(derive, { data: newRequest })).status(), 404)
} finally {
  await cleanup()
}
