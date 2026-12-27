import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  env: { CHAPTER_IDENTITY_TEST: '1', PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1' },
  prefix: 'jellyfish-s05a4-t44-', port: 25442, apiPort: 25443,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  await page.context().addInitScript(() => { window.__ENV = { BACKEND_URL: window.location.origin } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const { id } = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: crypto.randomUUID(), style: '真人都市',
  })
  const roles = studio + '/entities/character'
  const create = name => send(roles, { id: crypto.randomUUID(), project_id: id, name })
  const source = await create('林渡')
  const target = await create('叶青')
  const url = roles + '/' + source.id + '/looks'
  const other = roles + '/' + target.id + '/looks'
  await page.setContent('<body style="background:teal">造型</body>')
  const file = { name: 'teal.png', mimeType: 'image/png', buffer: await page.screenshot() }
  const upload = await page.request.post(studio + '/files/upload', { multipart: { file, project_id: id } })
  assert.ok(upload.ok(), await upload.text())
  const file_id = (await upload.json()).data.id
  const path = studio + '/files/' + file_id
  const preview = async () => {
    await page.goto(origin + '/files')
    await page.getByRole('button', { name: /预览teal/ }).click()
  }
  await preview()
  await page.getByText('未使用 · 0 处').waitFor()
  assert.equal((await send(path)).usage_count, 0)
  const choice = () => ({ file_id, upload_id: crypto.randomUUID(), view_angle: 'LEFT' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: id, name: '江涛' })
  const performer = actors + '/' + actor.id
  const role = roles + '/' + source.id
  await assignActor(send, role, actor.id)
  const work = await send(url + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(), images: [{ ...choice(), actual_actor_id: actor.id }],
  })
  const base = url + '/' + work.id
  const image_id = work.images[0].id
  const derived = await send(base + '/derive', {
    name: '夜班', target_character_id: target.id, request_id: crypto.randomUUID(), images: [{ image_id, file_id, actor_id: actor.id }],
  })
  const review = async entity => entity + '?review=' + (await send(entity + '/removal')).review
  assert.equal((await page.request.delete(await review(performer))).status(), 409)
  await assignActor(send, role, null)
  console.log(await send(performer + '/removal'))
  assert.equal((await page.request.delete(performer)).status(), 409)
  const stale = await review(performer)
  await send(other + '/borrowed', {
    source_character_id: source.id, look_id: work.id, image_id, file_id, purpose: '袖口细节',
  })
  await page.goto(origin + '/projects/' + id + '?tab=roles')
  await page.getByRole('button', { name: '林渡更多操作' }).click()
  await page.getByRole('menuitem', { name: '删除角色' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/工装.*叶青/).waitFor()
  assert.ok(await dialog.getByRole('button', { name: '删除角色' }).isDisabled())
  assert.equal((await page.request.delete(await review(role))).status(), 409)
  assert.equal((await page.request.post(base + '/remove', { data: work })).status(), 409)
  const last = () => page.request.delete(base + '/images/' + image_id, { data: work })
  const blocked = await last()
  assert.equal(blocked.status(), 409)
  assert.match(await blocked.text(), /叶青.*袖口细节/)
  assert.deepEqual((await send(url))[0].images, work.images)
  await send(other + '/borrowed/' + image_id, undefined, 'DELETE')
  assert.equal((await last()).status(), 200)
  assert.deepEqual(await send(url), [])
  assert.equal((await page.request.delete(stale)).status(), 409)
  await send(await review(role), undefined, 'DELETE')
  await create(source.name)
  assert.equal((await send(performer)).name, actor.name)
  assert.deepEqual((await send(other))[0].images, derived.images)
  assert.deepEqual((await send(performer + '/removal')).performer_credits, ['叶青 · 夜班'])
  await send(await review(performer), undefined, 'DELETE')
  await send(actors, { id: crypto.randomUUID(), project_id: id, name: actor.name })
  const [kept] = await send(other)
  assert.equal(kept.images[0].actual_actor.id, actor.id)
  assert.equal(kept.images[0].file_id, file_id)
  assert.equal((await send(path)).usage_count, 1)
  await preview()
  await page.getByRole('link', { name: /叶青.*夜班/ }).waitFor()
  assert.deepEqual(await (await page.request.get(path + '/download')).body(), file.buffer)
  assert.deepEqual((await send(controls)).media_calls, [])
  assert.equal(kept.derived_from.character_id, source.id)
  assert.equal(kept.derived_from.look_id, work.id)
  console.log({ image_id, file_id, actor: actor.id, kept })

  // 同一原件再建一套。任务运行时核对删除，成功交付后重新确认扩大了的范围。
  const trial = await send(other + '/confirm-uploads', {
    name: '试装', request_id: crypto.randomUUID(), images: [choice()],
  })
  const current = other + '/' + trial.id
  const member = trial.images[0].id
  const waitFor = async check => {
    for (let i = 0; i < 150; i++) {
      const value = await check()
      if (value) return value
      await page.waitForTimeout(150)
    }
    assert.fail('未等到任务状态变化')
  }
  await send(controls, { media_hold: true })
  const { task_id } = await send(current + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', mode: 'edit',
    look_image_id: member, view_angle: 'LEFT', edit_instruction: '左肩加银扣',
  })
  const remove = data => page.request.post(current + '/remove', { data })
  try {
    await waitFor(async () => (await send(controls)).media_calls.length)
    const response = await remove(trial)
    assert.equal(response.status(), 409)
    assert.match(await response.text(), /仍在生成/)
    assert.equal((await page.request.delete(current + '/images/' + member, { data: trial })).status(), 409)
    assert.match((await send(roles + '/' + target.id + '/removal')).blockers.join(), /任务/)
    await send(controls, { subject: ['default', 'reader'] })
    const denied = await remove(trial)
    assert.equal(denied.status(), 403)
    assert.ok(!(await denied.text()).includes(task_id))
  } finally {
    await send(controls, { subject: ['default', 'admin'], media_hold: false })
  }
  const updated = await waitFor(async () => {
    const row = (await send(other + '?include_pending=true')).find(item => item.id === trial.id)
    return row.tasks.find(task => task.task_id === task_id)?.status === 'succeeded' && row
  })
  assert.equal(updated.images.length, 2)
  assert.equal((await remove(trial)).status(), 409)
  assert.equal((await remove(updated)).status(), 200)
  assert.deepEqual(await send(other), [kept])
  const after = await send(path)
  console.log(after.visible_usage_count, after.usage_count, after.task_locations, after.asset_locations)
  assert.equal(after.visible_usage_count, 1)
  assert.deepEqual(after.asset_locations.map(row => row.look_image_id), [kept.images[0].id])
  assert.equal(after.can_request_deletion, false)
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  const { body } = media_calls[0]
  assert.equal(body.images.length, 1)
  assert.deepEqual(Buffer.from(body.images[0].image_url.split(',')[1], 'base64'), file.buffer)
  assert.match(body.prompt, /左肩加银扣/)
  console.log({ task_id, trial: trial.id, delivered: updated.images, body: { ...body, images: undefined } })
} finally {
  await cleanup()
}
