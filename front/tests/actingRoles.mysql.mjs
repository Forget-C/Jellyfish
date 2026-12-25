import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t13-', port: 28113, apiPort: 29113, env: { CHAPTER_IDENTITY_TEST: '1' },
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
  const role = async (name, scope) => studio + '/entities/character/' + (await create('character', name, scope)).id
  const actor = await create('actor', '江涛')
  const second = await create('actor', '张晨')
  const other = await project()
  await assignActor(send, await role('异地角色', other), (await create('actor', '江涛', other)).id)
  const a = await role('青年林渡')
  const b = await role('林海')
  const past = await role('江涛')
  await assignActor(send, past, actor.id)
  await assignActor(send, past, null)
  const tasks = api + '/api/v1/film/tasks'
  const actorUrl = studio + '/entities/actor/' + actor.id
  const trial = await role('仅试妆')
  const image = async (name, color) => {
    await page.setContent('<body style="background:' + color + '">' + name + '</body>')
    return { name: name + '.png', mimeType: 'image/png', buffer: await page.screenshot() }
  }
  const portrait = await image('江涛正面', 'cyan')
  const file = await page.request.post(studio + '/files/upload', { multipart: { file: portrait } })
  assert.ok(file.ok(), await file.text())
  const file_id = (await file.json()).data.id
  const photo = await send(actorUrl + '/images', { file_id, view_angle: 'FRONT' })
  const borrowed = await role('仅借图')
  await send(borrowed, { expected_references: [], references: [{ role: 'identity', source_kind: 'actor', source_id: actor.id,
    source_image_id: photo.id, file_id, view_angle: 'FRONT' }] }, 'PATCH')
  const looks = trial + '/looks'
  const costume = await image('工装', 'gold')
  const upload = await page.request.post(looks + '/uploads', { multipart: { file: costume } })
  assert.ok(upload.ok(), await upload.text())
  const look = await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  await send(looks + '/' + look.id + '/images/' + look.images[0].id + '/actor', { actor_id: actor.id }, 'PUT')
  const files = [file_id, look.images[0].file_id].map(key => studio + '/files/' + key)
  const controls = () => Promise.all([tasks, borrowed, trial, looks, past, ...files].map(url => send(url)))
  const before = await controls()
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async (tab, name) => {
    await page.goto(origin + '/projects/' + id + '?tab=' + tab)
    await button(name).click()
  }
  const cast = async (url, current, next) => {
    await button('默认演员 · ' + current).click()
    await page.getByRole('radio', { name: next.name, exact: true }).check()
    const saved = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
    await button('保存选角').click()
    assert.ok((await saved).ok())
    assert.equal((await send(url)).default_actor_id, next.id)
    await button('默认演员 · ' + next.name).waitFor()
  }
  for (const [name, url] of [['青年林渡', a], ['林海', b]]) {
    await open('roles', name)
    await cast(url, '未选角', actor)
  }
  const list = page.getByRole('region', { name: '当前出演' })
  const check = async names => {
    if (names.length) await list.getByRole('button').first().waitFor({ timeout: 5000 })
    else await list.getByText('暂无出演角色').waitFor({ timeout: 5000 })
    assert.deepEqual((await list.getByRole('button').allTextContents()).sort(), names.sort())
  }
  await open('actors', second.name)
  await check([])
  await open('actors', actor.name)
  await check(['青年林渡', '林海'])
  await page.getByRole('textbox', { name: '外观年龄' }).fill('二十八岁')
  const saved = page.waitForResponse(r => r.url().endsWith('/actor/' + actor.id) && r.request().method() === 'PATCH')
  await button('保存设定').click()
  assert.ok((await saved).ok())
  assert.equal((await send(actorUrl)).age_appearance, '二十八岁')
  await open('actors', actor.name)
  await check(['青年林渡', '林海'])
  await list.getByText('青年林渡').click()
  await cast(a, actor.name, second)
  await page.getByRole('dialog', { name: '青年林渡', exact: true }).getByRole('button', { name: '返回', exact: true }).click()
  await check(['林海'])
  await open('actors', actor.name)
  await check(['林海'])
  await list.getByText('林海').click()
  await button('默认演员 · 江涛').waitFor()
  assert.equal((await send(b)).default_actor_id, actor.id)
  assert.equal((await send(past)).default_actor_id, null)
  assert.deepEqual(await controls(), before)
  for (const [index, url] of files.entries()) {
    assert.deepEqual(await (await page.request.get(url + '/download')).body(), [portrait, costume][index].buffer)
  }
} finally {
  await cleanup()
}
