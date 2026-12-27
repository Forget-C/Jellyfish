import { approveRelease } from './characterApproval.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { assignActor, editLook } from './lookConfirmations.mjs'

export async function checkRelease({ next, report, project_id, role, side, hashes, before, original }) {
  const run = (action, request, extra = {}, member = side.id) => JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', action, '--tenant-id', 'default',
    '--project-id', project_id, '--api-port', new URL(next.api).port, '--member-id', String(member),
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe', input: JSON.stringify(request),
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: process.env.CANVAS_BROWSER_DATABASE_URL, ...extra } }))
  const reuse = process.env.CHECK_UPGRADE === '1' && !process.env.CHECK_STALE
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
    const staleApproval = approveRelease(old, process.env.JELLYFISH_BROWSER_OUTPUT + '/stale.json')
    assert.throws(() => run('release', { ...input, plan: old, rehearsal: receipt, operator: 'admin' }, staleApproval),
      error => error.status === 2 && !error.stdout)
    trace('refused')
    assert.deepEqual(await next.send(role + '/images'), before.images)
    const looks = await next.send(role + '/looks')
    assert.equal(looks[0].description, '新工装')
    assert.deepEqual(looks[0].references, before.looks[0].references)
    before = { ...before, looks }
    report = JSON.stringify(run('inventory', {}))
  }
  const baseline = { inventory: JSON.parse(report), hashes }
  const verifyForeign = async ({ send, page, api, studio }) => {
    const controls = api + '/test/runtime-controls'
    const file = studio + '/files/' + side.file_id
    await send(controls, { subject: ['other', 'admin'], denied_projects: [] })
    for (const path of [file, file + '/download', role + '/images', role + '/looks']) {
      const denied = await page.request.get(path)
      assert.ok([403, 404].includes(denied.status()))
      assert.ok(!(await denied.text()).includes(side.file_id))
    }
    await send(controls, { subject: ['default', 'admin'] })
  }
  if (reuse) {
    await verifyForeign(next)
    const linked = before.looks[0].references[1].source_image_id
    assert.ok(linked)
    assert.throws(() => run('plan', baseline, {}, linked), error => error.status === 2 && !error.stdout)
    assert.deepEqual(await next.send(role + '/images'), before.images)
    assert.deepEqual(await next.send(role + '/looks'), before.looks)
  }
  const plan = run('plan', baseline)
  const rehearsal = run('rehearse', { ...baseline, plan }, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  const request = { ...baseline, plan, rehearsal, operator: 'admin' }
  const backup = process.env.JELLYFISH_BROWSER_OUTPUT + '/member.json'
  const approved = approveRelease(plan, backup)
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
  // 演练后从另一位演员的工装图建独立库副本，原批准不应失效。
  const checkCopy = stale ? await publishCopy(next, project_id, before.looks[0].images[0].file_id) : null
  const expected = stale ? run('inventory', {}) : baseline.inventory
  if (stale) assert.notDeepEqual(expected.people, baseline.inventory.people)
  const listing = next.studio + '/files?project_id=' + project_id
  const fileIds = async send => (await send(listing)).items.map(item => item.id).sort()
  const files = await fileIds(next.send)
  assert.equal(files.length, 3)
  await open(next)
  reject(request, { JELLYFISH_REHEARSAL_APPROVAL: plan.digest })
  reject({ ...request, rehearsal: null })
  reject(request, approveRelease(plan, backup + '/missing'))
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
    assert.deepEqual(current.files, expected.files)
    assert.deepEqual(current.people, expected.people)
    await checkCopy?.({ send, page })
    await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
    assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
    await send(controls, { subject: ['default', 'admin'] })
  }
  await verify(next)
  return async runtime => {
    await open(runtime)
    await verify(runtime)
    if (reuse) {
      const { page, send, studio } = runtime
      const file = studio + '/files/' + side.file_id
      const actors = studio + '/entities/actor?project_id=' + project_id
      const album = await send(role + '/images')
      const locations = (await send(file)).asset_locations
      assert.deepEqual((await send(actors)).items, [])
      await page.getByRole('button', { name: '新建定妆照', exact: true }).click()
      await page.getByRole('textbox', { name: '套名' }).fill('雨装')
      await page.getByRole('button', { name: '从文件管理选择', exact: true }).click()
      await page.locator('.file-library-image-picker button:has(img[src*="' + side.file_id + '"])').click()
      assert.deepEqual((await send(file)).asset_locations, locations)
      const saved = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/confirm-uploads'))
      await page.getByRole('button', { name: '保存定妆照', exact: true }).click()
      const response = await saved
      assert.ok(response.ok(), await response.text())
      const look = (await response.json()).data
      assert.equal(look.images[0].file_id, side.file_id)
      assert.equal(look.images[0].actual_actor, null)
      reject(request, { ...approved, JELLYFISH_RELEASE_BACKUP: backup + '.replay' })
      const current = await send(file)
      assert.deepEqual(current.projects, before.info.projects)
      assert.ok(current.asset_locations.some(row => row.look_id === look.id && row.look_image_id === look.images[0].id))
      assert.deepEqual(current.asset_locations.filter(row => row.look_id !== look.id), locations)
      assert.deepEqual(await send(role + '/images'), album)
      assert.deepEqual((await send(actors)).items, [])
      assert.equal((await send(role)).default_actor_id, null)
      assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
      await verifyForeign(runtime)
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
      await send(controls, { subject: ['default', 'admin'] })
      process.stdout.write(JSON.stringify({ project_id, file: side.file_id, bytes: original.length,
        hash: hashes[side.file_id], member: side.id, look: before.looks[0].id, added: look.id }) + '\n')
    }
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
      await checkCopy(runtime)
      assert.deepEqual(await send(role + '/looks'), before.looks)
      assert.equal((await send(role)).default_actor_id, replacement)
      assert.deepEqual(await (await page.request.get(file + '/download')).body(), original)
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      assert.ok([403, 404].includes((await page.request.get(file + '/download')).status()))
      await send(controls, { subject: ['default', 'admin'] })
    }
  }
}

async function publishCopy({ send, studio, page }, project_id, file_id) {
  const actors = studio + '/entities/actor'
  const source = await send(actors, { id: crypto.randomUUID(), project_id, name: '独立演员' })
  const album = actors + '/' + source.id + '/images'
  const added = await send(album, { file_id, view_angle: 'FRONT' })
  const { id, view_angle, is_primary, is_view_default } = (await send(album)).items.find(row => row.id === added.id)
  const library = await send(actors + '/' + source.id + '/publish-to-library', {
    name: '独立副本', expected_actor_fields: {},
    expected_profile_images: [{ id, file_id, view_angle, is_primary, is_view_default }],
  })
  const target = actors + '/' + library.id + '/images'
  const photos = await send(target)
  const copy = photos.items.find(row => row.file_id)
  assert.notEqual(copy.file_id, file_id)
  const files = studio + '/files/'
  const original = await page.request.get(files + file_id + '/download')
  assert.ok(original.ok())
  const bytes = await original.body()
  const detail = await send(files + copy.file_id)
  return async runtime => {
    assert.deepEqual(await runtime.send(target), photos)
    assert.deepEqual(await runtime.send(files + copy.file_id), detail)
    const response = await runtime.page.request.get(files + copy.file_id + '/download')
    assert.ok(response.ok())
    assert.deepEqual(await response.body(), bytes)
  }
}
