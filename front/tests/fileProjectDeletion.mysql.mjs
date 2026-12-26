import { reviewedPhotos } from './actorPhotoReview.mjs'
// 隔离环境和受控主体见 backend/tests/support/file_media_access.py。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile, rename } from 'node:fs/promises'
import { chromium, request } from 'playwright'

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
const projects = studio + '/projects'
const actors = studio + '/entities/actor'
const replacement = run + '-new'
async function data(response) {
  assert.ok(response.ok(), await response.text())
  return (await response.json()).data
}
async function create(id, name = id) {
  await data(await admin.post(projects, { data: { id, name, style: '真人都市' } }))
}
async function upload(name, color, personal = false) {
  const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
  const file = { name: run + name + '.png', mimeType: 'image/png', buffer }
  const result = await data(await (personal ? member : admin).post(files + '/upload', {
    multipart: personal ? { file } : { project_id: a, file },
  }))
  return { ...result, buffer }
}
async function attach(project, image) {
  const id = randomUUID()
  await data(await admin.post(actors, { data: { id, name: id, project_id: project } }))
  await data(await admin.post(actors + '/' + id + '/images', { data: { file_id: image.id } }))
  return id
}
async function check(client, image, owners, actor) {
  const path = files + '/' + image.id
  const detail = await data(await client.get(path))
  assert.deepEqual(Object.keys(detail.projects).sort(), owners)
  assert.equal(detail.visible_usage_count, actor ? 1 : 0)
  if (actor) assert.equal(detail.asset_locations[0].asset_id, actor)
  assert.deepEqual(await (await client.get(path + '/download')).body(), image.buffer)
}
const browser = await chromium.launch()
try {
  await create(a)
  await create(b)
  await writeFile(grants + '.new', JSON.stringify({ default: { operator: { [a]: 'read', [b]: 'read', [replacement]: 'read' } } }))
  await rename(grants + '.new', grants)
  const original = await upload('source', 'red')
  const source = await attach(a, original)
  const library = await data(await admin.post(actors + '/' + source + '/publish-to-library', { data: {
    expected_profile_images: reviewedPhotos(await data(await admin.get(actors + '/' + source + '/images'))),
    name: 'copy-' + run,
  } }))
  const copyId = (await data(await admin.get(actors + '/' + library.id + '/images'))).items[0].file_id
  const copy = { ...await data(await member.get(files + '/' + copyId)), buffer: original.buffer }
  assert.ok(!copy.name.includes(original.name))
  assert.notEqual(copy.id, original.id)
  const shared = await upload('shared', 'blue')
  await data(await admin.put(files + '/' + shared.id + '/projects/' + b + '?request_id=' + randomUUID()))
  const target = await attach(b, shared)
  const personal = await upload('personal', 'green', true)
  console.log(run, original.id, shared.id, personal.id, copy.id)
  await check(member, original, [a], source)
  await check(member, shared, [a, b], target)
  await check(member, personal, [])
  await check(member, copy, [], library.id)
  assert.equal((await member.delete(projects + '/' + a)).status(), 403)
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(10000)
  await page.goto(web + '/projects')
  const remove = page.getByRole('button', { name: '删除 ' + a })
  const dialog = page.getByRole('dialog')
  await remove.click()
  await dialog.getByRole('button', { name: /取\s*消/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await check(member, original, [a], source)
  await check(member, shared, [a, b], target)
  await remove.click()
  const deleting = page.waitForResponse(r => r.url().endsWith(projects + '/' + a) && r.request().method() === 'DELETE')
  await dialog.getByRole('button', { name: /删\s*除/ }).click()
  await data(await deleting)
  await check(admin, original, [])
  await check(member, shared, [b], target)
  await check(member, personal, [])
  await check(member, copy, [], library.id)
  await create(replacement, a)
  const lateJoin = files + '/' + shared.id + '/projects/' + a + '?request_id=' + randomUUID()
  assert.equal((await admin.put(lateJoin)).status(), 404)
  await check(admin, shared, [b], target)
  assert.deepEqual((await data(await member.get(files + '?project_id=' + replacement))).items, [])
  const stranger = { headers: { 'X-Synth-User': 'reader' } }
  for (const file of [original, personal, shared]) {
    assert.equal((await admin.get(files + '/' + file.id + '/download', stranger)).status(), 404)
  }
  assert.equal((await member.get(files + '/' + copy.id, { headers: { 'X-Synth-Tenant': 'other' } })).status(), 404)
  for (const suffix of ['', '/download', '/thumbnail']) {
    assert.equal((await member.get(files + '/' + original.id + suffix)).status(), 404)
  }
  assert.equal((await member.get(actors + '/' + source)).status(), 404)
  assert.equal((await data(await member.get(actors + '/' + library.id))).source_id, null)
  const view = await browser.newPage({ locale: 'zh-CN', extraHTTPHeaders: headers })
  view.setDefaultTimeout(10000)
  await view.goto(web + '/projects/' + b + '?tab=files')
  await view.getByRole('button', { name: '预览' + shared.name }).click()
  await view.getByRole('dialog').getByText('#' + shared.id, { exact: true }).waitFor()
  await view.goto(web + '/files')
  await view.reload()
  const card = file => view.getByRole('article', { name: file.name, exact: true }).filter({ hasText: file.id.slice(0, 8) })
  for (const file of [personal, shared, copy]) {
    await card(file).getByRole('button', { name: '预览' + file.name }).click()
    const preview = view.getByRole('dialog')
    await preview.getByText('#' + file.id, { exact: true }).waitFor()
    await preview.locator('img').first().evaluate(img => img.decode())
    await view.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
  }
  assert.equal(await card(original).count(), 0)
} finally {
  await browser.close()
  await member.dispose()
  await admin.dispose()
}
