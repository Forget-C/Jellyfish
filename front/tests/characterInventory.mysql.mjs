import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { editLook } from './lookConfirmations.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const upgrade = process.env.CHECK_UPGRADE === '1'
const audit = upgrade || process.env.CHECK_SCOPE === '1'
function migrate(directory, ...args) {
  return execFileSync(process.env.CANVAS_TEST_PYTHON, ['-m', 'alembic', ...args], {
    cwd: directory, env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8',
  }).trim()
}
const backend = new URL('../../backend/', import.meta.url)
if (upgrade) {
  const legacyBackend = process.env.PORTRAIT_OLD_TREE + '/backend'
  assert.equal(migrate(legacyBackend, 'current'), '')
  migrate(legacyBackend, 'upgrade', 'head')
  assert.match(migrate(legacyBackend, 'current'), /^3ea8191c814b /)
}
const reuse = process.env.CHECK_REUSE === '1'
const race = process.env.CHECK_RACE === '1'
const lastUse = race || reuse || process.env.CHECK_LAST_USE === '1'
const sharedLooks = process.env.CHECK_SHARED_LOOKS === '1'
const samples = []
const ownership = sharedLooks || lastUse || process.env.CHECK_OWNERSHIP === '1'
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
async function start(phase) {
  const runtime = await (phase === 'before' ? old.storyRuntime : storyRuntime)({
    prefix: 's05a5-t01-', port: process.env.CHECK_RECOVERY ? 25431 : process.env.CHECK_PEOPLE ? 25612 : process.env.VERIFY_ORIGINALS ? 25524 : 25402,
    apiPort: process.env.CHECK_RECOVERY ? 25432 : process.env.CHECK_PEOPLE ? 25613 : process.env.VERIFY_ORIGINALS ? 25525 : 25403,
    env: { PORTRAIT_CUTOVER: phase, CHAPTER_IDENTITY_TEST: '1' },
    ...(ownership ? { port: 25825, apiPort: 25826 } : {}),
    ...(sharedLooks ? { port: 25934, apiPort: 25935 } : {}),
    ...(lastUse ? { port: 25933, apiPort: 25934 } : {}),
    ...(race ? { port: 25962, apiPort: 25963 } : {}),
    ...(reuse ? { port: 25942, apiPort: 25943 } : {}),
    ...(audit || process.env.CHECK_INTERRUPT ? { port: 25972, apiPort: 25973 } : {}),
    ...(process.env.CHECK_PARITY ? { port: 27147, apiPort: 27148 } : {}),
    ...(process.env.CHECK_RELEASE ? { port: 25434, apiPort: 25435 } : {}),
  })
  const page = await runtime.device(process.env.CHECK_RELEASE ? { viewport: { width: 1440, height: 900 } } : {})
  return { ...runtime, page, ...storyboardRequests(page, runtime.api + '/test/runtime-controls') }
}
const project_id = crypto.randomUUID()
const id = crypto.randomUUID()
const first = await start('before')
const role = first.studio + '/entities/character/' + id
const files = first.studio + '/files/'
const hashes = {}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const other = (audit || ownership) && crypto.randomUUID()
let legacy, front, side, original, look
try {
  await first.send(first.studio + '/projects', { id: project_id, name: '甲', style: '真人都市' })
  if (audit && !ownership) await first.send(first.studio + '/projects', { id: other, name: '乙', style: '真人都市' })
  await first.send(first.studio + '/entities/character', { id, project_id, name: '林渡', description: 'private-sentinel' })
  const picture = async color => {
    await first.page.setContent('<body style="background:' + color + '">')
    return { name: color + '.png', mimeType: 'image/png', buffer: await first.page.screenshot() }
  }
  for (const angle of ['FRONT', 'RIGHT']) {
    const file = await picture(angle === 'FRONT' ? 'green' : 'orange')
    const upload = await first.page.request.post(files + 'upload', { multipart: { project_id, file } })
    assert.ok(upload.ok(), await upload.text())
    const file_id = (await upload.json()).data.id
    if (ownership && angle === 'RIGHT') {
      await first.send(first.studio + '/projects', { id: other, name: '乙', style: '真人都市' })
      await first.send(files + file_id + '/projects/' + other + '?request_id=' + crypto.randomUUID(), undefined, 'PUT')
    }
    hashes[file_id] = digest(file.buffer)
    side = await first.send(role + '/images', { file_id, view_angle: angle })
    if (angle === 'FRONT') front = side
    original = file.buffer
  }
  assert.equal(side.is_primary, false)
  if (ownership) {
    if (lastUse) {
      const colors = [['pink', 'BACK'], ['red', 'TOP']]
      if (race) colors.push(['cyan', 'DETAIL'], ['yellow', 'THREE_QUARTER'])
      for (const [color, view_angle] of colors) {
        const file = await picture(color)
        const response = await first.page.request.post(files + 'upload', { multipart: { project_id, file } })
        const file_id = (await response.json()).data.id
        hashes[file_id] = digest(file.buffer)
        samples.push({ member: await first.send(role + '/images', { file_id, view_angle }), bytes: file.buffer })
      }
    }
    const uploaded = await first.page.request.post(files + 'upload', { multipart: {
      file: await picture('purple'), project_id, usage_kind: 'character_image',
    } })
    assert.ok(uploaded.ok(), await uploaded.text())
    legacy = await first.send(role + '/images', { file_id: (await uploaded.json()).data.id, view_angle: 'LEFT' })
  }
  const blue = await picture('blue')
  const created = await first.page.request.post(role + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '工装', view_angle: 'FRONT', file: blue,
  } })
  assert.ok(created.ok(), await created.text())
  look = (await created.json()).data
  hashes[look.images[0].file_id] = digest(blue.buffer)
  await editLook(first.send, role + '/looks/' + look.id, { references: [
    { file_id: side.file_id, role: 'identity' },
    { file_id: front.file_id, role: 'identity', source_kind: 'character', source_id: id,
      source_image_id: front.id, view_angle: 'FRONT' },
  ] })
} finally { await first.cleanup() }

