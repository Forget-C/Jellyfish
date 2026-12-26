import assert from 'node:assert/strict'
import { request } from 'node:http'
import { storyboardRequests } from './browser-runtime.mjs'

// 客户端收到响应头后放弃响应体，独立客户端先查回执，再同时提交原意图与过期窗口的改动。
async function replay(label, url, data, changed, lookup, method = 'POST', status = 200) {
  const response = await fetch(url, { method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } })
  await response.body.cancel()
  assert.equal(response.status, status)
  const original = await lookup()
  assert.ok(original)
  function submit(body) {
    const sent = Promise.withResolvers()
    const receipt = new Promise((resolve, reject) => {
      const req = request(url, { method, agent: false, headers: { 'Content-Type': 'application/json' } }, res => {
        const received = performance.now()
        let content = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { content += chunk })
        res.on('end', () => resolve({ received, status: res.statusCode, content }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(body), () => sent.resolve(performance.now()))
    })
    return { receipt, sent: sent.promise }
  }
  const a = submit(data)
  const b = submit(changed)
  const [same, other, left, right] = await Promise.all([a.receipt, b.receipt, a.sent, b.sent])
  const overlap = Math.min(same.received, other.received) - Math.max(left, right)
  process.stdout.write(`${label} ${same.status}/${other.status} 重叠 ${overlap.toFixed(1)} ms\n`)
  assert.ok(overlap > 0)
  assert.equal(same.status, status, same.content)
  assert.equal(other.status, 409, other.content)
  assert.deepEqual(JSON.parse(same.content).data, original)
  return original
}

export async function replayChapter({ device, studio, path, before, identities, dependent }) {
  const { send } = storyboardRequests(await device())
  const save = { request_id: crypto.randomUUID(), expected_basis_version: before.basis_version, title: '重看车间' }
  const history = () => send(path + '/history')
  const count = (await history()).length
  const receipt = () => send(path + '/receipts/' + save.request_id)
  const original = await replay('保存', path, save, { ...save, title: '过期窗口' }, receipt, 'PATCH')
  assert.equal(original.title, '重看车间')
  assert.equal((await history()).length, count + 1)
  const suffix = '?project_id=' + before.project_id
  const project = studio + '/projects/' + before.project_id
  const updates = path + '/project-updates'
  const body = { request_id: crypto.randomUUID(), groups: [{ identities, dependent }] }
  const lookup = () => send(updates + '/' + body.request_id + suffix)
  const result = await replay('项目更新', updates + suffix, body, { ...body, groups: [{ identities, dependent: [] }] }, lookup)
  assert.equal(result.results[0].applied, true)
  assert.equal((await history()).length, count + 2)
  const { send: read } = storyboardRequests(await device())
  const people = (await read(project + '/story-identities')).items
  assert.equal(people.length, 2)
  const edges = project + '/story-relations/'
  const relations = async () => (await read(edges + people[0].id)).items
  const [edge] = await relations()
  assert.equal(edge.semantic, 'owns')
  const evidence = project + '/story-evidence/relation/' + edge.id
  const report = await read(evidence)
  assert.deepEqual(Object.keys(report.citations), [edge.request_id])
  await read(path, { title: '下一版' }, 'PATCH')
  const current = await read(path)
  assert.equal(current.title, '下一版')
  assert.deepEqual(await read(path, save, 'PATCH'), original)
  assert.deepEqual(await receipt(), original)
  const updated = await read(updates + suffix, body)
  assert.equal(updated.history_id, result.history_id)
  assert.notEqual(updated.current_history_id, updated.history_id)
  assert.deepEqual(await lookup(), updated)
  assert.deepEqual(await read(path), current)
  assert.equal((await history()).length, count + 3)
  assert.deepEqual(await relations(), [edge])
  assert.deepEqual(await read(evidence), report)
  const plan = await read(path + '/deletion-preview')
  await read(path + '/deletion', { token: plan.token, settings: [] })
  const id = crypto.randomUUID()
  await read(studio + '/chapters', {
    id, project_id: before.project_id, index: before.index, title: current.title, raw_text: '旧车间关门。'
  })
  const replacement = studio + '/chapters/' + id
  const fresh = await read(replacement)
  const other = await device()
  assert.equal(await receipt(), null)
  assert.equal((await other.request.patch(path, { data: save })).status(), 404)
  assert.equal((await other.request.post(updates + suffix, { data: body })).status(), 404)
  assert.equal((await other.request.post(replacement + '/project-updates' + suffix, { data: body })).status(), 409)
  assert.deepEqual(await send(replacement), fresh)
  assert.deepEqual((await send(evidence)).citations, {})
}

export async function replayBatch({ device, endpoint, first, held, controls, adjust }) {
  const page = await device()
  const { send } = storyboardRequests(page)
  const body = { request_id: crypto.randomUUID(), questions: held.questions }
  const different = first.find(row => row.task_id !== held.task_id)
  const find = async () => (await send(endpoint)).filter(row => row.batch_id === body.request_id)
  const count = async () => (await controls()).analysis_calls.map(value => JSON.parse(value))
    .filter(row => row.review_questions).length
  const initial = await count()
  await adjust({ pause_worker: true })
  const accepted = await replay('受理', endpoint, body, { ...body, questions: different.questions }, find, 'POST', 201)
  assert.equal(accepted.length, 1)
  assert.equal(await count(), initial)
  const [task] = accepted
  await adjust({ report_mode: 'hold-batch-result', pause_worker: false })
  for (let i = 0; i < 100 && !(await controls()).batch_waiting; i++) await page.waitForTimeout(150)
  assert.equal((await controls()).batch_waiting, 'hold-batch-result')
  const url = endpoint.replace('?', '/control?')
  const stop = { batch_id: task.batch_id, revisions: { [task.task_id]: task.revision }, pause: true }
  const rows = await replay('停止', url, stop, { ...stop, pause: false }, () => send(endpoint))
  const pending = rows.find(row => row.task_id === task.task_id)
  assert.equal(pending.stop, 'stopping')
  assert.equal(pending.chapter_usage.pending.requests, 1)
  assert.equal(pending.revision, task.revision + 1)
  assert.equal((await page.request.post(url, { data: { ...stop, revisions: { [task.task_id]: pending.revision }, pause: false } })).status(), 409)
  assert.equal(await count(), initial + 2)
  await adjust({ report_mode: '' })
  for (let i = 0; i < 100 && (await find())[0]?.stop !== 'paused'; i++) await page.waitForTimeout(150)
  const { send: read } = storyboardRequests(await device())
  const [paused] = await read(endpoint, body)
  assert.equal(paused.stop, 'paused')
  assert.equal(paused.task_id, task.task_id)
  assert.equal(paused.revision, pending.revision)
  assert.equal(paused.chapter_usage.pending.requests, 0)
  assert.equal(paused.chapter_usage.used.requests, 2)
  assert.deepEqual(paused.findings, [])
  assert.ok(!paused.draft_id)
  assert.deepEqual(await find(), [paused])
  assert.equal(await count(), initial + 2)
}
