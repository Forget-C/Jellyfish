import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor, editLook, selectImage } from './lookConfirmations.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t19-', port: 28619, apiPort: 29619, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '甲', style: '真人都市' })
  const create = (kind, name) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), project_id: project.id, name,
  })
  const actor = await create('actor', '江涛')
  const role = await create('character', '林渡')
  const entity = studio + '/entities/character/' + role.id
  const images = studio + '/entities/actor/' + actor.id + '/images'
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const button = name => page.getByRole('button', { name, exact: true })
  const enter = tab => page.goto(origin + '/projects/' + project.id + '?tab=' + tab)
  const upload = async color => {
    await page.setContent('<body style="background:' + color + '">' + color + '</body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 100, height: 100 } })
    const file = { name: color + '.png', mimeType: 'image/png', buffer }
    const response = await page.request.post(studio + '/files/upload', { multipart: { project_id: project.id, file } })
    assert.ok(response.ok(), await response.text())
    return { file_id: (await response.json()).data.id, buffer }
  }
  const front = await send(images, { file_id: (await upload('red')).file_id, view_angle: 'FRONT' })
  await send(images, { file_id: (await upload('blue')).file_id, view_angle: 'RIGHT' })
  const { file_id, buffer } = await upload('gold')
  const photo = await send(images, { file_id, view_angle: 'RIGHT' })
  assert.ok(!photo.is_primary && !photo.is_view_default)
  const path = studio + '/files/' + file_id
  const verify = async count => {
    const detail = await send(path)
    assert.equal(detail.usage_count, count)
    assert.equal(detail.asset_locations.length, count)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), buffer)
    assert.equal((await page.request.delete(path + '?project_id=' + project.id)).status(), 409)
    console.log(count, file_id, detail.asset_locations)
    return detail.asset_locations
  }
  assert.equal((await verify(1))[0].image_id, photo.id)
  await assignActor(send, entity, actor.id)
  const looks = entity + '/looks'
  const work = await send(looks + '/from-profile', {
    name: '工装', request_id: crypto.randomUUID(), actor_id: actor.id, profile_image_id: photo.id, file_id,
  })
  const base = looks + '/' + work.id
  const [image] = work.images
  assert.equal(image.actual_actor.profile_image_id, photo.id)
  assert.equal(image.file_id, file_id)
  assert.ok(image.is_primary && image.is_view_default)
  await verify(2)
  const target = await create('character', '叶青')
  const other = studio + '/entities/character/' + target.id + '/looks'
  const loan = other + '/borrowed'
  await send(loan, {
    source_character_id: role.id, look_id: work.id, image_id: image.id, file_id, purpose: '袖口细节',
  })
  assert.deepEqual(await send(other), [])
  const prefer = (url, look_id, expected_look_id = null) =>
    page.request.put(url + '/preferred', { data: { look_id, expected_look_id } })
  assert.equal((await prefer(other, work.id)).status(), 404)
  assert.deepEqual(await send(looks), [work])
  const derived = await send(base + '/derive', {
    name: '夜班', target_character_id: target.id, request_id: crypto.randomUUID(), images: [{ image_id: image.id, file_id, actor_id: actor.id }],
  })
  const copy = other + '/' + derived.id
  const [member] = derived.images
  assert.notEqual(member.id, image.id)
  assert.equal(member.file_id, file_id)
  assert.ok(member.is_primary && member.is_view_default)
  const saved = await editLook(send, copy, { references: [{ file_id, role: 'identity' }] })
  const cover = async (label, id) => {
    await enter('roles')
    const card = page.locator('article').filter({ hasText: '林渡' })
    await card.getByText(label, { exact: true }).waitFor()
    await card.locator('img[src*="' + id + '"]').evaluate(node => node.decode())
  }
  assert.equal((await prefer(looks, work.id)).status(), 200)
  await cover('常用 · 工装 · 江涛', file_id)
  const append = async (url, color) => {
    const extra = await upload(color)
    const upload_id = crypto.randomUUID()
    await send(url + '/uploads', { images: [{ upload_id, file_id: extra.file_id, view_angle: 'RIGHT' }] })
    return extra.file_id
  }
  const green = await append(base, 'green')
  const readWork = async () => (await send(looks))[0]
  const extra = (await readWork()).images.find(row => row.file_id === green)
  await selectImage(send, base, extra.id, 'primary')
  await selectImage(send, base, extra.id, 'view-default')
  assert.equal((await prefer(looks, null, work.id)).status(), 200)
  await cover('演员主图', front.file_id)
  assert.deepEqual(await send(other), [saved])
  const current = await readWork()
  assert.deepEqual(current.images.filter(row => row.is_primary || row.is_view_default).map(row => row.id), [extra.id])
  const all = await verify(5)
  const locate = async (name, key, value) => {
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name }).click()])
    try {
      if (!key) {
        await tab.getByRole('button', { name: '预览右侧图片 ' + photo.id, pressed: true }).waitFor()
        return
      }
      await tab.getByText('文件定位', { exact: true }).waitFor()
      const params = new URL(tab.url()).searchParams
      assert.equal(params.get('file'), file_id)
      assert.equal(params.get(key), value)
      if (value === member.id) {
        await tab.getByText(/衍生自.*林渡.*工装/).waitFor()
        await tab.getByRole('button', { name: '查看来源' }).click()
        const original = tab.getByRole('img', { name: '来源图片 ' + image.id })
        await original.evaluate(node => node.decode())
        assert.ok((await original.getAttribute('src')).includes(file_id))
        const [source] = await Promise.all([
          tab.waitForEvent('popup'), tab.getByRole('link', { name: '定位原套' }).click(),
        ])
        try {
          await source.getByText('文件定位', { exact: true }).waitFor()
          const address = new URL(source.url())
          assert.ok(address.pathname.includes(role.id))
          assert.equal(address.searchParams.get('look'), work.id)
          assert.equal(address.searchParams.get('member'), image.id)
          assert.equal(address.searchParams.get('file'), file_id)
        } finally {
          await source.close()
        }
        await tab.bringToFront()
        await original.waitFor()
        await tab.getByText('文件定位', { exact: true }).waitFor()
      }
      if (key === 'reference') await tab.getByText(/身份参考 · 图片/).waitFor()
    } finally {
      await tab.close()
    }
  }
  const preview = async () => {
    await enter('files')
    await button('预览' + (await send(path)).name).click()
  }
  await preview()
  await locate(/叶青.*借用定妆照.*袖口细节/, 'member', image.id)
  await enter('roles')
  await button('叶青').click()
  await button('定妆照').click()
  await button('解除借用').click()
  await button('确认解除').click()
  await button('解除借用').waitFor({ state: 'hidden' })
  assert.deepEqual(await send(loan), [])
  assert.deepEqual(await verify(4), all.filter(row => !row.borrowed))
  await preview()
  await locate(/江涛.*图片/)
  await locate(new RegExp('林渡.*工装.*' + image.id), 'member', image.id)
  await locate(new RegExp('叶青.*夜班.*' + member.id), 'member', member.id)
  await locate(/叶青.*夜班.*长期参考/, 'reference', 'identity')
  assert.deepEqual(await send(other), [saved])
  assert.deepEqual(await readWork(), current)
  await editLook(send, copy, { references: [] })
  await verify(3)
  await append(copy, 'purple')
  const removed = await page.request.delete(copy + '/images/' + member.id)
  assert.equal(removed.status(), 200, await removed.text())
  const [retained] = await send(other)
  assert.equal(retained.derived_from.look_id, work.id)
  assert.equal(retained.derived_from.character_id, role.id)
  assert.equal(retained.images.length, 1)
  assert.ok(retained.images[0].is_primary && retained.images[0].is_view_default)
  assert.deepEqual(await verify(2), all.filter(row => row.asset_id !== target.id))
  assert.deepEqual(await send(tasks), before)
  assert.deepEqual((await send(controls)).media_calls, [])
} finally {
  await cleanup()
}
