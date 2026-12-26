// 样本 H。已有套别的生成仍向该套新增图片，保留本次实际演员。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { editLook } from './lookConfirmations.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t28look-', port: 28328, apiPort: 29328,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '渡口', style: '真人都市' })
  const create = (kind, name, extra = {}) => send(studio + '/entities/' + kind, {
    project_id: project.id, id: crypto.randomUUID(), name, ...extra,
  })
  const actor = await create('actor', '江涛')
  const next = await create('actor', '张河')
  const role = await create('character', '林渡', { default_actor_id: actor.id })
  const entity = studio + '/entities/character/' + role.id
  const looks = entity + '/looks'
  const file = { name: 'look.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 90, height: 96 } }) }
  const upload = await page.request.post(looks, { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file,
  } })
  assert.ok(upload.ok(), await upload.text())
  const look = (await upload.json()).data
  const target = looks + '/' + look.id
  const source = look.images[0]
  await editLook(send, target, { references: [{ role: 'design', file_id: source.file_id }] })
  const peer = await device({ viewport: { width: 1024, height: 768 } })
  const { send: change } = storyboardRequests(peer, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  page.setDefaultTimeout(8000)
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button(role.name).click()
    await button('定妆照').click()
  }
  await open()
  await button('生成定妆照').click()
  await button('本次演员 · 未选角').click()
  await page.getByRole('radio', { name: actor.name, exact: true }).check()
  await button('确认选择').click()
  await button('本次演员 · 江涛').waitFor()
  await page.getByLabel('本次附加要求').fill('蓝色工装')
  await button('预览提示词').click()
  const prompt = await page.getByLabel('最终提示词').inputValue()
  assert.match(prompt, /蓝色工装/)
  await send(controls, { media_hold: true })
  const [submission] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === new URL(target).pathname + '/tasks'),
    button('生成').last().click(),
  ])
  assert.ok(submission.ok(), await submission.text())
  const { task_id } = (await submission.json()).data
  const submitted = submission.request().postDataJSON()
  assert.equal(submitted.actual_actor_id, actor.id)
  const calls = async () => (await send(controls)).media_calls
  for (let i = 0; i < 100 && !(await calls()).length; i++) await page.waitForTimeout(100)
  const [received] = await calls()
  assert.equal(received.body.prompt, prompt)
  assert.deepEqual(received.body.images, [{ image_url: 'data:image/png;base64,' + file.buffer.toString('base64') }])
  await change(entity + '/default-actor', { actor_id: next.id, expected_actor_id: actor.id }, 'PUT')
  await editLook(change, target, { references: [] })
  const [before] = await change(looks)
  assert.equal((await peer.request.post(target + '/remove', { data: before })).status(), 409)
  await send(controls, { media_hold: false })
  await page.getByText('生成成功', { exact: true }).first().waitFor({ timeout: 20000 })
  const [saved] = await send(looks)
  assert.equal(saved.id, look.id)
  assert.equal(saved.character_id, role.id)
  assert.equal(saved.images.length, 2)
  assert.deepEqual(saved.images.find(m => m.id === source.id), source)
  const generated = saved.images.find(m => m.id !== source.id)
  assert.equal(generated.actual_actor.id, actor.id)
  assert.ok(!generated.is_primary && !generated.is_view_default)
  const [output] = (await send(api + '/api/v1/film/tasks/' + task_id + '/result')).outputs
  assert.equal(output.delivery_status, 'published')
  assert.equal(output.file_id, generated.file_id)
  const download = await page.request.get(studio + '/files/' + output.file_id + '/download')
  assert.equal((await download.body()).readUInt32BE(16), 81)
  assert.equal((await send(entity)).default_actor_id, next.id)
  await open()
  await page.getByText('实际演员 · 江涛', { exact: true }).waitFor()
  assert.deepEqual(await send(looks), [saved])
  // 活动时不能删除，终态后明确移除，再按原号重放不能恢复或改投同名套。
  const removed = await peer.request.post(target + '/remove', { data: saved })
  assert.ok(removed.ok(), await removed.text())
  const replacement = await change(looks + '/prepare', { name: look.name, request_id: crypto.randomUUID() })
  assert.notEqual(replacement.id, look.id)
  const replay = await peer.request.post(target + '/tasks', { data: submitted })
  assert.equal(replay.status(), 409, await replay.text())
  const current = await send(looks + '?include_pending=true')
  assert.deepEqual(current.map(row => row.id), [replacement.id])
  assert.deepEqual(current[0].images, [])
  assert.deepEqual(current[0].tasks, [])
  assert.equal((await calls()).length, 1)
  assert.deepEqual((await send(controls)).calls, [])
  recordEvidence({ task_id, role: role.id, look: look.id, original: actor.id, current: next.id, output })
} finally { await cleanup() }
