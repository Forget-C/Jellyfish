import assert from 'node:assert/strict'
import { queuedWrites } from './personLockRace.mjs'

export async function checkRemovalRace({
  device, page, dialog, read, send, target, controls, second, third, studio, buffers, output, base, role, other, url,
}) {
  const peer = await device({ viewport: { width: 1440, height: 960 } })
  await peer.addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const button = name => peer.getByRole('button', { name, exact: true })
  await peer.goto(new URL('/projects/canvas-project?tab=roles', page.url()).href)
  await button('护士').click()
  await button('定妆照').click()
  await peer.locator('button[aria-pressed]').getByText('晚宴', { exact: true }).click()
  await button('移除图片').click()
  await peer.getByText(/最后一张图片/).waitFor()
  await peer.screenshot({ path: output + '/confirm.png' })
  const last = other.images[0]
  const remove = async () => {
    const response = peer.waitForResponse(r => r.request().method() === 'DELETE' && r.url().endsWith('/images/' + last.id))
    await button('确认移除').click()
    return response
  }
  await dialog.getByRole('radio', { name: /晚宴/ }).check()
  await dialog.getByLabel('参考用途').fill('夜班递水')
  const choose = async () => {
    const response = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(new URL(target).pathname))
    await dialog.getByRole('button', { name: '保存到本次出镜' }).click()
    return response
  }
  const [saved, blocked] = await queuedWrites('character', role, choose, remove)
  assert.equal(saved.status(), 200, await saved.text())
  assert.equal(blocked.status(), 409, await blocked.text())
  const plan = (await saved.json()).data
  assert.deepEqual(await read(target), plan)
  const file = image => studio + '/files/' + image.file_id
  const download = async image => assert.deepEqual(await (await peer.request.get(file(image) + '/download')).body(), buffers.get(image.id))
  const locations = (await read(file(last))).plan_locations
  assert.equal(locations.length, 1)
  const [location] = locations
  assert.equal(location.look_image_id, last.id)
  assert.equal(location.plan_id, plan.id)
  assert.deepEqual([location.scene_id, location.participant_id, location.item_id], ['s1', 'p1', 'i1'])
  assert.equal(location.purpose, '夜班递水')
  const body = saved.request().postDataJSON()
  const replace = image => page.request.put(target, { data: {
    ...body, revision: plan.revision, look_photo: { ...body.look_photo, photo: {
      ...body.look_photo.photo, look_id: base.split('/').at(-1), look_image_id: image.id, file_id: image.file_id,
    } },
  } })
  const retry = () => peer.request.delete(url + '/' + other.id + '/images/' + last.id, { data: blocked.request().postDataJSON() })
  // 首个写入已在角色锁上等待，再收回章节权限。旧确认仍有角色编辑权。
  const [revoked, hidden] = await queuedWrites('character', role, () => replace(second), async () => {
    await send(controls, { subject: ['default', 'admin'], denied_chapter: location.chapter_id })
    return retry()
  })
  assert.equal(revoked.status(), 403, await revoked.text())
  assert.equal(hidden.status(), 409, await hidden.text())
  const restricted = await read(file(last))
  assert.deepEqual(restricted.plan_locations, [])
  assert.equal(restricted.can_request_deletion, false)
  for (const value of [plan.id, location.chapter_id, location.purpose]) {
    assert.ok(!(JSON.stringify(restricted) + await hidden.text()).includes(value))
  }
  await send(controls, { subject: ['default', 'admin'], unavailable_actions: ['update'] })
  assert.equal((await retry()).status(), 503)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await read(target), plan)
  await download(last)
  const drop = image => peer.request.delete(base + '/images/' + image.id)
  const look = async () => (await read(url + '?include_pending=true')).find(row => base.endsWith(row.id))
  const members = (await look()).images
  for (const image of [second, third]) {
    const member = members.find(row => row.id === image.id)
    assert.equal(member.view_angle, 'RIGHT')
    assert.equal(member.is_view_default, false)
    assert.equal(member.is_primary, false)
  }
  const [removed, stale] = await queuedWrites('character', role, () => drop(second), () => replace(second))
  assert.equal(removed.status(), 200, await removed.text())
  assert.equal(stale.status(), 409, await stale.text())
  assert.deepEqual(await read(target), plan)
  assert.deepEqual((await read(file(second))).plan_locations, [])
  await download(second)
  await send(controls, { media_hold: true })
  const edit = image => page.request.post(base + '/tasks', { data: {
    request_id: crypto.randomUUID(), view_angle: 'RIGHT', model_id: 'story-image-model',
    mode: 'edit', look_image_id: image.id, edit_instruction: '增加银扣',
  } })
  const [accepted, retained] = await queuedWrites('character', role, () => edit(third), () => drop(third))
  assert.ok(accepted.ok(), await accepted.text())
  assert.equal(retained.status(), 409, await retained.text())
  const { task_id } = (await accepted.json()).data
  const wait = async readState => {
    for (let i = 0; i < 150; i++) {
      const state = await readState()
      if (state) return state
      await page.waitForTimeout(200)
    }
    assert.fail('未收到受控图片任务回执')
  }
  const calls = async () => (await send(controls)).media_calls
  const call = await wait(async () => (await calls())[0])
  assert.deepEqual(Buffer.from(call.body.images[0].image_url.split(',')[1], 'base64'), buffers.get(third.id))
  assert.equal((await drop(third)).status(), 409)
  await download(third)
  await send(controls, { media_hold: false })
  const done = await wait(async () => (await look()).tasks.find(t => t.task_id === task_id && t.status === 'succeeded'))
  const current = await look()
  assert.equal(done.generation.look_image_id, third.id)
  assert.equal(done.generation.execution_prompt, call.body.prompt)
  const generated = current.images.find(row => row.file_id === done.generation.file_id)
  assert.ok(generated)
  assert.ok(current.images.some(row => row.id === third.id))
  assert.ok(!current.images.some(row => row.id === second.id))
  assert.equal((await calls()).length, 1)
  assert.deepEqual(await read(target), plan)
  assert.deepEqual((await read(file(last))).plan_locations, [location])
  const [gone, rejected] = await queuedWrites('character', role,
    () => drop(generated),
    () => edit(generated))
  assert.equal(gone.status(), 200, await gone.text())
  assert.equal(rejected.status(), 422, await rejected.text())
  assert.match(await rejected.text(), /原图已不可用/)
  assert.equal((await calls()).length, 1)
  const final = await look()
  assert.deepEqual(final.tasks.map(row => [row.task_id, row.status]), [[task_id, 'succeeded']])
  assert.ok(!final.images.some(row => row.id === generated.id))
  assert.deepEqual((await read(file(generated))).plan_locations, [])
  await download(last)
  await download(third)
  await page.getByRole('button', { name: '返回画布列表' }).click()
  await page.getByRole('button', { name: plan.name, exact: true }).click()
  await page.getByText(/夜班递水/).first().waitFor({ state: 'attached', timeout: 15000 })
  await page.screenshot({ path: output + '/retained.png' })
}
