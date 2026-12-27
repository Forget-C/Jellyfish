import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a6_t28-', port: 28628, apiPort: 29628, env: { CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const login = (user = 'admin', denied_projects = [], tenant = 'default', unavailable_projects = []) =>
    send(controls, { subject: [tenant, user], denied_projects, unavailable_projects })
  const project = name => send(studio + '/projects', { id: crypto.randomUUID(), name, style: '真人都市' })
  const actors = studio + '/entities/actor'
  const actor = (project_id, name) => send(actors, { id: crypto.randomUUID(), project_id, name })
  const files = studio + '/files'
  const a = await project('归航甲')
  const b = await project('归航乙')
  const local = await actor(a.id, '江涛')
  const shared = await actor(b.id, '江涛')
  const path = row => actors + '/' + row.id
  const album = row => path(row) + '/images'
  const rows = async row => (await send(album(row))).items.filter(item => item.file_id)
  const upload = async (name, buffer) => {
    const response = await page.request.post(files + '/upload', { multipart: {
      project_id: a.id, file: { name, mimeType: 'image/png', buffer },
    } })
    assert.equal(response.status(), 201)
    return (await response.json()).data
  }
  const empty = await upload('empty.png', Buffer.alloc(0))
  const rejected = await page.request.post(album(local), { data: { file_id: empty.id, view_angle: 'FRONT' } })
  assert.equal(rejected.status(), 422)
  assert.deepEqual(await rows(local), [])
  console.log('empty', rejected.status())
  await page.setContent('<body style="background:coral">28</body>')
  const bytes = await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 64 } })
  const original = await upload('portrait28.png', bytes)
  const file = row => files + '/' + row.file_id
  const root = files + '/' + original.id
  await send(root + '/projects/' + b.id + '?request_id=' + crypto.randomUUID(), undefined, 'PUT')
  const add = row => send(album(row), { file_id: original.id, view_angle: 'FRONT' })
  const first = await add(local)
  const second = await add(shared)
  const copy = ({ id, file_id, view_angle, is_primary, is_view_default }) => ({
    name: '江涛', expected_actor_fields: {}, expected_profile_images: [{ id, file_id, view_angle, is_primary, is_view_default }],
  })
  const library = await send(path(local) + '/publish-to-library', copy(first))
  const [third] = await rows(library)
  const imported = await send(actors + '/image-source', {
    ...copy(third), name: '江涛乙副本', id: crypto.randomUUID(), project_id: b.id, source_id: library.id,
  })
  const [fourth] = await rows(imported)
  assert.equal(first.file_id, second.file_id)
  assert.equal(new Set([first, third, fourth].map(row => row.file_id)).size, 3)
  assert.equal(new Set([first, second, third, fourth].map(row => row.id)).size, 4)
  console.log(a.id, b.id, bytes.length, Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'))
  const check = async (row, projects, uses) => {
    const detail = await send(file(row))
    console.log(detail.name, row.file_id, detail.projects, detail.asset_locations.map(loc => [loc.asset_id, loc.image_id]))
    assert.deepEqual(detail.projects, Object.fromEntries(projects.map(p => [p.id, p.name])))
    assert.deepEqual(detail.asset_locations.map(loc => [loc.asset_id, loc.image_id]).sort(), uses.map(([who, pic]) => [who.id, pic.id]).sort())
    assert.equal(detail.size_bytes, bytes.length)
    assert.deepEqual(await (await page.request.get(file(row) + '/download')).body(), bytes)
    return detail
  }
  const both = [[local, first], [shared, second]]
  const independent = [[imported, fourth]]
  await check(first, [a, b], both)
  await check(third, [], [[library, third]])
  await check(fourth, [b], independent)
  const filter = async (project, expected) => {
    const query = files + '?q=portrait&usage_status=in_use' + (project ? '&project_id=' + project.id : '')
    const list = (await send(query)).items
    assert.deepEqual(list.map(row => row.id).sort(), expected.map(row => row.file_id).sort())
    return list
  }
  await filter(null, [first, third, fourth])
  await filter(a, [first])
  await filter(b, [first, fourth])
  const visit = async (project, who, pic) => {
    await page.goto(origin + (project ? '/projects/' + project.id + '?tab=files' : '/files'))
    const dialog = page.getByRole('dialog')
    if (project) {
      const detail = await send(file(pic))
      await page.getByRole('button', { name: '预览' + detail.name, exact: true }).click()
    } else {
      await page.locator('article').filter({ has: page.locator('[title="' + pic.file_id + '"]') }).locator('.file-preview-trigger').click()
    }
    await dialog.getByText('#' + pic.file_id, { exact: true }).first().waitFor()
    const [opened] = await Promise.all([
      page.waitForEvent('popup'), dialog.locator('a[href*="' + who.id + '"]').click(),
    ])
    await opened.getByRole('button', { name: '预览正面图片 ' + pic.id, pressed: true, exact: true }).waitFor()
    await opened.close()
    console.log('opened', pic.id)
  }
  await visit(a, local, first)
  await visit(b, shared, second)
  await visit(null, library, third)
  await visit(b, imported, fourth)
  const denied = async url => {
    const response = await page.request.get(url)
    assert.ok([403, 404].includes(response.status()), url)
    assert.doesNotMatch(await response.text(), /江涛|归航/)
  }
  await login('reader', [b.id])
  const restricted = await check(first, [a], [[local, first]])
  const visible = JSON.stringify([restricted, await filter(a, [first]), await send(files + '/filters/positions')])
  for (const key of [b.id, shared.id, imported.id, fourth.file_id, b.name]) assert.ok(!visible.includes(key))
  await denied(file(fourth) + '/download')
  await denied(path(imported))
  await login('admin', [], 'other')
  await filter(null, [])
  for (const pic of [first, third, fourth]) {
    await denied(file(pic))
    await denied(file(pic) + '/download')
  }
  for (const who of [local, shared, imported, library]) await denied(path(who))
  await login()
  await send(path(library), { name: '库新名', expected_settings: { name: library.name } }, 'PATCH')
  const member = album(local) + '/' + first.id
  const review = await send(member + '/removal')
  const result = await page.request.delete(member + '?review=' + review.review)
  assert.equal(result.status(), 200, await result.text())
  assert.deepEqual(await rows(local), [])
  await check(first, [a, b], [[shared, second]])
  await check(third, [], [[library, third]])
  await login('member', [a.id])
  await denied(path(local))
  await check(second, [b], [[shared, second]])
  await send(path(imported), { name: '乙独立', expected_settings: { name: imported.name } }, 'PATCH')
  assert.equal((await send(path(imported))).name, '乙独立')
  assert.deepEqual(await rows(imported), [fourth])
  assert.deepEqual(await rows(shared), [second])
  await check(fourth, [b], independent)
  await visit(b, imported, fourth)
  await login()
  assert.equal((await send(path(library))).name, '库新名')
} finally {
  await cleanup()
}
