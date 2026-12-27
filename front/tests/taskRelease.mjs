import { approveRelease } from './characterApproval.mjs'
// 在旧库预留独立核权文件和可退出的空位。真实任务的目标始终单独核实。
import assert from 'node:assert/strict'
import { promisify } from 'node:util'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

let project, file, buffer, images, empty, stale, shared
const log = data => process.stdout.write(JSON.stringify({ time: Date.now(), ...data }) + '\n')
export async function seed({ studio, send, page }, project_id) {
  project = project_id
  const id = crypto.randomUUID()
  await send(studio + '/entities/character', { id, project_id, name: '空位对照' })
  images = studio + '/entities/character/' + id + '/images'
  buffer = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]), 'base64')
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'proof.png', mimeType: 'image/png', buffer },
  } })
  file = (await upload.json()).data.id
  shared = await send(images, { file_id: file, view_angle: 'LEFT' })
  empty = await send(images, {})
  stale = await send(images, {})
}

function run({ api }, action, id = empty.id, request = {}, env = {}) {
  log({ action, id })
  const args = [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default', '--project-id', project,
    '--api-port', new URL(api).port, '--member-id', String(id),
  ]
  const options = { cwd: new URL('../../backend/', import.meta.url), stdio: 'pipe', input: JSON.stringify(request),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...env } }
  if (action === 'release') {
    const pending = promisify(execFile)(process.env.CANVAS_TEST_PYTHON, args, options)
    pending.child.stdin.end(options.input)
    return pending.then(({ stdout }) => {
      log({ completed: action, id })
      return JSON.parse(stdout)
    })
  }
  const result = JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, args, options))
  log({ completed: action, id })
  return result
}
function baseline(current) {
  return { inventory: run(current, 'inventory'), permission_file_id: file,
    hashes: { [file]: createHash('sha256').update(buffer).digest('hex') } }
}
function approved(current, slot) {
  const input = baseline(current)
  const plan = run(current, 'plan', slot.id, input)
  const rehearsal = run(current, 'rehearse', slot.id, { ...input, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  const approval = approveRelease(plan, process.env.JELLYFISH_BROWSER_OUTPUT + '/race-' + slot.id + '.json')
  return { plan, release: () => run(current, 'release', slot.id, { ...input, plan, rehearsal, operator: 'admin' }, approval) }
}
export async function before(current, record) {
  const { plan, release } = approved(current, empty)
  const receipt = await release()
  assert.equal(receipt.removed_member, empty.id)
  const url = current.studio + '/generation-tasks/characters/' + plan.remove.character_id + '/slots/' + empty.id + '/tasks'
  const response = await current.page.request.post(url, { data: record.data, headers: { 'Idempotency-Key': crypto.randomUUID() } })
  log({ retired: empty.id, status: response.status() })
  assert.ok([404, 409].includes(response.status()))
  assert.ok(!(await current.send(images)).items.some(i => i.id === empty.id))
}

function audit(current, state) {
  assert.throws(() => run(current, 'audit', shared.id, [['default', project], ['default', 'canvas-project']]), error => {
    assert.equal(error.status, 1, error.stderr.toString())
    const report = JSON.parse(error.stdout)
    assert.equal(report.decision, 'blocked')
    assert.ok(report.unverified.includes('pending_messages'))
    log({ taskStates: report.task_states, slotStates: report.slot_tasks })
    assert.ok(report.task_states[state] > 0)
    if (state === 'running') assert.ok(report.slot_tasks.running > 0)
    return true
  })
}

export async function during(current, record, child) {
  audit(current, 'running')
  const input = baseline(current)
  const member = input.inventory.members.find(m => m.tasks.some(t => t.id === record.task))
  log({ member: member.member_id, tasks: member.tasks, reason: member.reason })
  assert.equal(member.decision, 'blocked')
  assert.ok(member.tasks.some(t => t.id === child && t.status === 'running'))
  assert.throws(() => run(current, 'plan', member.member_id, input), e => e.status === 2 && !e.stdout.length)
  log({ refused: member.member_id })
  assert.deepEqual(await current.send(record.images), record.initial)
  const original = await current.page.request.get(current.studio + '/files/' + file + '/download')
  assert.deepEqual(await original.body(), buffer)
}
export function delivery(current, record) {
  const input = baseline(current)
  const member = input.inventory.members.find(m => m.tasks.some(t => t.id === record.task))
  assert.ok(member.tasks.some(t => t.id === record.child && t.status === 'succeeded'))
  assert.equal(member.decision, 'blocked')
  log({ history: member.tasks, reason: member.reason })
  const { release } = approved(current, stale)
  return assert.rejects(release(), e => e.code === 2 && !e.stdout.length).then(() => log({ refused: stale.id }))
}

export async function submit(current, until) {
  const { api, studio, control, send, page } = current
  const source = studio + '/files/' + file
  const { release } = approved(current, stale)
  await control({ pause_worker: true, media_hold: true, media_submit_reply: 'held_timeout' })
  const pending = release()
  log({ submitting: file })
  const { task_id } = await send(studio + '/generation-tasks/projects/' + project + '/appearance-candidates',
    { appearance: '黑色短发', references: [{ file_id: file, purpose: 'appearance' }] })
  log({ accepted: task_id })
  const result = api + '/api/v1/film/tasks/' + task_id + '/result'
  assert.equal((await send(result)).status, 'queued')
  assert.equal((await pending).removed_member, stale.id)
  assert.deepEqual((await send(source)).task_locations, [{ task_id, role: 'input', state: 'queued' }])
  const refuse = () => {
    const input = baseline(current)
    assert.throws(() => run(current, 'plan', shared.id, input), e => e.status === 2 && !e.stdout.length)
    log({ refused: shared.id })
  }
  audit(current, 'queued')
  await control({ pause_worker: false })
  await until(async () => (await control()).media_calls.at(-1)?.reply === 'held_timeout')
  log({ outbound: task_id })
  refuse()
  assert.equal((await control()).media_calls.at(-1).returned, undefined)
  await control({ media_hold: false })
  await until(async () => (await send(result)).stage === 'submission_unknown')
  log({ unknown: task_id })
  audit(current, 'submission_unknown')
  refuse()
  await control({ subject: ['default', 'reader'] })
  const hidden = await page.request.get(result)
  assert.equal(hidden.status(), 404)
  assert.ok(!(await hidden.text()).includes('黑色短发'))
  assert.deepEqual((await send(source)).task_locations, [])
  await control({ subject: ['default', 'admin'] })
  assert.equal((await send(result)).stage, 'submission_unknown')
  assert.deepEqual((await send(source)).task_locations, [{ task_id, role: 'input', state: 'unknown' }])
  assert.deepEqual((await send(images)).items.map(i => i.id), [shared.id])
  assert.deepEqual(await (await page.request.get(source + '/download')).body(), buffer)
  const { media_calls, calls } = await control()
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 5)
  assert.equal(media_calls[4].reply, 'held_timeout')
  assert.equal(media_calls[4].returned, true)
  log({ preserved: shared.id, submit: media_calls[4].submit })
}