if (upgrade) {
  assert.equal(migrate(backend, 'current'), '3ea8191c814b')
  if (process.env.CHECK_RECOVERY === '1') {
    // Stop after editor is committed, before shared_looks. Resume in a separate Alembic process.
    migrate(backend, 'upgrade', 'c08013000001')
    assert.equal(migrate(backend, 'current'), 'c08013000001')
  }
  migrate(backend, 'upgrade', 'head')
  assert.match(migrate(backend, 'current'), /^c02e06000004 /)
} else migratePortraitFixture()
let release
const next = await start('resume')
try {
  const { page, send, api, origin } = next
  const file = files + side.file_id
  const snapshot = async ({ page, send } = next, count = 2) => {
    const download = await page.request.get(file + '/download')
    assert.equal(download.status(), 200)
    const bytes = await download.body()
    assert.deepEqual(bytes, original)
    assert.equal(digest(bytes), digest(original))
    const info = await send(file)
    assert.equal(info.size_bytes, bytes.length)
    assert.deepEqual(info.projects, ownership ? { [project_id]: '甲', [other]: '乙' } : { [project_id]: '甲' })
    assert.equal(info.asset_locations.length, count)
    assert.ok(info.asset_locations.some(item => item.asset_id === id && item.image_id === side.id))
    assert.ok(info.asset_locations.some(item => item.look_id === look.id && item.reference_role === 'identity'
      && item.source_image_id === null))
    const looks = await send(role + '/looks')
    assert.equal(looks.find(item => item.id === look.id).references[0].file_id, side.file_id)
    const images = await send(role + '/images')
    assert.ok(images.items.some(item => item.id === side.id && item.file_id === side.file_id))
    const character = await send(role)
    assert.equal(character.default_actor_id, null)
    const tasks = await send(api + '/api/v1/film/tasks?project_id=' + project_id)
    assert.deepEqual(tasks.items, [])
    const controls = api + '/test/runtime-controls'
    await send(controls, { subject: ['default', 'reader'], denied_projects: ownership ? [project_id, other] : [project_id] })
    for (const target of [file, file + '/download', role + '/looks', role + '/images']) {
      const denied = await page.request.get(target)
      assert.ok([403, 404].includes(denied.status()), target + ' ' + denied.status())
      assert.ok(!(await denied.text()).includes(side.file_id))
    }
    await send(controls, { subject: ['default', 'admin'] })
    return { info, images, looks, character, tasks }
  }
  const before = await snapshot()
  const inventory = (tenant = 'default', database = url, project = project_id) => execFileSync(process.env.CANVAS_TEST_PYTHON, [
    '-m', 'app.scripts.character_image_retirement', 'inventory', '--tenant-id', tenant, '--project-id', project,
  ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: database } })
  for (const run of [() => inventory('other'), () => inventory('default', url + '?charset=utf8mb4'),
    () => inventory('default', '')]) {
    assert.throws(run, error => error.status === 2 && !error.stdout && !error.stderr.includes(side.file_id)
      && !error.stderr.includes('mysql+'))
  }
  const report = inventory()
  assert.equal(inventory(), report)
  assert.doesNotMatch(report, /private-sentinel|mysql\+|storage_key|fixture-private/)
  const { members } = JSON.parse(report)
  if (audit) {
    const scope = projects => execFileSync(process.env.CANVAS_TEST_PYTHON, [
      '-m', 'app.scripts.character_image_retirement', 'audit', '--tenant-id', 'default', '--project-id', other,
    ], { cwd: new URL('../../backend/', import.meta.url), encoding: 'utf8', stdio: 'pipe',
      input: JSON.stringify(projects.map(project => ['default', project])),
      env: { ...process.env, JELLYFISH_CHARACTER_RETIREMENT_URL: url } })
    for (const ids of [[other], [other, project_id], [other, project_id, 'canvas-project', other]]) {
      assert.throws(() => scope(ids), error => error.status === 2 && !error.stdout && !error.stderr.includes(project_id))
    }
    assert.throws(() => scope([other, project_id, 'canvas-project']), error => {
      assert.equal(error.status, 1, error.stderr)
      assert.doesNotMatch(error.stdout, /private-sentinel|mysql\+|storage_key|fixture-private/)
      const result = JSON.parse(error.stdout)
      assert.equal(result.decision, 'blocked')
      assert.equal(result.projects.find(item => item.project_id === other).members, 0)
      assert.equal(result.projects.find(item => item.project_id === project_id).blocked_members, 1)
      assert.ok(result.unverified.includes('pending_messages'))
      return true
    })
    assert.equal(inventory(), report)
  }
  const blocked = members.find(item => item.member_id === front.id)
  assert.equal(blocked.decision, 'blocked')
  assert.deepEqual(blocked.member_references, [{ character_id: id, look_id: look.id, position: 2 }])
  const row = members.find(item => item.member_id === side.id)
  assert.equal(row.character_id, id)
  assert.equal(row.actor_id, null)
  assert.equal(row.view_angle, 'RIGHT')
  assert.equal(row.file_id, side.file_id)
  assert.equal(row.size_bytes, original.length)
  assert.deepEqual(row.fixed_references, [{ character_id: id, look_id: look.id, position: 1 }])
  assert.equal(row.decision, 'candidate')
  let recovery
  if (process.env.CHECK_RECOVERY === '1') {
    const { checkRecovery } = await import('./checkRecovery.mjs')
    recovery = checkRecovery({ report, project_id, api, side, front, hashes })
    assert.equal(inventory(), report)
    assert.deepEqual(await snapshot(), before)
  }
  if (process.env.VERIFY_ORIGINALS === '1') {
    const { verifyOriginals } = await import('./verifyOriginals.mjs')
    await verifyOriginals({ report, project_id, page, send, api, file, side, front, original, digest, hashes })
  }
  await page.goto(origin + '/projects/' + project_id + '?tab=roles', { timeout: 60000 })
  await page.getByRole('button', { name: '林渡', exact: true }).click()
  await page.locator('input[value="林渡"]').waitFor()
  assert.deepEqual(await snapshot(), before)
  if (recovery) {
    const controls = api + '/test/runtime-controls'
    await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
    recovery.rejectStale()
    await send(controls, { subject: ['default', 'admin'] })
    const suite = role + '/looks/' + look.id
    const save = { description: '雨天工装', expected: { description: before.looks[0].description } }
    await send(suite, save, 'PATCH')
    await assert.rejects(send(suite, save, 'PATCH'), /409/)
    const edited = await snapshot()
    assert.equal(edited.looks[0].description, save.description)
    assert.deepEqual(edited.images, before.images)
    assert.deepEqual(edited.looks[0].references, before.looks[0].references)
    const latest = inventory()
    recovery.rejectStale()
    const updated = recovery.refresh(latest)
    await editLook(send, suite, { description: '雪天工装' })
    updated.rejectStale()
    const final = await snapshot()
    assert.equal(final.looks[0].description, '雪天工装')
    assert.deepEqual(final.images, before.images)
    assert.deepEqual(final.looks[0].references, before.looks[0].references)
    recovery = recovery.refresh(inventory())
    assert.deepEqual(await snapshot(), final)
  }
  if (race) {
    const { checkReleaseRace } = await import('./checkReleaseRace.mjs')
    await checkReleaseRace({ ...next, project_id, role, samples, inventory, hashes })
  } else if (ownership) {
    const { checkOwnership } = await import('./checkOwnership.mjs')
    await checkOwnership({ ...next, inventory, project_id, side, original, legacy, other,
      lastUse: (lastUse || sharedLooks) && { samples, hashes, role, sharedLooks } })
    if (reuse) {
      const { checkReuse } = await import('./checkReuse.mjs')
      await checkReuse({ ...next, samples, project_id, other, role })
    }
  }
  if (process.env.CHECK_RELEASE === '1') {
    const { checkRelease } = await import('./checkRelease.mjs')
    release = await checkRelease({ next, report, project_id, role, side, hashes, before, original })
  }
  if (process.env.CHECK_PEOPLE === '1') {
    const { checkPeople } = await import('./checkPeople.mjs')
    await checkPeople({ ...next, inventory, project_id, role, side, look })
  }
  // 单项解除已安装自己的重启核对，普通升级样本才保留旧相册并新增演员。
  if (upgrade && !release) {
    const actors = next.studio + '/entities/actor'
    const actor = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
    const album = actors + '/' + actor.id + '/images'
    const photo = { file_id: side.file_id, view_angle: 'RIGHT' }
    await send(album, photo)
    recovery?.rejectStale()
    const records = async read => Promise.all(Object.keys(hashes).map(fileId => read(files + fileId)))
    const saved = await records(send)
    const expected = await snapshot(next, 3)
    const afterAddition = inventory()
    const images = await send(album)
    assert.ok(images.items.some(item => item.file_id === side.file_id))
    release = async runtime => {
      const replay = await runtime.page.request.post(role + '/images', { data: photo })
      assert.equal(replay.status(), 409)
      assert.deepEqual(await runtime.send(album), images)
      assert.deepEqual(await snapshot(runtime, 3), expected)
      assert.equal(inventory(), afterAddition)
      assert.deepEqual(await records(runtime.send), saved)
      recovery?.rejectStale()
      for (const [fileId, hash] of Object.entries(hashes)) {
        const response = await runtime.page.request.get(files + fileId + '/download')
        assert.equal(response.status(), 200)
        assert.equal(digest(await response.body()), hash)
      }
    }
  }
} finally { await next.cleanup() }
if (release) {
  if (upgrade) {
    migrate(backend, 'upgrade', 'head')
    assert.match(migrate(backend, 'current'), /^c02e06000004 /)
  }
  if (process.env.CHECK_STALE) execFileSync(process.env.CANVAS_TEST_PYTHON, ['-m', 'alembic', 'upgrade', 'head'], {
    cwd: new URL('../../backend/', import.meta.url), env: { ...process.env, DATABASE_URL: url }, stdio: 'inherit',
  })
  const restarted = await start('resume')
  try { await release(restarted) } finally { await restarted.cleanup() }
}
