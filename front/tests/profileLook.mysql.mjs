import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t01-', port: 24102, apiPort: 24103, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = async () => (await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })).id
  const id = await project()
  const create = (kind, name, project_id = id) => send(studio + '/entities/' + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const actor = await create('actor', '江涛')
  const replacement = await create('actor', '张晨')
  const photos = studio + '/entities/actor/' + actor.id + '/images'
  const upload = async (color, view_angle) => {
    await page.setContent('<body style="background:' + color + '">江涛</body>')
    const buffer = await page.screenshot()
    const response = await page.request.post(studio + '/files/upload', {
      multipart: { file: { name: color + '.png', mimeType: 'image/png', buffer } },
    })
    assert.ok(response.ok(), await response.text())
    const file_id = (await response.json()).data.id
    const row = await send(photos, { file_id, view_angle })
    return { ...row, buffer }
  }
  const first = await upload('cyan', 'FRONT')
  const selected = await upload('coral', 'LEFT')
  const members = async () => (await send(photos)).items.filter(row => row.file_id)
  const before = await members()
  assert.equal(before.find(row => row.is_primary)?.id, first.id)
  assert.equal(before.length, 2)
  const home = () => page.goto(origin + '/projects/' + id + '?tab=roles')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const write = async (path, action, method = 'POST') => {
    const pending = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === method)
    await click(action)
    const result = await pending
    assert.ok(result.ok(), await result.text())
    return (await result.json()).data
  }
  const cast = async (from, to) => {
    await click('默认演员 · ' + from)
    await page.getByRole('radio', { name: to, exact: true }).check()
    await write('/default-actor', '保存选角', 'PUT')
  }
  await home()
  await click('新建制作角色')
  await page.getByRole('button', { name: /^填写设定/ }).click()
  await page.getByRole('textbox', { name: '名称', exact: true }).fill('林渡')
  const role = await write('/character', '保存设定')
  const entity = studio + '/entities/character/' + role.id
  const url = entity + '/looks/from-profile'
  const data = { name: '工装', request_id: crypto.randomUUID(), actor_id: actor.id,
    profile_image_id: selected.id, file_id: selected.file_id }
  assert.equal((await page.request.post(url, { data })).status(), 409)
  assert.deepEqual(await send(entity + '/looks'), [])
  await cast('未选角', '江涛')
  assert.equal((await page.request.post(url, { data: { ...data, file_id: first.file_id } })).status(), 409)
  assert.equal((await page.request.post(url, { data: { ...data, profile_image_id: first.id } })).status(), 409)
  assert.equal((await page.request.post(url, { data: { ...data, name: ' ' } })).status(), 422)
  assert.deepEqual(await send(entity + '/looks'), [])
  await click('用档案照 #' + selected.id + ' 建套')
  const modal = page.getByRole('dialog', { name: '档案照建套' })
  await modal.getByText('林渡 · 江涛').waitFor()
  await modal.getByRole('textbox').fill('工装')
  const request = page.waitForRequest(r => r.url().endsWith('/from-profile'))
  const look = await write('/from-profile', '确认建套')
  const body = (await request).postDataJSON()
  assert.deepEqual(body, { ...data, request_id: body.request_id })
  assert.equal(look.name, '工装')
  assert.equal(look.images.length, 1)
  const [image] = look.images
  assert.equal(image.actual_actor.id, actor.id)
  assert.equal(image.actual_actor.profile_image_id, selected.id)
  assert.equal(image.file_id, selected.file_id)
  assert.equal(image.view_angle, 'LEFT')
  const reopen = async () => {
    await home()
    await click('林渡')
    await click('定妆照')
    await page.getByText('实际演员 · 江涛', { exact: true }).waitFor()
    await page.locator('img[src*="' + selected.file_id + '"]:visible').last().evaluate(node => node.decode())
    assert.deepEqual(await send(entity + '/looks'), [look])
    assert.deepEqual((await send(entity + '/images')).items, [])
  }
  await reopen()
  await page.goto(origin + '/projects/' + id + '?tab=actors')
  await click('江涛')
  await page.locator('img[src*="' + selected.file_id + '"]:visible').first().evaluate(node => node.decode())
  assert.deepEqual(await members(), before)
  const path = studio + '/files/' + selected.file_id
  assert.deepEqual((await send(path)).asset_locations.map(row => row.asset_id).sort(), [actor.id, role.id].sort())
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), selected.buffer)
  await home()
  await click('林渡')
  await cast('江涛', '张晨')
  await page.getByText('暂无档案照，请补充图片').waitFor()
  assert.equal((await page.request.post(url, { data })).status(), 409)
  assert.equal((await page.request.post(url, { data: { ...data, actor_id: replacement.id } })).status(), 409)
  assert.deepEqual(await send(url, body), look)
  assert.equal((await send(entity)).default_actor_id, replacement.id)
  await reopen()
  process.stdout.write(JSON.stringify({ role: role.id, actor: actor.id, profile: selected.id, member: image.id, file: image.file_id }) + '\n')
} finally {
  await cleanup()
}
