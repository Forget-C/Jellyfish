import { approveRelease } from './characterApproval.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export async function checkLastUse({ samples, hashes, role, project_id, send, api, studio, page, inventory, side, original, legacy, sharedLooks, source, other }) {
  const controls = api + '/test/runtime-controls'
  const tasks = api + '/api/v1/film/tasks'
  const files = studio + '/files/'
  const list = async () => (await send(studio + '/files?project_id=' + project_id)).items.map(item => item.id).sort()
  const ids = await list()
  const run = (member, action, input, extra = {}) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default', '--project-id', project_id,
    '--api-port', new URL(api).port, '--member-id', String(member.id),
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe', input: JSON.stringify(input),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...extra } }))
  const baseline = () => ({ inventory: JSON.parse(inventory()), hashes })
  const refuse = member => assert.throws(() => run(member, 'plan', baseline()), e => e.status === 2)
  refuse(legacy)
  const check = async ({ member, bytes }, status) => {
    const file = files + member.file_id
    const before = await send(file)
    const images = await send(role + '/images')
    const receipts = await send(tasks + '?project_id=' + project_id)
    const input = baseline()
    const plan = run(member, 'plan', input)
    const rehearsal = run(member, 'rehearse', { ...input, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
    const approval = approveRelease(plan, process.env.JELLYFISH_BROWSER_OUTPUT + '/member-' + member.id + '.json')
    const result = run(member, 'release', { ...input, plan, rehearsal, operator: 'admin' }, approval)
    assert.equal(result.removed_member, member.id)
    const after = await send(file)
    assert.equal(after.usage_status, status)
    assert.deepEqual(after.projects, before.projects)
    assert.deepEqual(after.task_locations, before.task_locations)
    assert.deepEqual(after.asset_locations, before.asset_locations.filter(item => item.kind !== 'character' || item.image_id !== member.id))
    assert.deepEqual((await send(role + '/images')).items, images.items.filter(item => item.id !== member.id))
    assert.deepEqual(await send(tasks + '?project_id=' + project_id), receipts)
    assert.deepEqual(await list(), ids)
    assert.ok(ids.includes(member.file_id))
    await send(controls, { subject: ['default', 'reader'], denied_projects: [] })
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), bytes)
    await send(controls, { subject: ['default', 'reader'], denied_projects: Object.keys(before.projects) })
    assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
    await send(controls, { subject: ['default', 'admin'], denied_projects: [] })
    process.stdout.write(JSON.stringify({ file: member.file_id, status, bytes: bytes.length }) + '\n')
  }
  if (sharedLooks) {
    const { checkSharedLooks } = await import('./checkSharedLooks.mjs')
    return checkSharedLooks({ send, page, studio, controls, project_id, other, role, side, source,
      release: () => check({ member: side, bytes: original }, 'in_use') })
  }
  if (process.env.CHECK_INTERRUPT) {
    const { checkInterrupt } = await import('./checkInterrupt.mjs')
    await checkInterrupt({ samples, api, send, project_id, role, baseline, page, files, controls, studio,
      release: () => check(samples[0], 'unused') })
  } else await check(samples[0], 'unused')
  await check({ member: side, bytes: original }, 'in_use')
  await send(controls, { pause_worker: true })
  const { member } = samples[1]
  const task = await send(studio + '/generation-tasks/projects/' + project_id + '/appearance-candidates', {
    appearance: '测试', references: [{ file_id: member.file_id, purpose: 'appearance' }],
  })
  refuse(member)
  await send(tasks + '/' + task.task_id + '/cancel', {})
  await check(samples[1], 'history')
}
