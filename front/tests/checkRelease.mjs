import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { assignActor, editLook } from './lookConfirmations.mjs'

export async function checkRelease({ next, report, project_id, role, side, hashes, before, original }) {
  const run = (action, request, extra = {}) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default',
    '--project-id', project_id, '--api-port', new URL(next.api).port, '--member-id', String(side.id),
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe', input: JSON.stringify(request),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...extra } }))
  const stale = process.env.CHECK_STALE === '1'
  const trace = event => process.stdout.write(JSON.stringify({ event, time: Date.now(), project_id, member: side.id }) + '\n')
  const actor = stale ? crypto.randomUUID() : null
  const suite = role + '/looks/' + before.looks[0].id
  if (stale) {
    trace('plan')
    const input = { inventory: JSON.parse(report), hashes }
    const old = run('plan', input)
    const receipt = run('rehearse', { ...input, plan: old }, { JELLYFISH_REHEARSAL_APPROVAL: old.digest })
    trace('edit')
    await next.send(next.studio + '/entities/actor', { id: actor, project_id, name: '吴凡' })
    await assignActor(next.send, role, actor)
    await editLook(next.send, suite, { description: '新工装' })
    trace('stale release')
    assert.throws(() => run('release', { ...input, plan: old, rehearsal: receipt, operator: 'admin' }, {
      JELLYFISH_RELEASE_APPROVAL: 'release:admin:' + old.digest,
      JELLYFISH_RELEASE_BACKUP: process.env.JELLYFISH_BROWSER_OUTPUT + '/stale.json',
    }), error => error.status === 2 && !error.stdout)
    trace('refused')
    assert.deepEqual(await next.send(role + '/images'), before.images)
    const looks = await next.send(role + '/looks')
    assert.equal(looks[0].description, '新工装')
    assert.deepEqual(looks[0].references, before.looks[0].references)
    before = { ...before, looks }
    report = JSON.stringify(run('inventory', {}))
  }
  const baseline = { inventory: JSON.parse(report), hashes }
  const plan = run('plan', baseline)
  const rehearsal = run('rehearse', { ...baseline, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  const request = { ...baseline, plan, rehearsal, operator: 'admin' }
  const backup = process.env.JELLYFISH_BROWSER_OUTPUT + '/member.json'
  const approved = { JELLYFISH_RELEASE_APPROVAL: 'release:admin:' + plan.digest, JELLYFISH_RELEASE_BACKUP: backup }
  const refused = e => e.status === 2 && !e.stdout && !/mysql\+|private-sentinel/.test(e.stderr)
  const reject = (data = request, env = approved) => assert.throws(() => run('release', data, env), refused)
  const open = async ({ page, origin }) => {
    await page.goto(origin + '/projects/' + project_id + '?tab=roles')
    await page.getByRole('button', { name: '林渡', exact: true }).click()
    await page.getByRole('button', { name: '定妆照', exact: true }).click()
    await page.getByRole('button', { name: '工装', pressed: true }).waitFor()
    assert.equal((await page.request.post(role + '/images', {
      data: { file_id: side.file_id, view_angle: 'RIGHT' },
    })).status(), 409)
  }
  const listing = next.studio + '/files?project_id=' + project_id
  const fileIds = async send => (await send(listing)).items.map(item => item.id).sort()
  const files = await fileIds(next.send)
  assert.equal(files.length, 3)
  await open(next)
  reject(request, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  reject({ ...request, rehearsal: null })
  reject(request, { ...approved, JELLYFISH_RELEASE_BACKUP: backup + '/missing' })
  const controls = next.api + '/test/runtime-controls'
  await next.send(controls, { subject: ['default', 'reader'] })
  reject()
  await next.send(controls, { subject: ['default', 'admin'] })
  await next.send(controls, { subject: ['default', 'admin'], denied_actions: ['delete'] })
  reject()
  await next.send(controls, { subject: ['default', 'admin'], denied_actions: [] })
  assert.deepEqual(run('release', request, approved), { removed_member: side.id, digest: plan.digest })
  assert.equal(statSync(backup).mode & 0o777, 0o600)
  const saved = JSON.parse(readFileSync(backup))
  assert.equal(saved.row.id, side.id)
  assert.equal(saved.row.file_id, side.file_id)
  assert.deepEqual(saved.plan, plan)
  const verify = async ({ send, page, studio, api }) => {
    reject()
    assert.deepEqual(await fileIds(send), files)
    const file = studio + '/files/' + side.file_id
    assert.deepEqual((await send(file)).asset_locations, before.info.asset_locations.filter(p => p.image_id !== side.id))
    assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
    assert.deepEqual((await send(role + '/images')).items, before.images.items.filter(p => p.id !== side.id))
    assert.deepEqual(await send(role + '/looks'), before.looks)
    assert.equal((await send(role)).default_actor_id, actor)
    assert.deepEqual(await send(api + '/api/v1/film/tasks?project_id=' + project_id), before.tasks)
    const current = run('inventory', {})
    assert.deepEqual(current.files, baseline.inventory.files)
    assert.deepEqual(current.people, baseline.inventory.people)
    await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
    assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
    await send(controls, { subject: ['default', 'admin'] })
  }
  await verify(next)
  return async runtime => {
    await open(runtime)
    await verify(runtime)
    if (stale) {
      const { send, studio, page } = runtime
      trace('new use')
      const replacement = crypto.randomUUID()
      await send(studio + '/entities/actor', { id: replacement, project_id, name: '齐海' })
      await assignActor(send, role, replacement)
      const album = studio + '/entities/actor/' + replacement + '/images'
      const photo = await send(album, { file_id: side.file_id, view_angle: 'RIGHT' })
      const file = studio + '/files/' + side.file_id
      const photos = await send(album)
      assert.ok(photos.items.some(item => item.id === photo.id && item.file_id === side.file_id))
      const current = await send(file)
      assert.ok(current.asset_locations.some(row => row.asset_id === replacement && row.image_id === photo.id))
      trace('replay')
      reject(request, { ...approved, JELLYFISH_RELEASE_BACKUP: backup + '.replay' })
      trace('refused')
      assert.deepEqual(await send(file), current)
      assert.deepEqual(await send(album), photos)
      assert.deepEqual(await send(role + '/looks'), before.looks)
      assert.equal((await send(role)).default_actor_id, replacement)
      assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
      await send(controls, { subject: ['default', 'admin'] })
    }
  }
}
