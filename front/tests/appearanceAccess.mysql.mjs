// 样本 Q。实际补图的权限变化，按服务端核权和提供方收件分隔撤权时间点。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t43-', port: 28343, apiPort: 29343,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', LOOK_ANGLE_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
const until = async check => {
  for (let i = 0; i < 120; i++) {
    if (await check()) return
    await delay(100)
  }
  assert.fail(String(check))
}
const record = item => process.stdout.write(JSON.stringify(item) + '\n')
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const control = changes => send(controls, changes)
  const subject = ['default', 'artist']
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发' })
  const images = actors + '/' + actor.id + '/images'
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const uploaded = await page.request.post(studio + '/files/upload', { multipart: {
    file: { name: 'blue.png', mimeType: 'image/png', buffer }, project_id: project.id,
  } })
  const file = (await uploaded.json()).data.id
  await send(images, { request_id: crypto.randomUUID(), file_id: file, view_angle: 'FRONT' })
  const read = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const button = name => page.getByRole('button', { name, exact: true })
  const submit = async () => {
    await control({ subject, pause_worker: true })
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await button(actor.name).first().click()
    await page.locator('input[value="江涛"]').waitFor()
    await button('直接补图').click()
    await page.getByRole('combobox', { name: '视角 1' }).click()
    await page.locator('.ant-select-item-option:visible').getByText('侧面', { exact: true }).click()
    const posted = page.waitForResponse(r => r.url().includes('/actor-portraits/') && r.request().method() === 'POST')
    await button('生成并补入档案').click()
    const response = await posted
    assert.equal(response.status(), 201, await response.text())
    const id = (await response.json()).data.task_id
    const current = await read(id)
    assert.equal(current.status, 'queued')
    assert.equal(current.initiator_user_id, 'artist')
    const basis = current.metadata.appearance_candidate
    assert.equal(basis.portrait_actor_id, actor.id)
    assert.deepEqual(basis.references.map(ref => ref.file_id), [file])
    await page.goto('about:blank')
    return id
  }
  const hold = async (id, allow) => {
    await control({ hold_execution: id, allow_checks: allow, pause_worker: false })
    await until(async () => (await control()).execution_checks === allow + 1)
    assert.equal((await read(id)).status, 'running')
  }
  const pending = await submit()
  await hold(pending, 1)
  // 原任务已领取。让权限服务在核实参考的项目读取依据时暂不可用。
  await control({ subject, unavailable_actions: ['read'], hold_execution: null })
  await until(async () => (await control()).unavailable_checks > 0)
  await until(async () => (await control()).unavailable_checks >= 2)
  const paused = await control({ subject, unavailable_actions: ['execute'] })
  const state = await read(pending)
  record({ project: project.id, actor: actor.id, file, pending, status: state.status, stage: state.stage,
    error: state.error_code, checks: paused.unavailable_checks })
  assert.equal(state.stage, 'checking_access')
  assert.deepEqual(paused.media_calls, [])
  assert.deepEqual(state.metadata.appearance_candidate.references.map(ref => ref.file_id), [file])
  await control({ subject, denied_actions: ['execute'] })
  await until(async () => (await read(pending)).status === 'failed')
  assert.equal((await read(pending)).error_code, 'task_access_denied')
  const stopped = async id => {
    await until(async () => (await read(id)).status === 'failed')
    const task = await read(id)
    assert.equal(task.error_code, 'task_access_denied')
    record({ id, status: task.status, reason: task.error_code, outputs: task.outputs,
      external: task.metadata.appearance_candidate.external_status })
    return task
  }
  const preSend = await submit()
  // 第一次取材通过，在外发前再次检查执行权限。
  await hold(preSend, 2)
  assert.deepEqual((await control()).media_calls, [])
  await control({ subject, denied_actions: ['execute'], hold_execution: null })
  assert.deepEqual((await stopped(preSend)).outputs, [])
  assert.deepEqual((await control()).media_calls, [])
  const late = await submit()
  await control({ media_hold: true, pause_worker: false })
  await until(async () => (await control()).media_calls.length === 1)
  await control({ subject, denied_actions: ['update'], media_hold: false })
  const afterSend = await stopped(late)
  assert.equal(afterSend.metadata.appearance_candidate.external_status, 'succeeded')
  assert.deepEqual(afterSend.outputs, [])
  const delivery = await submit()
  // 写入后重读校验原件。登记前暂停时不可采用，下一次在正式交付前暂停。
  await hold(delivery, 6)
  assert.deepEqual((await read(delivery)).outputs, [])
  await hold(delivery, 7)
  const archived = await read(delivery)
  record({ delivery, archived: archived.outputs, stage: archived.stage })
  assert.equal(archived.outputs.length, 1)
  await control({ subject, denied_actions: ['execute'], hold_execution: null })
  const denied = await stopped(delivery)
  assert.equal(denied.outputs[0].file_id, archived.outputs[0].file_id)
  await control({ subject, restart_worker: true })
  await until(async () => (await control()).restarts === 1)
  for (const id of [pending, preSend, late, delivery]) {
    assert.equal((await read(id)).error_code, 'task_access_denied')
  }
  assert.deepEqual((await send(images)).items.filter(i => i.file_id).map(i => i.file_id), [file])
  const archivedFile = studio + '/files/' + denied.outputs[0].file_id
  assert.equal((await send(archivedFile)).visible_usage_count, 0)
  assert.equal((await page.request.get(archivedFile + '/download')).status(), 200)
  await control({ subject, denied_projects: [project.id] })
  for (const path of [archivedFile, studio + '/files/' + file, api + '/api/v1/film/tasks/' + delivery + '/result']) {
    assert.equal((await page.request.get(path)).status(), 404)
  }
  // 外发前二次读文件遇短暂故障，原任务恢复后只增加一次调用。
  const resumed = await submit()
  await hold(resumed, 2)
  const earlier = (await control()).unavailable_checks
  await control({ subject, unavailable_actions: ['read'], hold_execution: null })
  await until(async () => (await control()).unavailable_checks >= earlier + 2)
  assert.equal((await control()).media_calls.length, 2)
  await control({ subject })
  await until(async () => (await read(resumed)).status === 'succeeded')
  const done = await read(resumed)
  assert.equal(done.outputs[0].delivery_status, 'published')
  const final = (await send(images)).items.filter(i => i.file_id)
  assert.deepEqual(final.map(i => i.file_id).sort(), [file, done.outputs[0].file_id].sort())
  assert.equal(final.find(i => i.is_primary).file_id, file)
  assert.equal(final.find(i => i.view_angle === 'LEFT' && i.is_view_default).file_id, done.outputs[0].file_id)
  record({ resumed, output: done.outputs[0], members: final.map(i => i.id) })
  const calls = await control()
  assert.equal(calls.media_calls.length, 3)
  assert.deepEqual(calls.calls, [])
  for (const call of calls.media_calls) {
    assert.deepEqual(call.body.images, [{ image_url: 'data:image/png;base64,' + buffer.toString('base64') }])
  }
} finally { await cleanup() }
