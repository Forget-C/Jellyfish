import { assignActor, editLook } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = "1"
const { studio, origin, api, device, cleanup } = await storyRuntime({
  env: { PORTRAIT_BROWSER_FIXTURE: "1" }, prefix: 'jellyfish-s05a4-t25-', port: 25252, apiPort: 25253,
})
try {
  const page = await device({ hasTouch: true, viewport: { width: 1440, height: 900 } })
  const unexpected = []
  await page.context().route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    unexpected.push(url.origin)
    return route.abort()
  })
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
  const seedLook = async (character, name) => {
    const path = studio + '/entities/character/' + character.id + '/looks'
    const uploaded = await page.request.post(path + '/uploads', { multipart: { file: files[4] } })
    assert.equal(uploaded.status(), 200)
    return send(path + '/confirm-uploads', { name, request_id: crypto.randomUUID(),
      images: [{ upload_id: (await uploaded.json()).data, view_angle: 'FRONT' }] })
  }
  const foreignLook = await seedLook(foreign, '夜班')
  const foreignUrl = studio + '/entities/character/' + foreign.id + '/looks'
  const usage = async id => (await send(studio + '/files/' + id)).usage_count
  const counts = () => Promise.all([...source.images, ...foreignLook.images].map(image => usage(image.file_id)))
  const before = await counts()
  const redirected = await page.request.post(derive, { data: { ...request, target_character_id: foreign.id } })
  assert.equal(redirected.status(), 400)
  for (const [target_character_id, status] of [[foreign.id, 400], [crypto.randomUUID(), 404], ['', 422]]) {
    const response = await page.request.post(derive, { data: { ...request, target_character_id, request_id: crypto.randomUUID() } })
    assert.equal(response.status(), status, await response.text())
  }
  assert.deepEqual(await counts(), before)
  assert.deepEqual(await send(url), [source])
  assert.deepEqual(await send(targetUrl + '/looks'), [saved])
  assert.deepEqual(await send(foreignUrl), [foreignLook])
  const targetActor = await create(project.id, '张晨', 'actor')
  await assignActor(send, targetUrl, targetActor.id)
  const actor = await create(project.id, '江涛', 'actor')
  await assignActor(send, entity, actor.id)
  await editLook(send, base, { description: '工装说明', costume: '夹克' })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async (name, look) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(name).click()
    await button('定妆照').click()
    await page.locator('button[aria-pressed]').getByText(look, { exact: true }).click()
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
  assert.equal((await send(targetUrl)).default_actor_id, targetActor.id)
  assert.equal((await send(entity)).default_actor_id, actor.id)
  const file = studio + '/files/' + member(third).file_id
  const detail = await send(file)
  assert.equal(detail.usage_count, 2)
  assert.deepEqual(detail.asset_locations.map(row => row.look_image_id).sort(), [third, winter.images[0].id].sort())
  console.log({ before, sourceRole: role.id, sourceActor: actor.id, targetActor: targetActor.id, third, foreignLook: foreignLook.id })
  assert.equal((await page.request.patch(targetUrl + '/looks/' + source.id, {
    data: { description: '越界', expected: { description: '工装说明' } },
  })).status(), 404)
  assert.equal((await send(url))[0].description, '工装说明')
  const edited = await editLook(send, targetUrl + '/looks/' + winter.id, { description: '加厚' })
  await editLook(send, base, { name: '夏装', description: '薄款' })
  await open('替身', '冬装')
  await button('查看来源').click()
  await page.getByText('林渡 · 夏装', { exact: true }).waitFor()
  const preview = page.getByRole('img', { name: '来源图片 ' + third })
  assert.ok((await preview.getAttribute('src')).includes(member(third).file_id))
  const [opened] = await Promise.all([
    page.waitForEvent('popup'), page.getByRole('link', { name: '定位原套' }).click(),
  ])
  await opened.getByText('文件定位', { exact: true }).waitFor({ timeout: 12000 })
  assert.equal(new URL(opened.url()).searchParams.get('member'), third)
  assert.deepEqual(unexpected, [])
  await opened.close()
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
  assert.equal((await send(file)).usage_count, 1)
  await button('查看来源').click()
  await page.getByText('来源已不可用').waitFor()
  assert.equal(await preview.count(), 0)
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
  const replacement = await create(project.id, '林渡')
  await seedLook(replacement, '工装')
  await open('替身', '冬装')
  await page.getByText(/衍生自.*林渡.*工装/).waitFor()
  await button('查看来源').click()
  await page.getByText('来源已不可用').waitFor()
  assert.equal(await page.getByRole('link', { name: '定位原套' }).count(), 0)
  assert.deepEqual((await send(targetUrl + '/looks')).find(row => row.id === winter.id), edited)
  assert.deepEqual(await (await page.request.get(file + '/download')).body(), files[2].buffer)
  const newRequest = { ...request, request_id: crypto.randomUUID() }
  assert.equal((await page.request.post(derive, { data: newRequest })).status(), 404)
} finally {
  await cleanup()
}
