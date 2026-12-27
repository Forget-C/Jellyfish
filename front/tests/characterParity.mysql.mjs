import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { storyRuntime } from './story-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const url = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(url ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_t43_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
function run(...args) {
  return execFileSync(process.env.CANVAS_TEST_PYTHON, ['-m', ...args], {
    cwd: new URL('../../backend/', import.meta.url), env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8',
  }).trim()
}

function initialize() {
  run('app.scripts.migrate_database')
  run('app.scripts.seed_system_data')
}

async function open() {
  const runtime = await storyRuntime({
    prefix: 's05a5-t43-', port: upgraded ? 27147 : 27144, apiPort: upgraded ? 27148 : 27145,
    env: { PORTRAIT_CUTOVER: 'resume', CHAPTER_IDENTITY_TEST: '1' },
  })
  const page = await runtime.device()
  return { ...runtime, page, ...storyboardRequests(page) }
}

assert.equal(run('alembic', 'current'), '')
const upgraded = process.env.CHECK_UPGRADE === '1'
if (upgraded) {
  process.env.CHECK_PARITY = '1'
  await import('./characterInventory.mysql.mjs')
} else {
  initialize()
  assert.match(run('alembic', 'current'), /^c02e06000004 /)
  await (await open()).cleanup()
}
const first = await open()
const { studio, page, send } = first
const project_id = crypto.randomUUID()
const actorId = crypto.randomUUID()
const roleId = crypto.randomUUID()
const role = studio + '/entities/character/' + roleId
const actor = studio + '/entities/actor/' + actorId
const files = studio + '/files/'
const photo = async color => {
  await page.setContent('<body style="background:' + color + '">')
  return { name: color + '.png', mimeType: 'image/png', buffer: await page.screenshot() }
}
let verify
try {
  await send(studio + '/projects', { id: project_id, name: '试镜', style: '真人都市' })
  await send(studio + '/entities/actor', { id: actorId, project_id, name: '江涛' })
  await send(studio + '/entities/character', { id: roleId, project_id, name: '林渡', description: '巡夜人' })
  const costume = await photo('teal')
  const created = await page.request.post(role + '/looks', { multipart: {
    request_id: crypto.randomUUID(), name: '夜班', view_angle: 'FRONT', file: costume,
  } })
  assert.ok(created.ok(), await created.text())
  const look = (await created.json()).data
  const image = look.images[0]
  assert.equal(image.actual_actor, null)
  assert.equal((await send(role)).default_actor_id, null)
  await assignActor(send, role, actorId)
  const portrait = await photo('gold')
  const uploaded = await page.request.post(files + 'upload', { multipart: { project_id, file: portrait } })
  assert.ok(uploaded.ok(), await uploaded.text())
  const data = { file_id: (await uploaded.json()).data.id, view_angle: 'FRONT' }
  const member = await send(actor + '/images', data)
  verify = async ({ page, send, api }) => {
    assert.equal((await page.request.post(role + '/images', { data })).status(), 409)
    assert.equal((await page.request.post(role + '/publish-to-library', { data: {} })).status(), 409)
    assert.deepEqual((await send(role + '/images')).items, [])
    const character = await send(role)
    assert.equal(character.description, '巡夜人')
    assert.equal(character.default_actor_id, actorId)
    assert.equal((await send(actor)).name, '江涛')
    const { items } = await send(actor + '/images')
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    assert.deepEqual(items.filter(item => item.file_id).map(item => [item.id, item.file_id]), [[member.id, member.file_id]])
    const looks = await send(role + '/looks')
    assert.deepEqual(looks.map(item => item.id), [look.id])
    assert.deepEqual(looks[0].images, [image])
    const controls = api + '/test/runtime-controls'
    for (const [item, file, owner] of [[image, costume, roleId], [member, portrait, actorId]]) {
      const path = files + item.file_id
      const info = await send(path)
      assert.deepEqual(info.projects, { [project_id]: '试镜' })
      assert.equal(info.asset_locations.length, 1)
      const [location] = info.asset_locations
      assert.equal(location.asset_id, owner)
      assert.equal(owner === roleId ? location.look_image_id : location.image_id, item.id)
      const download = await page.request.get(path + '/download')
      assert.equal(download.status(), 200)
      assert.deepEqual(await download.body(), file.buffer)
      assert.equal(info.size_bytes, file.buffer.length)
      process.stdout.write([item.file_id, info.size_bytes, createHash('sha256').update(file.buffer).digest('hex')].join(' ') + '\n')
      await send(controls, { subject: ['default', 'reader'], denied_projects: [project_id] })
      for (const target of [path, path + '/download']) {
        assert.equal((await page.request.get(target)).status(), 404)
      }
      await send(controls, { subject: ['default', 'admin'] })
    }
    assert.deepEqual((await send(api + '/api/v1/film/tasks?project_id=' + project_id)).items, [])
  }
  await verify(first)
} finally { await first.cleanup() }
initialize()
assert.match(run('alembic', 'current'), /^c02e06000004 /)
const restarted = await open()
try { await verify(restarted) } finally { await restarted.cleanup() }
