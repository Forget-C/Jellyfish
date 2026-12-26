import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t32-', port: 28132, apiPort: 29132, env: { CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const local = await send(actors, { id: crypto.randomUUID(), name: '江涛', project_id: project.id })
  const controls = api + '/test/runtime-controls'
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '隐藏乙项目', style: '真人都市' })
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const foreign = await create(other.id)
  const library = await create(null)
  const actor = row => actors + '/' + row.id
  const roles = studio + '/entities/character'
  const createRole = (project_id, id) => send(roles, { project_id, id, name: '林渡' })
  const role = roles + '/' + (await createRole(project.id, foreign.id)).id
  const twin = roles + '/' + (await createRole(other.id, local.id)).id
  const file = key => studio + '/files/' + key
  const admin = ['default', 'admin']
  const switchTo = async (subject, denied_projects = []) => {
    await send(controls, { subject, denied_projects })
    console.log(subject, denied_projects)
  }
  const reject = async (promise, expected) => {
    const response = await promise
    const body = await response.text()
    assert.equal(response.status(), expected, body.slice(0, 500))
    assert.doesNotMatch(body, /隐藏乙项目|乙图|孤图|私有输入|江涛|林渡/)
    assert.ok(!body.includes(other.id))
    console.log(response.status(), new URL(response.url()).pathname)
  }
  const upload = async (name, color, project_id, url = studio + '/files/upload') => {
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const result = await page.request.post(url, { multipart: {
      ...(project_id && { project_id }), ...(!url.endsWith('upload') && { name, request_id: crypto.randomUUID(), view_angle: 'FRONT' }),
      file: { name: name + '.png', mimeType: 'image/png', buffer },
    } })
    assert.ok(result.ok(), await result.text())
    return [(await result.json()).data, buffer]
  }
  const [candidate] = await upload('孤图', 'white')
  const pictures = []
  for (const [row, name, color] of [[local, '甲图', 'red'], [foreign, '乙图', 'blue'], [library, '库图', 'lime']]) {
    const [item, bytes] = await upload(name, color, row.project_id)
    const member = await send(actor(row) + '/images', { file_id: item.id, view_angle: 'FRONT' })
    pictures.push({ row, item, bytes, member })
  }
  const [a, b, lib] = pictures
  const [look, original] = await upload('工装', 'yellow', null, role + '/looks')
  const [hidden] = await upload('隐藏乙项目', 'cyan', null, twin + '/looks')
  const tasks = api + '/api/v1/film/tasks'
  const initial = await send(tasks)
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async current => {
    await page.goto(origin + '/projects/' + project.id + '?tab=roles')
    await button('林渡').click()
    await button('默认演员 · ' + current).waitFor()
  }
  await switchTo(['default', 'member'], [other.id])
  await open('未选角')
  page.setDefaultTimeout(6000)
  await button('默认演员 · 未选角').click()
  await page.getByRole('radio', { name: '江涛', exact: true }).check()
  const saved = page.waitForResponse(r => r.url().endsWith('/default-actor') && r.request().method() === 'PUT')
  await button('保存选角').click()
  assert.equal((await saved).status(), 200)
  await open('江涛')
  assert.equal((await send(role)).default_actor_id, local.id)
  await page.goto('about:blank')
  await switchTo(admin)
  const snapshot = async () => {
    const paths = [tasks, role, twin, role + '/looks', twin + '/looks', file(candidate.id),
      file(look.images[0].file_id), file(hidden.images[0].file_id)]
    for (const { row, item } of pictures) paths.push(actor(row), actor(row) + '/images', file(item.id))
    return Promise.all(paths.map(path => send(path)))
  }
  const before = await snapshot()
  const client = (await device()).request
  const cast = actor_id => client.put(role + '/default-actor', { data: { actor_id, expected_actor_id: local.id } })
  const attach = key => client.post(actor(local) + '/images', { data: { file_id: key } })
  const edit = row => client.patch(actor(row), { data: { name: '误改' } })
  const download = key => client.get(file(key) + '/download')
  await reject(cast(library.id), 422)
  await reject(cast(foreign.id), 422)
  assert.deepEqual(await (await download(b.item.id)).body(), b.bytes)
  await reject(attach(b.item.id), 403)
  await reject(client.patch(actor(local) + '/images/' + b.member.id, { data: { view_angle: 'LEFT' } }), 404)
  await reject(client.put(role + '/looks/' + look.id + '/images/' + hidden.images[0].id + '/selection/view-default', { data: { expected_angle: 'FRONT', expected_image_id: null } }), 404)
  await reject(client.patch(role + '/looks/' + hidden.id, { data: { name: '误改', expected: { name: hidden.name } } }), 404)
  await send(controls, { unavailable_media_key: 'files/' + candidate.id + '.png' })
  await reject(attach(candidate.id), 409)
  await send(controls, { unavailable_media_key: '' })
  const sound = await client.post(studio + '/files/upload', { multipart: { file: {
    name: 'tone.wav', mimeType: 'audio/wav',
    buffer: Buffer.from('524946462600000057415645666d74201000000001000100401f0000401f00000100080064617461020000008080', 'hex'),
  } } })
  const tone = (await sound.json()).data
  await reject(attach(tone.id), 422)
  assert.equal((await send(file(tone.id))).usage_count, 0)
  await switchTo(['default', 'reader'], [other.id])
  await open('江涛')
  for (const { row, item, bytes } of [a, lib]) {
    assert.equal((await send(actor(row))).name, '江涛')
    assert.deepEqual(await (await download(item.id)).body(), bytes)
    const usage = JSON.stringify(await send(file(item.id)))
    for (const secret of [other.id, b.item.id, candidate.id, hidden.id, '隐藏乙项目']) {
      assert.ok(!usage.includes(secret))
    }
    await reject(edit(row), 403)
  }
  await reject(cast(null), 403)
  await reject(attach(a.item.id), 403)
  await reject(download(candidate.id), 404)
  await reject(client.get(file(candidate.id)), 404)
  await reject(attach(candidate.id), 403)
  await reject(client.get(twin), 403)
  await reject(client.get(actor(foreign)), 403)
  await reject(download(b.item.id), 404)
  await reject(client.delete(file(b.item.id) + '?project_id=' + project.id), 403)
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await button('江涛').waitFor()
  await switchTo(['default', 'member'], [project.id, other.id])
  await button('江涛').click()
  await page.getByText('当前身份已改变，请重新进入工作区。', { exact: true }).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /林渡|江涛|隐藏乙项目|甲图|乙图/)
  await page.goto('about:blank')
  await reject(client.get(role), 403)
  await reject(edit(local), 403)
  await reject(download(a.item.id), 404)
  await switchTo(['other', 'admin'])
  await reject(client.post(actors, { data: { id: library.id, name: '同号' } }), 409)
  await reject(client.get(actor(library)), 404)
  await reject(edit(local), 404)
  await reject(download(lib.item.id), 404)
  const separate = await create(null)
  assert.notEqual(separate.id, library.id)
  await switchTo(admin)
  await open('江涛')
  await page.goto(origin + '/assets?tab=actor')
  await page.getByRole('link', { name: '江涛', exact: true }).click()
  await button('预览正面图片 ' + lib.member.id).waitFor()
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await send(tasks), initial)
  for (const { row, item, bytes, member } of pictures) {
    const detail = await send(file(item.id))
    assert.ok(detail.asset_locations.some(loc => loc.asset_id === row.id && loc.image_id === member.id))
    assert.deepEqual(await (await download(item.id)).body(), bytes)
    console.log(row.id, item.id, member.id, detail.usage_count)
  }
  assert.deepEqual(await (await download(look.images[0].file_id)).body(), original)
  // 独立任务对照，仅受理，确保 Worker 不会取得该请求。
  await send(controls, { pause_worker: true })
  const slot = (await send(actor(local) + '/images')).items.find(row => !row.file_id)
  const retired = studio + '/generation-tasks/actors/' + local.id + '/slots/' + slot.id + '/tasks'
  const request = {
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    data: { model_id: 'story-image-model', execution_prompt: '私有输入',
      operation_input: { kind: 'image_generation', size: '1024x1024' } },
  }
  await reject(page.request.post(retired, request), 409)
  // 演员槽位停写后，仍以合法的共用资产槽位核对可见进度与私有输入的边界。
  const prop = await send(studio + '/entities/prop', { id: crypto.randomUUID(), name: '书包', project_id: project.id })
  const image = (await send(studio + '/entities/prop/' + prop.id + '/images')).items[0]
  const path = studio + '/generation-tasks/assets/prop/' + prop.id + '/slots/' + image.id + '/tasks'
  const accepted = await page.request.post(path, request)
  assert.equal(accepted.status(), 201, await accepted.text())
  const { task_id } = (await accepted.json()).data
  await switchTo(['default', 'reader'], [other.id])
  const group = await send(tasks + '?project_id=' + project.id)
  assert.deepEqual(group.items.map(item => item.task_id), [task_id])
  assert.doesNotMatch(JSON.stringify(group), /私有输入/)
  const detail = tasks + '/' + task_id
  assert.equal((await send(detail + '/status')).status, 'queued')
  assert.doesNotMatch(JSON.stringify(await send(detail + '/result')), /私有输入/)
  await reject(client.get(detail + '/events'), 404)
  await reject(client.post(path, request), 403)
  await switchTo(admin)
  assert.deepEqual((await send(tasks)).items.map(item => item.task_id), [task_id])
  assert.equal((await send(detail + '/status')).status, 'queued')
  console.log(task_id)
} finally {
  await cleanup()
}
