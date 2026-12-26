import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, device, cleanup } = await storyRuntime({
  prefix: 's05a4_t49-', port: 25492, apiPort: 25493,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: 'kling' },
})
const record = data => process.stdout.write(JSON.stringify(data) + '\n')
try {
  const browser = () => device({ viewport: { width: 1440, height: 900 } })
  const page = await browser()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const peer = storyboardRequests(await browser(), controls)
  const subject = ['default', 'admin']
  const control = data => peer.send(controls, data)
  const until = async predicate => {
    for (let i = 0; i < 160; i++) {
      if (await predicate()) return
      await page.waitForTimeout(150)
    }
    assert.fail(String(predicate))
  }
  const actors = studio + '/entities/actor'
  const project = () => send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actor = project_id => send(actors, { id: crypto.randomUUID(), project_id, name: '江涛', hair: '黑发' })
  const target = await project()
  const elsewhere = await project()
  const library = await actor(null)
  const foreign = await actor(elsewhere.id)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: target.id, name: '林渡', description: '巡夜人',
  })
  const looks = studio + '/entities/character/' + role.id + '/looks'
  const file = { name: 'blue.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 64 } }) }
  const upload = await page.request.post(looks + '/uploads', { multipart: { file } })
  assert.ok(upload.ok(), await upload.text())
  const look = await send(looks + '/confirm-uploads', {
    name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }],
  })
  const source = look.images[0]
  const download = studio + '/files/' + source.file_id + '/download'
  const denied = async request => {
    const response = await request
    assert.ok([403, 404].includes(response.status()), await response.text())
    record({ path: response.url(), denied: response.status() })
  }
  const copy = () => page.request.post(actors + '/image-source', { data: {
    id: crypto.randomUUID(), project_id: target.id, name: library.name, source_id: library.id,
    expected_actor_fields: { hair: '黑发' }, expected_profile_images: [],
  } })
  for (const action of ['read', 'create']) {
    await control({ subject, denied_actions: [action] })
    await denied(copy())
  }
  await control({ subject: ['default', 'artist'], denied_projects: [elsewhere.id] })
  await denied(page.request.get(actors + '/' + foreign.id))
  const copied = await copy()
  assert.ok(copied.ok(), await copied.text())
  const local = (await copied.json()).data
  assert.equal(local.project_id, target.id)
  assert.notEqual(local.id, library.id)
  await control({ subject: ['another', 'admin'] })
  const twin = await actor((await project()).id)
  assert.equal(twin.name, local.name)
  await actor(null)
  for (const path of [actors + '/' + local.id, actors + '/' + library.id, download, looks]) {
    await denied(page.request.get(path))
  }
  await control({ subject })
  assert.deepEqual(await (await page.request.get(download)).body(), file.buffer)
  const jobs = looks + '/' + look.id + '/tasks'
  const submit = edit_instruction => page.request.post(jobs, { data: {
    request_id: crypto.randomUUID(), view_angle: 'FRONT', model_id: 'story-image-model',
    mode: 'edit', look_image_id: source.id, edit_instruction,
  } })
  const accept = async instruction => {
    const response = await submit(instruction)
    assert.ok(response.ok(), await response.text())
    return (await response.json()).data.task_id
  }
  const task = id => api + '/api/v1/film/tasks/' + id + '/result'
  const read = id => send(task(id))
  const media = async () => (await control()).media_calls
  for (const action of ['update', 'execute']) {
    await control({ subject, denied_actions: [action], pause_worker: true })
    await denied(submit('增加银扣'))
  }
  await control({ subject })
  const pending = await accept('增加银扣')
  const stop = async id => {
    await until(async () => (await read(id)).status === 'failed')
    const result = await read(id)
    record({ id, result })
    assert.equal(result.error_code, 'task_access_denied')
    assert.deepEqual(result.outputs, [])
  }
  await control({ hold_execution: pending, allow_checks: 1, pause_worker: false })
  await until(async () => (await control()).execution_checks === 2)
  await control({ subject, unavailable_actions: ['execute'], hold_execution: null })
  await until(async () => (await control()).unavailable_checks >= 2)
  assert.equal((await read(pending)).status, 'running')
  assert.deepEqual(await media(), [])
  await control({ subject, denied_actions: ['execute'] })
  await stop(pending)
  await control({ subject, media_hold: false, hold_first_poll: true })
  const late = await accept('增加腰带')
  await until(async () => (await media()).some(call => call.held))
  const sent = await media()
  assert.equal(sent.length, 2)
  assert.equal(sent[0].submit, sent[1].poll)
  assert.equal(sent[0].body.contents[0].text, (await read(late)).look_basis.execution_prompt)
  await control({ subject, restart_worker: 'takeover', denied_actions: ['execute'] })
  await stop(late)
  await control({ subject, hold_first_poll: false })
  await until(async () => (await control()).late_worker_done)
  await control({ restart_worker: true })
  await until(async () => (await control()).restarts === 2)
  for (const id of [pending, late]) await stop(id)
  const final = (await send(looks + '?include_pending=true'))[0]
  record({ final, calls: await media() })
  assert.deepEqual(final.images, look.images)
  assert.equal(final.tasks.length, 2)
  assert.equal((await media()).length, 2)
  assert.ok((await media())[1].returned)
  assert.deepEqual((await control()).calls, [])
  // 复权后由原发起人明确提交新请求，核对正式成果和三份任务输入分别受保护。
  const done = await accept('增加衣领')
  await until(async () => (await read(done)).status === 'succeeded')
  const original = await read(done)
  const output = original.outputs[0]
  assert.equal(output.delivery_status, 'published')
  assert.ok(original.look_basis.execution_prompt.includes('增加衣领'))
  const fileUrl = studio + '/files/' + output.file_id
  const history = looks + '?include_pending=true'
  const published = (await send(history))[0]
  assert.equal(published.images.length, 2)
  assert.equal(published.tasks.length, 3)
  assert.equal(published.tasks.find(item => item.task_id === done).generation.file_id, output.file_id)
  const bytes = await (await page.request.get(fileUrl + '/download')).body()
  assert.ok(bytes.length)
  await control({ subject, denied_projects: [target.id] })
  for (const path of [history, task(done)]) await denied(page.request.get(path))
  // 租户管理员仍有独立文件读取依据，普通成员失去最后一条依据时才禁止读取。
  assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), bytes)
  await control({ subject: ['default', 'artist'], denied_projects: [target.id] })
  await denied(page.request.get(fileUrl + '/download'))
  for (const user of ['reader', 'artist']) {
    await control({ subject: ['default', user] })
    const shared = (await send(history))[0]
    assert.ok(shared.tasks.every(item => !item.generation))
    assert.deepEqual(await (await page.request.get(fileUrl + '/download')).body(), bytes)
    const fileInfo = await send(fileUrl)
    assert.ok(fileInfo.visible_usage_count >= 1)
    const results = await Promise.all([pending, late, done].map(read))
    assert.equal(results[2].outputs[0].file_id, output.file_id)
    for (const result of results) assert.equal(result.look_basis, undefined)
    const visible = JSON.stringify({ shared, results, fileInfo })
    for (const secret of ['增加银扣', '增加腰带', '增加衣领', 'execution_prompt']) assert.ok(!visible.includes(secret), secret)
    record({ user, shared, results, fileInfo })
  }
  await control({ subject })
  assert.deepEqual((await read(done)).look_basis, original.look_basis)
  assert.deepEqual((await send(history))[0].images, published.images)
  const calls = await media()
  record({ original, calls })
  assert.equal(calls.filter(call => call.submit).length, 2)
  assert.equal(calls.filter(call => call.download).length, 1)
  assert.deepEqual((await control()).calls, [])
} finally { await cleanup() }
