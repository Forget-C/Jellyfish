import { assignActor } from './lookConfirmations.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 'jellyfish-s05a4-t26-actor-', port: 25264, apiPort: 25265, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page)
  const project = () => send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const { id } = await project()
  const entities = studio + '/entities/'
  const create = (kind, name, project_id = id) => send(entities + kind, {
    id: crypto.randomUUID(), name, project_id,
  })
  const a = await create('actor', '江涛')
  const b = await create('actor', '吴凡')
  const role = entities + 'character/' + (await create('character', '林渡')).id
  await assignActor(send, role, b.id)
  const looks = role + '/looks'
  const file = { name: '江涛.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = async name => {
    const response = await page.request.post(looks, { multipart: {
      request_id: crypto.randomUUID(), name, view_angle: 'FRONT', file,
    } })
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data
  }
  const work = await upload('工装')
  const dinner = await upload('晚宴')
  const image = look => look.images[0]
  const record = (look, actor_id) => send(looks + '/' + look.id + '/images/' + image(look).id + '/actor', { actor_id }, 'PUT')
  await record(work, a.id)
  const read = async look => (await send(looks)).find(row => row.id === look.id)
    .images.find(member => member.id === image(look).id)
  const snapshot = { id: a.id, name: a.name, origin: 'created' }
  assert.deepEqual((await read(work)).actual_actor, snapshot)
  assert.equal((await read(dinner)).actual_actor, null)
  assert.equal((await send(role)).default_actor_id, b.id)
  const foreign = await create('actor', a.name, (await project()).id)
  const library = await create('actor', a.name, null)
  const photo = await page.request.post(studio + '/files/upload', { multipart: {
    file: { ...file, buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 100 } }) },
  } })
  assert.ok(photo.ok(), await photo.text())
  const member = await send(entities + 'actor/' + library.id + '/images', {
    file_id: (await photo.json()).data.id, view_angle: 'FRONT',
  })
  const reference = { role: 'identity', source_kind: 'actor', source_id: library.id,
    source_image_id: member.id, file_id: member.file_id, view_angle: 'FRONT' }
  await send(role, { expected_references: [], references: [reference] }, 'PATCH')
  for (const actor of [foreign, library]) {
    await assert.rejects(record(dinner, actor.id), /^AssertionError.*422/)
  }
  await send(entities + 'actor/' + a.id, { name: '江帆', expected_settings: { name: a.name } }, 'PATCH')
  await record(work, a.id)
  await assert.rejects(record(work, b.id), /^AssertionError.*409/)
  assert.deepEqual((await read(work)).actual_actor, snapshot)
  assert.equal((await read(dinner)).actual_actor, null)
  const c = await create('actor', a.name)
  await assert.rejects(record({ ...dinner, images: work.images }, b.id), /^AssertionError.*404/)
  const test = await upload('试妆')
  const staged = await page.request.post(looks + '/uploads', { multipart: {
    file: { ...file, buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 160, height: 120 } }) },
  } })
  assert.ok(staged.ok(), await staged.text())
  const added = await send(looks + '/' + work.id + '/uploads', {
    images: [{ upload_id: (await staged.json()).data, view_angle: 'BACK' }],
  })
  const back = { ...added, images: added.images.filter(member => member.view_angle === 'BACK') }
  assert.equal(image(back).actual_actor, null)
  await record(back, b.id)
  assert.equal((await read(back)).actual_actor.id, b.id)
  assert.deepEqual((await read(work)).actual_actor, snapshot)
  const open = async () => {
    await page.goto(origin + '/projects/' + id + '?tab=roles')
    await button('林渡').click()
    await button('定妆照').click()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const select = name => page.locator('button[aria-pressed]').getByText(name, { exact: true }).click()
  const writes = []
  page.on('request', r => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(new URL(r.url()).pathname)
  })
  await open()
  await select('试妆')
  await button('记录实际演员').click({ timeout: 4000 })
  await page.getByRole('radio', { name: a.name, exact: true }).check()
  await button('确认记录').click()
  await page.getByText(c.id, { exact: true }).waitFor()
  await open()
  await select('工装')
  await page.getByText(a.id, { exact: true }).waitFor()
  await page.getByText('实际演员 · 江涛', { exact: true }).waitFor()
  await page.getByText(b.id, { exact: true }).waitFor()
  await page.getByText('实际演员 · 吴凡', { exact: true }).waitFor()
  const profile = button('查看资料 · 江帆')
  await profile.click({ timeout: 5000 })
  const modal = page.getByRole('dialog', { name: '江帆', exact: true })
  await modal.getByRole('button', { name: '返回编辑' }).click()
  await page.context().setOffline(true)
  try {
    await profile.click()
    await page.getByText('暂时无法核对资料，请重新打开').waitFor()
  } finally {
    await page.context().setOffline(false)
  }
  await button('重试').click()
  await profile.waitFor()
  const controls = api + '/test/runtime-controls'
  const operator = storyboardRequests(await device(), controls)
  await operator.send(controls, { subject: ['default', 'admin'], denied_projects: [id] })
  try {
    const denied = page.waitForResponse(response => response.url().endsWith('/entities/actor/' + a.id))
    await profile.click()
    assert.equal((await denied).status(), 403)
    // 项目级撤权会随全局重新核权关闭整个编辑器。
    await profile.waitFor({ state: 'hidden' })
    await page.getByText('江帆', { exact: false }).first().waitFor({ state: 'hidden' })
    assert.equal(await profile.count(), 0)
    assert.equal(await modal.count(), 0)
  } finally {
    await operator.send(controls, { subject: ['default', 'admin'], denied_projects: [] })
  }
  await open()
  await select('晚宴')
  await button('记录实际演员').waitFor()
  assert.deepEqual((await read(work)).actual_actor, snapshot)
  assert.equal((await read(test)).actual_actor.id, c.id)
  assert.equal((await send(role)).default_actor_id, b.id)
  assert.deepEqual(writes, [new URL(looks).pathname + '/' + test.id + '/images/' + image(test).id + '/actor'])
  assert.deepEqual((await send(role)).references, [reference])
  console.log(work.id, dinner.id, snapshot)
} finally {
  await cleanup()
}
