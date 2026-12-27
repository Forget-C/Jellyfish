import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a5_t25-', port: 25525, apiPort: 25625, env: { CHAPTER_IDENTITY_TEST: '1', CANDIDATE_VIEWS: '1' },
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
  const upload = async (project_id, color) => {
    await page.setContent('<body style="background:' + color + '">同名</body>')
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 96, height: 64 } })
    const response = await page.request.post(files + '/upload', { multipart: {
      project_id, file: { name: 'portrait25.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(response.ok(), await response.text())
    return [(await response.json()).data, buffer]
  }
  const a = await project('归航')
  const b = await project('隐藏乙项目')
  const local = await actor(a.id, '江涛')
  const hidden = await actor(b.id, '隐藏乙演员')
  const [file, bytes] = await upload(a.id, 'red')
  const path = files + '/' + file.id
  const download = path + '/download'
  const join = path + '/projects/' + b.id + '?request_id=' + crypto.randomUUID()
  await login('member')
  await send(join, undefined, 'PUT')
  const receipt = join + '&action=join'
  await send(receipt)
  await login()
  const album = row => actors + '/' + row.id + '/images'
  const add = row => send(album(row), { file_id: file.id, view_angle: 'FRONT' })
  await add(local)
  const [portrait] = (await send(album(local))).items.filter(row => row.file_id)
  const roles = studio + '/entities/character'
  const role = name => send(roles, { id: crypto.randomUUID(), project_id: a.id, name })
  const source = await role('林渡')
  const target = await role('白露')
  const uploadLook = await page.request.post(roles + '/' + source.id + '/looks', { multipart: {
    file: { name: 'work.png', mimeType: 'image/png', buffer: bytes },
    name: '工装', request_id: crypto.randomUUID(), view_angle: 'FRONT',
  } })
  assert.ok(uploadLook.ok(), await uploadLook.text())
  const look = (await uploadLook.json()).data
  const image = look.images[0]
  const loan = roles + '/' + target.id + '/looks/borrowed'
  await login('admin', [], 'other')
  const twin = await project('归航')
  const [foreign] = await upload(twin.id, 'blue')
  assert.notEqual(foreign.id, file.id)
  const listing = files + '?q=portrait25'
  const ids = async () => (await send(listing)).items.map(row => row.id)
  assert.deepEqual(await ids(), [foreign.id])
  const safe = data => {
    for (const key of [b.id, hidden.id, foreign.id, '隐藏乙']) assert.ok(!JSON.stringify(data).includes(key), key)
  }
  const denied = async (response, statuses = [403, 404]) => {
    const body = await response.text()
    assert.ok(statuses.includes(response.status()), response.status() + ' ' + body.slice(0, 250))
    safe(body)
    return response.status()
  }
  for (const url of [path, download, receipt]) await denied(await page.request.get(url))
  const inspect = async () => {
    await login('reader', [b.id])
    const view = await send(path)
    assert.deepEqual(view.projects, { [a.id]: a.name })
    assert.equal(view.visible_usage_count, 1)
    assert.equal(view.usage_count, null)
    assert.equal(view.can_request_deletion, false)
    assert.deepEqual(view.asset_locations.map(row => row.asset_name), ['江涛'])
    const result = [view, await send(listing), await send(files + '/filters/positions')]
    for (const state of ['in_use', 'unused', 'history']) {
      const list = await send(listing + '&usage_status=' + state)
      assert.deepEqual(list.items.map(row => row.id), state === 'in_use' ? [file.id] : [])
      result.push(list)
    }
    safe(result)
    assert.deepEqual(await ids(), [file.id])
    const original = await page.request.get(download)
    assert.match(original.headers()['cache-control'], /no-store/)
    assert.deepEqual(await original.body(), bytes)
    await denied(await page.request.post(album(local), { data: { file_id: file.id, view_angle: 'RIGHT' } }))
    await denied(await page.request.get(receipt))
    return result
  }
  const before = await inspect()
  // 下载资格不授予写入角色、发布演员副本或采用新档案照的权限。
  assert.deepEqual(await (await page.request.get(files + '/' + image.file_id + '/download')).body(), bytes)
  await denied(await page.request.post(loan, { data: {
    source_character_id: source.id, look_id: look.id, image_id: image.id, file_id: image.file_id, purpose: '袖口',
  } }))
  const { id, file_id, view_angle, is_primary, is_view_default } = portrait
  await denied(await page.request.post(actors + '/' + local.id + '/publish-to-library', { data: {
    name: '江海', expected_actor_fields: {}, expected_profile_images: [{ id, file_id, view_angle, is_primary, is_view_default }],
  } }))
  assert.deepEqual(await send(loan), [])
  await login()
  await add(hidden)
  assert.deepEqual(await inspect(), before)
  process.stdout.write(JSON.stringify({ shared: file.id, foreign: foreign.id }) + '\n')
  const button = name => page.getByRole('button', { name, exact: true })
  const preview = async url => {
    await page.goto(origin + url)
    await button('预览' + file.name).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('link', { name: /江涛.*图片/ }).waitFor()
    safe(await dialog.innerHTML())
    assert.equal(await dialog.getByRole('button', { name: /删除文件/ }).count(), 0)
  }
  await preview('/files')
  await preview('/projects/' + a.id + '?tab=files')
  const [opened] = await Promise.all([
    page.waitForEvent('popup'), page.getByRole('dialog').getByRole('link', { name: /江涛.*图片/ }).click(),
  ])
  const selected = opened.getByRole('button', { name: '预览正面图片 ' + portrait.id, pressed: true, exact: true })
  await selected.waitFor()
  await opened.reload()
  await selected.waitFor()
  await opened.close()
  await login('member', [b.id])
  await page.goto(origin + '/projects/' + a.id + '?tab=actors')
  await button(local.name).click()
  await button('从已有文件选择').click()
  await button('选择 ' + file.name).waitFor()
  safe(await page.getByRole('dialog').last().innerHTML())
  const cached = () => page.evaluate(async url => (await fetch(url)).status, new URL(download).pathname)
  assert.equal(await cached(), 200)
  await login('member', [a.id, b.id])
  assert.equal(await cached(), 404)
  await page.goto('about:blank')
  assert.deepEqual(await ids(), [])
  for (const url of [path, download, receipt]) await denied(await page.request.get(url))
  await login('admin', [], 'default', [b.id])
  const removal = path + '/projects/' + b.id + '?request_id=' + crypto.randomUUID()
  await denied(await page.request.delete(removal), [503])
  await login('member')
  assert.equal((await send(receipt)).present, true)
  await login()
  const detail = await send(path)
  assert.equal(detail.usage_count, 2)
  assert.deepEqual(detail.asset_locations.map(row => row.asset_name).sort(), [local.name, hidden.name].sort())
  assert.equal((await page.request.delete(removal)).status(), 409)
  assert.equal((await page.request.delete(path)).status(), 409)
  assert.deepEqual(await send(path), detail)
  await send(controls, { pause_worker: true })
  const [pending] = await upload(b.id, 'green')
  const pendingPath = files + '/' + pending.id
  assert.equal((await send(pendingPath)).deletion_project_id, b.id)
  const task = await send(studio + '/generation-tasks/projects/' + b.id + '/appearance-candidates', {
    appearance: '私有输入', references: [{ file_id: file.id, purpose: 'appearance' }, { file_id: pending.id, purpose: 'appearance' }],
  })
  assert.equal((await send(pendingPath)).deletion_project_id, null)
  assert.equal((await page.request.delete(pendingPath + '?project_id=' + b.id)).status(), 409)
  assert.equal((await page.request.delete(pendingPath + '/projects/' + b.id + '?request_id=' + crypto.randomUUID())).status(), 409)
  const queued = await send(path)
  assert.deepEqual(queued.task_locations, [{ task_id: task.task_id, role: 'input', state: 'queued' }])
  assert.equal((await page.request.delete(path)).status(), 409)
  assert.deepEqual(await inspect(), before)
  await login()
  await send(api + '/api/v1/film/tasks/' + task.task_id + '/cancel', {})
  assert.deepEqual(await inspect(), before)
  process.stdout.write(JSON.stringify({ cancelled: task.task_id, pending: pending.id }) + '\n')
} finally {
  await cleanup()
}
