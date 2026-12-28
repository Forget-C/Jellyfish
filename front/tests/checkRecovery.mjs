import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export function checkRecovery({ report, project_id, api, side, front, hashes }) {
  const baseline = { inventory: JSON.parse(report), hashes }
  const run = (action, input, approval, member = side) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default',
    '--project-id', project_id, '--api-port', new URL(api).port, '--member-id', String(member.id),
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe', input: JSON.stringify(input),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL,
      JELLYFISH_REHEARSAL_APPROVAL: approval } }))
  const plan = run('plan', baseline)
  assert.match(plan.loss, /正式提交.*移除.*默认关系/)
  assert.match(plan.recovery.method, /演练.*回滚.*独立批准.*恢复/)
  assert.equal(plan.scope.revision, 'c05b12000002')
  assert.equal(plan.scope.project_id, project_id)
  assert.equal(plan.scope.api_port, Number(new URL(api).port))
  assert.equal(plan.remove.member_id, side.id)
  assert.equal(plan.keep.file_id, side.file_id)
  assert.equal(plan.keep.fixed_references[0].position, 1)
  assert.match(plan.digest, /^[a-f0-9]{64}$/)
  const rejected = error => error.status === 2 && !error.stdout && !/mysql\+|private-sentinel/.test(error.stderr)
  assert.throws(() => run('plan', baseline, undefined, front), rejected)
  assert.throws(() => run('rehearse', { ...baseline, plan }), rejected)
  assert.throws(() => run('rehearse', baseline, plan.digest), rejected)
  for (const change of [{ recovery: null }, { scope: { ...plan.scope, revision: 'other' } },
    { scope: { ...plan.scope, database: 'other' } }, { scope: { ...plan.scope, api_port: 1 } }]) {
    assert.throws(() => run('rehearse', { ...baseline, plan: { ...plan, ...change } }, plan.digest), rejected)
  }
  assert.throws(() => run('rehearse', { ...baseline, plan }, 'unapproved'), rejected)
  assert.throws(() => run('rehearse', { ...baseline, plan }, plan.digest, front), rejected)
  assert.throws(() => run('rehearse', { ...baseline, hashes: {}, plan }, plan.digest), rejected)
  const confirm = (input, current) => {
    const result = run('rehearse', { ...input, plan: current }, current.digest)
    assert.deepEqual(result, { restored_member: side.id, rolled_back: true, digest: current.digest })
    return { rejectStale: () => assert.throws(() => run('rehearse', { ...input, plan: current }, current.digest), rejected) }
  }
  return {
    ...confirm(baseline, plan),
    refresh(latest) {
      const input = { inventory: JSON.parse(latest), hashes }
      const fresh = run('plan', input)
      assert.notEqual(fresh.digest, plan.digest)
      assert.deepEqual(fresh.keep, plan.keep)
      assert.deepEqual(fresh.recovery, plan.recovery)
      return confirm(input, fresh)
    },
  }
}
