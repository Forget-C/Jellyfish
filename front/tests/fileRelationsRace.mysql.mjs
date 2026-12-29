// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { request } from 'playwright'
import { queuedWrites } from './personLockRace.mjs'

const { SYNTH_GRANTS: grants, S12A_FRONT: web, S12A_API: baseURL } = process.env
assert.match(web, /^http:\/\/127\.0\.0\.1:412\d{2}$/)
assert.match(baseURL, /^http:\/\/127\.0\.0\.1:512\d{2}$/)
assert.match(grants, /^(?:\/private)?\/tmp\/(?:s12a-env\/)?(?:t\d{2}\.\w+|s12a\d{2})\/grants\.json$/)
const studio = '/api/v1/studio'
const files = studio + '/files'
const run = randomUUID().slice(0, 8)
const [a, b] = ['-a', '-b'].map(s => run + s)
const admin = await request.newContext({ baseURL })
const headers = { 'X-Synth-User': 'operator' }
const member = await request.newContext({ baseURL, extraHTTPHeaders: headers })
async function grant(source, target) {
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: source, [b]: target } } }))
  await rename(grants + '.new', grants)
}
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
async function upload(name) {
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  return data(await admin.post(files + '/upload', { multipart: { project_id: a, file } }))
}
assert.equal(process.env.CANVAS_BROWSER_DATABASE_URL, 'mysql+aiomysql://synth:synth@127.0.0.1:33238/synth')
assert.equal(baseURL, 'http://127.0.0.1:51238')
for (const id of [a, b]) await data(await admin.post(studio + '/projects', { data: { id, name: id, style: '真人都市' } }))
await grant('read', 'none')
const scenes = studio + '/entities/scene'
async function compete(hidden, deleteFirst) {
  const { id } = await upload(String(hidden) + deleteFirst)
  const path = files + '/' + id
  const join = () => admin.put(path + '/projects/' + b + '?request_id=' + randomUUID())
  const reference = key => admin.post(scenes, { data: {
    id: key, name: key, project_id: b, references: [{ file_id: id, role: 'design' }],
  } })
  if (hidden) await data(await join())
  const review = await data(await admin.get(path))
  const limited = async () => {
    const detail = await member.get(path).then(data)
    const denied = await member.delete(path + '?project_id=' + a)
    assert.equal(denied.status(), 403)
    return { ...detail, denial: await denied.json() }
  }
  const before = await limited()
  assert.ok(!JSON.stringify(before).includes(b))
  assert.equal(before.visible_usage_count, 0)
  assert.equal(review.usage_count, 0)
  if (hidden) assert.ok(review.can_request_deletion && review.deletion_revision)
  else assert.equal(review.deletion_project_id, a)
  const query = hidden
    ? '?confirmed_project_ids=' + a + '&confirmed_project_ids=' + b + '&confirmed_revision=' + review.deletion_revision
    : '?project_id=' + a
  const remove = () => admin.delete(path + query)
  const add = hidden ? () => reference(id) : join
  const results = await queuedWrites(hidden ? 'project' : 'file', hidden ? b : id, ...(deleteFirst ? [remove, add] : [add, remove]))
  console.log({ id, hidden, deleteFirst, responses: await Promise.all(results.map(r => r.text())) })
  await data(results[0])
  assert.equal(results[1].status(), deleteFirst ? 410 : 409)
  const after = await data(await admin.get(path))
  if (deleteFirst) {
    assert.ok(['pending', 'deleted'].includes(after.deletion_status))
    assert.deepEqual(after.projects, {})
    assert.equal((await admin.get(path + '/download')).status(), 410)
    if (hidden) assert.equal((await admin.get(scenes + '/' + id)).status(), 404)
    return
  }
  assert.equal(after.deletion_status, null)
  assert.deepEqual(after.projects, { [a]: a, [b]: b })
  assert.deepEqual(await (await admin.get(path + '/download')).body(), buffer)
  assert.equal(after.usage_count, hidden ? 1 : 0)
  assert.deepEqual(await limited(), before)
  if (hidden) {
    assert.equal((await data(await admin.get(scenes + '/' + id))).references[0].file_id, id)
    for (const suffix of ['x', 'y']) await data(await reference(id + suffix))
    assert.equal((await data(await admin.get(path))).usage_count, 3)
    assert.deepEqual(await limited(), before)
  }
}
for (const hidden of [false, true]) {
  for (const deleteFirst of [false, true]) await compete(hidden, deleteFirst)
}
await admin.dispose()
await member.dispose()
