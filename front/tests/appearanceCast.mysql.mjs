// 样本 C/L：保存项目演员后另办选角，冲突时只补办已核对的选择。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor, editLook } from './lookConfirmations.mjs'
import { appearanceSelection } from './appearance-selection.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t22-', port: 28322, apiPort: 29322,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const entities = studio + '/entities/'
  const create = (kind, name, data = {}) => send(entities + kind, { id: crypto.randomUUID(), project_id: project.id, name, ...data })
  const old = await create('actor', '江河')
  const role = await create('character', '林渡', { default_actor_id: old.id })
  const other = await create('character', '林海', { default_actor_id: old.id })
  const entity = entities + 'character/' + role.id
  const image = async (name, color) => {
    await page.setContent('<body style="background:' + color + '">' + name + '</body>')
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot() }
  }
  const original = await page.request.post(studio + '/files/upload', { multipart: { file: await image('江河正面', 'cyan') } })
  const file_id = (await original.json()).data.id
  const oldAlbum = entities + 'actor/' + old.id + '/images'
  const portrait = await send(oldAlbum, { file_id, view_angle: 'FRONT' })
  await send(entity, { expected_references: [], references: [{ role: 'identity', source_kind: 'actor', source_id: old.id,
    source_image_id: portrait.id, file_id, view_angle: 'FRONT' }] }, 'PATCH')
  const looks = entity + '/looks'
  const upload = await page.request.post(looks + '/uploads', { multipart: { file: await image('工装', 'gold') } })
  const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  if (!look.images[0].actor_id) await send(looks + '/' + look.id + '/images/' + look.images[0].id + '/actor', { actor_id: old.id }, 'PUT')
  const preserved = async () => [await send(looks), await send(oldAlbum), (await send(entity)).references,
    await send(entities + 'character/' + other.id)]
  let before = await preserved()
  const writes = []
  page.on('request', request => {
    if (request.url().endsWith('/actor/image-source') || request.url().endsWith('/default-actor')) writes.push(request.postDataJSON())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const { submit } = appearanceSelection({ page, api, studio, send, button })
  const prepare = async (current, name) => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('默认演员 · ' + current).click()
    await button('智能创建演员').click()
    const [photo] = await submit('清瘦，短发', [])
    await button('选用这张图片').click()
    await page.getByRole('textbox', { name: '演员姓名' }).fill(name)
    const cast = page.getByRole('checkbox', { name: '同时选用为「林渡」的默认演员' })
    await cast.waitFor({ timeout: 4000 })
    assert.equal(await cast.isChecked(), false)
    return { photo, cast }
  }
  const first = await prepare(old.name, '江涛')
  await button('确认创建演员').click()
  await page.getByText('演员已创建，请在选角时另行选择。').waitFor({ timeout: 4000 })
  assert.equal((await send(entity)).default_actor_id, old.id)
  const actors = async () => (await send(entities + 'actor?project_id=' + project.id)).items
  const actor = async (name, selected) => {
    const records = (await actors()).filter(row => row.name === name)
    assert.equal(records.length, 1)
    const [row] = records
    const photos = (await send(entities + 'actor/' + row.id + '/images')).items.filter(item => item.file_id)
    assert.deepEqual(photos.map(item => item.file_id), [selected.photo.file])
    return row
  }
  const firstActor = await actor('江涛', first)
  assert.equal(writes.length, 1)
  const second = await prepare(old.name, '江山')
  await second.cast.check()
  await button('创建并选用').click()
  await button('默认演员 · 江山').waitFor({ timeout: 5000 })
  await page.getByText('演员「江山」已建档并选用。').waitFor({ timeout: 4000 })
  const secondActor = await actor('江山', second)
  assert.equal((await send(entity)).default_actor_id, secondActor.id)
  assert.deepEqual(await preserved(), before)
  const third = await prepare('江山', '张晨')
  await third.cast.check()
  const peer = await device({ viewport: { width: 1440, height: 900 } })
  const { send: change } = storyboardRequests(peer, controls)
  await peer.goto(origin + '/projects/' + project.id + '?tab=roles')
  await peer.getByRole('button', { name: '林渡', exact: true }).click()
  await peer.getByRole('button', { name: '默认演员 · 江山' }).waitFor()
  const description = '林渡隐瞒巡夜身份'
  const settings = { description, expected_settings: { description: (await send(entity)).description } }
  await page.route('**/actor/image-source', async route => {
    const receipt = await route.fetch()
    assert.ok(receipt.ok())
    await actor('张晨', third)
    assert.equal((await change(entity)).default_actor_id, secondActor.id)
    await assignActor(change, entity, firstActor.id)
    await editLook(change, looks + '/' + look.id, { description: '铜扣工装' })
    await send(entity, settings, 'PATCH')
    assert.equal((await send(entity)).default_actor_id, firstActor.id)
    before = await preserved()
    assert.equal(before[0][0].description, '铜扣工装')
    recordEvidence({ created: receipt.status(), peerChoice: firstActor.id })
    await route.fulfill({ response: receipt })
  }, { times: 1 })
  const castWrite = async (label, expected) => {
    const pending = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT', { timeout: 8000 })
    await button(label).click()
    const response = await pending
    assert.equal(response.status(), expected, await response.text())
    return response.request().postDataJSON()
  }
  const failed = await castWrite('创建并选用', 409)
  assert.equal(failed.expected_actor_id, secondActor.id)
  const thirdActor = await actor('张晨', third)
  assert.equal((await send(entity)).default_actor_id, firstActor.id)
  const dialog = page.getByRole('dialog', { name: '选择本项目演员' })
  await dialog.getByText('演员「张晨」已建档，请核对选角结果。').waitFor({ timeout: 4000 })
  await dialog.getByText('默认演员 · 江涛').waitFor()
  await dialog.getByText('默认演员 · 张晨').waitFor()
  await send(controls, { subject: ['default', 'admin'], denied_actions: ['update'] })
  const forbidden = await castWrite('核对后保存', 403)
  assert.equal((await send(entity)).default_actor_id, firstActor.id)
  await send(controls, { subject: ['default', 'admin'] })
  const selected = await castWrite('核对后保存', 200)
  assert.deepEqual(selected, forbidden)
  assert.deepEqual([selected.actor_id, selected.expected_actor_id], [thirdActor.id, firstActor.id])
  await button('默认演员 · 张晨').waitFor({ timeout: 5000 })
  assert.equal((await send(entity)).default_actor_id, thirdActor.id)
  assert.deepEqual(await preserved(), before)
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('默认演员 · 张晨').waitFor()
  await assignActor(change, entity, null)
  const replay = await page.request.put(entity + '/default-actor', { data: selected })
  assert.equal(replay.status(), 200, await replay.text())
  assert.equal((await send(entity)).default_actor_id, null)
  await page.goto(origin + '/projects/' + project.id + '?tab=roles')
  await button('林渡').click()
  await button('默认演员 · 未选角').waitFor({ timeout: 5000 })
  assert.equal((await send(entity)).default_actor_id, null)
  assert.deepEqual(await preserved(), before)
  assert.equal((await change(entity)).description, description)
  assert.equal((await actors()).length, 4)
  await actor('张晨', third)
  assert.deepEqual(writes.map(row => row.name ?? row.actor_id),
    ['江涛', '江山', secondActor.id, '张晨', thirdActor.id, thirdActor.id, thirdActor.id])
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 3)
  assert.deepEqual(calls, [])
  recordEvidence({ project: project.id, character: role.id, actors: (await actors()).map(item => item.id),
    selected, replay: replay.status(), images: media_calls.length, calls })
} finally {
  await cleanup()
}
