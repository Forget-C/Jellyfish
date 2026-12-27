import { approveRelease } from './characterApproval.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export async function releaseEmpty({ current, report, clean, annotated, unused, unusedBytes, project_id, reference,
  referenceBytes, inventory }) {
  const run = (action, request, env = {}, id = clean.id) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default', '--project-id', project_id,
    '--api-port', new URL(current.api).port, '--member-id', String(id),
  ], { cwd: new URL('../../backend/', import.meta.url), stdio: 'pipe', input: JSON.stringify(request),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...env } }))
  const baseline = { inventory: report, permission_file_id: reference,
    hashes: { [reference]: createHash('sha256').update(referenceBytes).digest('hex') } }
  const refused = error => error.status === 2 && !error.stdout.length
  const hashes = { [unused.file_id]: createHash('sha256').update(unusedBytes).digest('hex') }
  assert.throws(() => run('plan', { inventory: report, hashes }, {}, unused.id), refused)
  for (const id of [annotated.id, report.members.find(row => row.tasks.length).member_id]) {
    assert.throws(() => run('plan', baseline, {}, id), refused)
  }
  assert.throws(() => run('plan', { ...baseline, hashes: { [reference]: 'wrong' } }), refused)
  const plan = run('plan', baseline)
  assert.equal(plan.keep.file_id, null)
  assert.equal(plan.keep.permission_file_id, reference)
  const rehearsal = run('rehearse', { ...baseline, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  const request = { ...baseline, plan, rehearsal, operator: 'admin' }
  const backup = process.env.JELLYFISH_BROWSER_OUTPUT + '/empty.json'
  const approval = approveRelease(plan, backup)
  await current.control({ subject: ['default', 'admin'], denied_actions: ['delete'] })
  assert.throws(() => run('release', request, approval), refused)
  await current.control({ subject: ['default', 'admin'], denied_actions: [] })
  assert.deepEqual(inventory(), report)
  assert.deepEqual(run('release', request, approval), { removed_member: clean.id, digest: plan.digest })
  assert.deepEqual(JSON.parse(readFileSync(backup)).row.prompt_overrides, {})
  const after = inventory()
  assert.deepEqual(after, { ...report, members: report.members.filter(row => row.member_id !== clean.id),
    positions: report.positions.filter(row => row.member_id !== clean.id) })
  assert.throws(() => run('release', request, approval), refused)
  return after
}
