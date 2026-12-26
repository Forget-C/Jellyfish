import assert from 'node:assert/strict'
import { storyboardRequests } from './browser-runtime.mjs'

export async function verifyRevocation({ api, studio, device, page, controls, send, id, plan, detail, taskId, request }) {
  const endpoint = task => api + '/api/v1/film/tasks/' + task + '/result'
  const waitFor = async read => {
    for (let i = 0; i < 120; i++) {
      const value = await read()
      if (value) return value
      await page.waitForTimeout(100)
    }
    assert.fail('协作等待超时')
  }
  const finish = task => waitFor(async () => {
    const result = await send(endpoint(task))
    return !['queued', 'running'].includes(result.status) && result
  })
  const received = async () => (await send(controls)).direction_calls ?? []
  const waitCalls = count => waitFor(async () => (await received()).length >= count)
  // 工具未查询前改变指定场所。与随后两次项目操作权降级分别验证。
  await waitCalls(1)
  await send(studio + '/entities/scene/old', { name: '改建后的老厂' }, 'PATCH')
  await send(controls, { report_mode: 'done' })
  const stale = await finish(taskId)
  assert.equal(stale.status, 'failed')
  assert.equal(stale.usage.plan.requests, 1)
  assert.equal(stale.usage.plan.tools, 0)
  assert.equal((await received()).length, 1)
  assert.doesNotMatch(JSON.stringify(await received()), /老厂|薄雾漫过/)
  const jobs = detail + '/direction-tasks'
  const editor = detail + '/editor'
  const authorize = () => ({ ...request, request_id: crypto.randomUUID() })
  const admin = (policy = {}) => send(controls, { subject: ['default', 'admin'], ...policy })
  const denied = async (promise, codes = [403, 404]) => {
    const reply = await promise
    assert.ok(codes.includes(reply.status()), reply.url() + ' ' + reply.status())
    assert.doesNotMatch(await reply.text(), /清晨的空寂|薄雾漫过|远处鸟鸣|老厂/)
  }
  const submit = data => page.request.post(jobs, { data })
  const save = data => page.request.put(detail, { data })
  await admin({ read_only: true })
  assert.equal((await send(endpoint(taskId))).status, 'failed')
  await denied(submit(authorize()))
  await admin({ denied_projects: ['canvas-project'] })
  await denied(submit(authorize()))
  await admin({ pause_worker: true })
  const queued = await send(jobs, authorize())
  assert.equal((await send(endpoint(queued.task_id))).status, 'queued')
  await admin({ read_only: true, pause_worker: false })
  assert.equal((await finish(queued.task_id)).status, 'failed')
  assert.equal((await received()).length, 1)
  await admin({ report_mode: 'hold-scope' })
  const query = await send(jobs, authorize())
  await waitCalls(2)
  await admin({ read_only: true, report_mode: 'done' })
  const stopped = await finish(query.task_id)
  assert.equal(stopped.status, 'failed')
  assert.equal(stopped.usage.plan.requests, 2)
  assert.equal(stopped.usage.plan.tools, 0)
  assert.equal((await received()).length, 2)
  console.log('stopped', id, plan.id, taskId, queued.task_id, query.task_id)

  // 组合设计已查阅更新后的场所。返回前移交并手写摄影，再将同一场所改版。
  await admin({ report_mode: 'hold-team' })
  const command = authorize()
  const late = await send(jobs, command)
  await waitCalls(4)
  const scope = JSON.parse((await received()).at(-1).at(-1))
  assert.equal(scope.parts.art.art.place.name, '改建后的老厂')
  const owner = await send(editor, { action: 'renew', edit_token: request.edit_token })
  const original = await send(detail)
  const transfer = expected => ({ action: 'takeover', expected, edit_token: crypto.randomUUID() })
  const next = transfer(owner.version)
  await send(controls, { subject: ['default', 'producer'] })
  const taken = await send(editor, next)
  assert.ok(taken.writable)
  await denied(submit({ ...command, edit_token: next.edit_token }), [409])
  await denied(page.request.get(endpoint(late.task_id)), [404])
  const manual = { ...original.direction, camera: { yard: { video_ratio: '', text: '手写推近院门' } } }
  const write = (plan, token, direction) => ({ name: plan.name, revision: plan.revision,
    basis_version: plan.basis_version, edit_token: token, direction })
  await send(detail, write(original, next.edit_token, manual), 'PUT')
  await send(studio + '/entities/scene/old', { name: '再次改建' }, 'PATCH')
  await admin({ report_mode: 'done' })
  const result = await finish(late.task_id)
  assert.equal(result.status, 'succeeded', result.error)
  assert.equal(result.usage.plan.tools, 1)
  assert.equal(result.usage.plan.requests, 4)
  assert.deepEqual(result.metadata.applicable_parts, ['sound'])
  assert.equal((await send(jobs, command)).task_id, late.task_id)
  const edited = await send(detail)
  assert.deepEqual(edited.direction, manual)
  const apply = { ...write(edited, next.edit_token, { ...manual, sound: { mist: result.result.parts.sound.sound } }),
    direction_task_id: late.task_id }
  await send(controls, { subject: ['default', 'producer'] })
  await denied(page.request.get(endpoint(late.task_id)), [404])
  await denied(save(apply), [409])
  assert.deepEqual((await send(detail)).direction, manual)
  await admin()
  const back = transfer(taken.version)
  assert.ok((await send(editor, back)).writable)
  apply.edit_token = back.edit_token
  await denied(save({ ...apply, direction: { ...apply.direction,
    art: { yard: { place_id: 'old', text: result.result.parts.art.text } } } }), [409])
  await admin({ read_only: true })
  await denied(save(apply))
  assert.equal((await send(endpoint(late.task_id))).status, 'succeeded')
  const invisible = async () => {
    await denied(page.request.get(studio + '/entities/scene/old'))
    await denied(page.request.get(detail))
    await denied(page.request.get(endpoint(late.task_id)))
    await denied(submit(command))
    await denied(save(apply))
  }
  await admin({ denied_projects: ['canvas-project'] })
  await invisible()
  await send(controls, { subject: ['other', 'admin'] })
  await invisible()
  await admin()
  await send(detail, apply, 'PUT')
  await admin({ denied_projects: ['canvas-project'] })
  await invisible()
  await admin()
  const reopened = storyboardRequests(await device(), controls)
  const final = await reopened.send(detail)
  assert.deepEqual(final.direction, apply.direction)
  assert.equal(final.revision, edited.revision + 1)
  assert.equal((await reopened.send(endpoint(late.task_id))).usage.plan.requests, 4)
  // 重新取得操作权后仅可按最新场所和当前修订补缺。
  const resume = { ...authorize(), revision: final.revision, edit_token: back.edit_token }
  await admin({ read_only: true })
  await denied(submit(resume))
  await admin({ denied_projects: ['canvas-project'] })
  await denied(submit(resume))
  await admin()
  await denied(submit({ ...resume, edit_token: next.edit_token }), [409])
  assert.equal((await received()).length, 4)
  const continued = await send(jobs, resume)
  const done = await finish(continued.task_id)
  assert.equal(done.status, 'succeeded', done.error)
  assert.equal(done.usage.plan.requests, 6)
  assert.equal((await received()).length, 6)
  const remaining = JSON.parse((await received()).at(-1).at(-1)).parts
  assert.deepEqual(Object.keys(remaining), ['art'])
  assert.equal(remaining.art.art.place.name, '再次改建')
  assert.deepEqual((await reopened.send(detail)).direction, apply.direction)
  assert.equal(done.usage.plan.tools, 2)
  console.log('applied', late.task_id, edited.revision, final.revision, continued.task_id, done.usage.plan)
  assert.deepEqual((await send(controls)).media_calls, [])
}
