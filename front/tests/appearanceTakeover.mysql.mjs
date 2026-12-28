// 样本 N。第一次关闭整个服务，第二次保留旧轮询的在途回执并启动新的 Worker 接管。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const record = event => process.stdout.write(JSON.stringify(event) + '\n')
const subject = ['default', 'artist']
const start = async phase => {
  const runtime = await storyRuntime({
    prefix: 's05a3_t38-', port: 28338, apiPort: 29338,
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase, PORTRAIT_TAKEOVER: '1' },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, control: data => send(controls, data) }
}
async function until(read) {
  for (let i = 0; i < 180; i++) {
    if (await read()) return
    await delay(150)
  }
  assert.fail(String(read))
}

const { studio, api, origin, page, send, control, cleanup } = await start('kling')
const actors = studio + '/entities/actor'
const tasks = api + '/api/v1/film/tasks'
const project = { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' }
const actor = { id: crypto.randomUUID(), project_id: project.id, name: '江涛', hair: '黑发' }
const images = actors + '/' + actor.id + '/images'
const result = id => tasks + '/' + id + '/result'
const portraitText = '黑发青年'
const candidateText = '青年短发，鼻梁有一颗小痣'
const submit = async (page, portrait) => {
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  if (portrait) {
    await button(actor.name).first().click()
    await page.locator('input[value="江涛"]').waitFor()
    await button('直接补图').click()
    await page.getByRole('textbox', { name: '外貌要求', exact: true }).fill(portraitText)
    await page.getByRole('combobox', { name: '视角 1' }).click()
    await page.locator('.ant-select-item-option:visible').getByText('侧面', { exact: true }).click()
  } else {
    await button('新建').first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    await page.getByRole('textbox', { name: '外貌要求' }).fill(candidateText)
  }
  const posted = page.waitForResponse(r => r.request().method() === 'POST' &&
    (portrait ? r.url().includes('/actor-portraits/') : r.url().endsWith('/appearance-candidates')))
  await button(portrait ? '生成并补入档案' : '生成候选').click()
  const response = await posted
  assert.equal(response.status(), 201, await response.text())
  return {
    id: (await response.json()).data.task_id,
    data: response.request().postDataJSON(),
    key: response.request().headers()['idempotency-key'],
  }
}
let queued, initial, request
try {
  await send(studio + '/projects', project)
  await send(actors, actor)
  await control({ subject, pause_worker: true })
  request = await submit(page, false)
  queued = request.id
  assert.ok(request.key)
  initial = await send(result(queued))
  assert.equal(initial.status, 'queued')
  assert.deepEqual((await control()).media_calls, [])
  assert.deepEqual((await control()).calls, [])
  record({ project, queued, request: request.key, initial: initial.metadata })
} finally {
  await cleanup()
}

const next = await start('resume')
try {
  const { send: read, page: tab, control: update } = next
  await update({ subject })
  await until(async () => (await update()).restarts === 1)
  assert.equal((await read(result(queued))).status, 'queued')
  await update({ pause_worker: false, media_hold: false })
  await until(async () => (await read(result(queued))).status === 'succeeded')
  const recovered = await read(result(queued))
  const original = initial.metadata.appearance_candidate
  assert.equal(original.appearance, candidateText)
  assert.equal(recovered.initiator_user_id, 'artist')
  const snapshot = recovered.metadata.appearance_candidate
  for (const key of ['creation_id', 'batch_id', 'appearance', 'execution_prompt', 'project_id', 'model_id']) {
    assert.equal(snapshot[key], original[key])
  }
  assert.equal(recovered.outputs.length, 1)
  assert.equal(recovered.outputs[0].delivery_reason, 'appearance_candidate')
  const first = (await update()).media_calls
  record({ queued, recovered: recovered.outputs, first })
  assert.equal(first.filter(c => c.submit).length, 1)
  assert.equal(first.filter(c => c.download).length, 1)
  await update({ hold_first_poll: true })
  const { id: accepted, key: acceptedKey } = await submit(tab, true)
  await until(async () => (await update()).media_calls.some(c => c.held))
  const before = await read(result(accepted))
  assert.equal(before.status, 'running')
  assert.equal(before.metadata.appearance_candidate.external_status, 'accepted')
  assert.equal(before.metadata.appearance_candidate.appearance, portraitText)
  assert.equal(before.initiator_user_id, 'artist')
  const prior = (await update()).media_calls
  record({ accepted, request: acceptedKey, before: before.metadata, prior })
  const remote = prior.findLast(c => c.submit).submit
  assert.equal(prior.find(c => c.held).poll, remote)
  await read(actors + '/' + actor.id, { hair: '银发', expected_settings: { hair: '黑发' } }, 'PATCH')
  await update({ restart_worker: 'takeover' })
  await until(async () => (await read(result(accepted))).status === 'succeeded')
  const delivered = await read(result(accepted))
  assert.equal(delivered.outputs.length, 1)
  assert.equal(delivered.outputs[0].delivery_status, 'published')
  const afterSuccess = await read(tasks + '/' + accepted + '/cancel', {})
  assert.equal(afterSuccess.status, 'succeeded')
  record({ accepted, afterSuccess })
  const members = await read(images)
  assert.deepEqual(members.items.filter(i => i.file_id).map(i => i.file_id), [delivered.outputs[0].file_id])
  const [side] = members.items.filter(i => i.file_id)
  assert.equal(side.view_angle, 'LEFT')
  assert.ok(side.is_primary && side.is_view_default)
  await read(images + '/' + side.id, {
    view_angle: 'BACK', expected: { file_id: side.file_id, view_angle: 'LEFT', source_default: side.id, target_default: null },
  }, 'PATCH')
  const corrected = await read(images)
  assert.equal(corrected.items.find(i => i.id === side.id).view_angle, 'BACK')
  await update({ hold_first_poll: false })
  await until(async () => (await update()).late_worker_done)
  assert.deepEqual((await read(result(accepted))).outputs, delivered.outputs)
  assert.deepEqual(await read(images), corrected)
  assert.equal((await read(actors + '/' + actor.id)).hair, '银发')
  assert.equal(delivered.initiator_user_id, 'artist')
  const basis = delivered.metadata.appearance_candidate
  assert.equal(basis.portrait_actor_id, actor.id)
  assert.equal(basis.view.angle, 'LEFT')
  assert.equal(basis.execution_prompt, before.metadata.appearance_candidate.execution_prompt)
  const { media_calls: media, calls, restarts } = await update()
  record({ delivered: delivered.outputs, side, media })
  assert.equal(restarts, 2)
  assert.deepEqual(calls, [])
  const requests = media.filter(c => c.submit).map(c => c.body)
  assert.deepEqual(requests.map(body => body.contents), [original.execution_prompt, basis.execution_prompt]
    .map(text => [{ type: 'prompt', text }]))
  assert.deepEqual(requests.map(body => body.settings.n), [1, 1])
  assert.deepEqual(media.filter(c => c.poll).map(c => c.poll), [first[0].submit, remote, remote])
  assert.ok(media.find(c => c.held).returned)
  assert.equal(media.filter(c => c.download).length, 2)
  for (const [id, output] of [[first[0].submit, recovered.outputs[0]], [remote, delivered.outputs[0]]]) {
    const records = (await update()).media_calls.filter(c => c.download === '/' + id + '.png')
    assert.equal(records.length, 1)
    const file = studio + '/files/' + output.file_id
    const detail = await read(file)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.visible_usage_count, id === remote ? 1 : 0)
    const bytes = await tab.request.get(file + '/download')
    assert.equal(bytes.status(), 200)
    assert.equal(createHash('sha256').update(await bytes.body()).digest('hex'), records[0].digest)
  }
  await tab.goto(origin)
  await tab.getByRole('button', { name: '任务中心', exact: true }).click()
  await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = tab.getByRole('dialog', { name: '任务历史' })
  const portrait = history.getByRole('row').filter({ hasText: '演员补图' })
  await portrait.getByRole('button', { name: '查看结果' }).click()
  const detail = tab.getByRole('dialog', { name: '任务结果' })
  await detail.getByText('#' + accepted, { exact: false }).waitFor({ timeout: 4000 })
  await detail.getByText(basis.execution_prompt, { exact: true }).waitFor({ timeout: 4000 })
  const items = (await read(tasks + '?project_id=' + project.id)).items
  assert.equal(items.length, 2)
  for (const [id, type, target] of [[queued, 'appearance_candidate', project.id], [accepted, 'actor_portrait', actor.id]]) {
    const task = items.find(t => t.task_id === id)
    assert.deepEqual([task.target_type, task.target_id, task.project_id], [type, target, project.id])
  }
  for (const other of [['default', 'reader'], ['another', 'admin']]) {
    await update({ subject: other })
    const reads = []
    for (const id of [queued, accepted]) {
      const res = await tab.request.get(result(id))
      assert.ok([403, 404].includes(res.status()), await res.text())
      reads.push(res.status())
    }
    const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
    const replay = await tab.request.post(endpoint, { data: request.data, headers: { 'Idempotency-Key': request.key } })
    assert.ok([403, 404, 409].includes(replay.status()), await replay.text())
    assert.ok(!(await replay.text()).includes(queued))
    // 用同租户只读主体和同一实际模型检验新提交，另一租户没有配置该模型。
    if (other[0] === subject[0]) {
      const fresh = await tab.request.post(endpoint, {
        data: request.data, headers: { 'Idempotency-Key': crypto.randomUUID() },
      })
      assert.equal(fresh.status(), 403, await fresh.text())
    }
    record({ other, reads, replay: replay.status() })
  }
  await update({ subject })
  assert.deepEqual((await update()).media_calls, media)
  assert.deepEqual((await read(tasks + '?project_id=' + project.id)).items.map(t => t.task_id).sort(), [queued, accepted].sort())
  // 样本 Q。新 Worker 仍需原发起人的演员更新资格，旧 HTTP 返回时权限已恢复。
  await update({ hold_first_poll: true })
  const { id: revoked, key: revokedKey } = await submit(tab, true)
  await until(async () => (await update()).media_calls.filter(c => c.held).length === 2)
  const paused = await read(result(revoked))
  assert.equal(paused.metadata.appearance_candidate.external_status, 'accepted')
  const sent = (await update()).media_calls
  assert.equal(sent.at(-1).poll, sent.at(-2).submit)
  await update({ subject, unavailable_actions: ['execute'], restart_worker: 'takeover' })
  await until(async () => (await update()).unavailable_checks >= 2)
  assert.equal((await read(result(revoked))).status, 'running')
  assert.deepEqual((await update()).media_calls, sent)
  await update({ subject, denied_actions: ['update'] })
  await until(async () => (await read(result(revoked))).status === 'failed')
  const stopped = await read(result(revoked))
  assert.equal(stopped.error_code, 'task_access_denied')
  assert.deepEqual(stopped.outputs, [])
  await update({ subject, hold_first_poll: false })
  await until(async () => (await update()).late_worker_done)
  const late = (await update()).media_calls
  assert.deepEqual(late, [...sent.slice(0, -1), { ...sent.at(-1), returned: true }])
  assert.deepEqual(await read(images), corrected)
  assert.equal((await read(result(revoked))).error_code, 'task_access_denied')
  assert.deepEqual((await update()).calls, [])
  assert.equal(late.length, 9)
  assert.equal(sent.at(-2).body.contents[0].text, paused.metadata.appearance_candidate.execution_prompt)
  record({ revoked, request: revokedKey, actor: actor.id, rejected: stopped.error_code, late: late.slice(-2) })

  // 两位执行者均在查原号。旧成功先返回时不可交付，取消先落定时也不可复活。
  for (const oldFirst of [true, false]) {
    const offset = (await update()).media_calls.length
    const receipts = async () => (await update()).media_calls.slice(offset)
    await update({ hold_first_poll: true })
    const { id } = await submit(tab, true)
    await until(async () => (await receipts()).some(c => c.held))
    const remoteId = (await receipts())[0].submit
    assert.ok(remoteId)
    assert.equal((await read(result(id))).metadata.appearance_candidate.external_status, 'accepted')
    await update({ restart_worker: 'takeover', hold_next_poll: true })
    await until(async () => (await receipts()).some(c => c.next))
    assert.equal((await update()).late_worker_done, false)
    const releaseOld = async () => {
      await update({ hold_first_poll: false })
      await until(async () => (await update()).late_worker_done)
    }
    if (oldFirst) {
      await releaseOld()
      const pending = await read(result(id))
      assert.equal(pending.status, 'running')
      assert.deepEqual(pending.outputs, [])
      assert.deepEqual(await read(images), corrected)
    }
    const receipt = await read(tasks + '/' + id + '/cancel', {})
    assert.ok(receipt.cancel_requested)
    assert.equal(receipt.effective_immediately, false)
    await update({ hold_next_poll: false })
    await until(async () => (await read(result(id))).status === 'cancelled')
    if (!oldFirst) await releaseOld()
    const final = await read(result(id))
    const observed = await receipts()
    record({ oldFirst, id, receipt, status: final.status, remoteCancellation: final.remote_cancellation,
      external: final.metadata.appearance_candidate.external_status, observed })
    assert.equal(final.status, 'cancelled')
    assert.deepEqual(final.outputs, [])
    assert.deepEqual(await read(images), corrected)
    assert.deepEqual(observed.slice(1), [
      { poll: remoteId, held: true, returned: true },
      { poll: remoteId, next: true, returned: true },
    ])
  }
  await update({ subject: ['default', 'admin'] })
  assert.equal((await read(studio + '/files?project_id=' + project.id)).pagination.total, 2)
  assert.deepEqual((await update()).calls, [])
} finally {
  await next.cleanup()
}
