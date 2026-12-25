import { rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, output, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t09-', port: 28109, apiPort: 29109, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const { send } = storyboardRequests(page, api + '/test/runtime-controls')
  const project = await send(studio + '/projects', {
    id: crypto.randomUUID(), name: '选图项目', style: '真人都市',
  })
  const actors = studio + '/entities/actor'
  const create = project_id => send(actors, { id: crypto.randomUUID(), name: '江涛', project_id })
  const local = await create(project.id)
  const library = await create(null)
  const images = actor => actors + '/' + actor.id + '/images'
  const rows = async actor => {
    const { items } = await send(images(actor))
    for (const slot of items.filter(item => !item.file_id)) assert.ok(!slot.is_primary && !slot.is_view_default)
    return items.filter(item => item.file_id)
  }
  const reopen = async ({ project_id }) => {
    await page.goto(origin + (project_id ? '/projects/' + project_id + '?tab=actors' : '/assets?tab=actor'))
    await page.getByRole(project_id ? 'button' : 'link', { name: '江涛', exact: true }).click()
    await page.locator('input[value="江涛"]').waitFor()
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const tasks = api + '/api/v1/film/tasks'
  const before = await send(tasks)
  const reject = async (actor, member, data, status) => {
    const response = await page.request.patch(images(actor) + '/' + member.id, { data })
    assert.equal(response.status(), status, await response.text())
  }
  const slot = (await send(images(local))).items[0]
  await reject(local, slot, { is_primary: true }, 422)
  assert.deepEqual(await rows(local), [])
  const blank = await page.request.post(images(local), { data: { is_primary: true } })
  assert.equal(blank.status(), 422)
  const originals = new Map()
  async function add(color, label) {
    await reopen(local)
    const buffer = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'])
    const chooser = page.waitForEvent('filechooser')
    await button('上传档案照').click()
    await (await chooser).setFiles({ name: color + '.png', mimeType: 'image/png', buffer })
    await page.getByText(label, { exact: true }).last().click()
    const confirmed = page.waitForResponse(r => r.url().endsWith('/images') && r.request().method() === 'POST')
    await button('确认加入档案').click()
    const response = await confirmed
    assert.ok(response.ok(), await response.text())
    const { data } = await response.json()
    originals.set(data.file_id, buffer)
    console.log(color, data.id, data.file_id, data.view_angle)
    return data
  }
  const front = await add('red', '正面')
  const alternative = await add('green', '正面')
  const a = await add('blue', '侧面')
  const b = await add('yellow', '侧面')
  const preview = member => button('预览侧面图片 ' + member.id).click()
  const gallery = async member => {
    await preview(member)
    await button('查看多角度图片').click()
  }
  const change = async (member, label, status = 200) => {
    const saved = page.waitForResponse(r => r.url().endsWith('/images/' + member.id) && r.request().method() === 'PATCH')
    await button(label).click()
    const response = await saved
    assert.equal(response.status(), status, await response.text())
  }
  await reopen(local)
  await gallery(a)
  const media = output + '/media'
  await rename(media, media + '-away')
  try {
    await change(a, '设为主图侧面图片 1', 409)
    await page.getByRole('dialog').getByText(/设置主图失败/).waitFor()
    await change(b, '设为侧面默认图 ' + b.id, 409)
    await page.getByRole('dialog').getByText(/设置视角默认图未能确认/).waitFor()
  } finally {
    await rename(media + '-away', media)
  }
  const verify = async (main, side) => {
    await reopen(local)
    await button('预览' + (main === front ? '正面' : '侧面') + '图片 ' + main.id).waitFor()
    const members = await rows(local)
    assert.equal(members.length, originals.size)
    assert.deepEqual(members.filter(m => m.is_primary).map(m => m.id), [main.id])
    assert.deepEqual(members.filter(m => m.is_view_default).map(m => m.id).sort(), [front.id, side.id].sort())
    return members
  }
  await verify(front, a)
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: local.id,
      source_image_id: alternative.id, file_id: alternative.file_id, view_angle: 'FRONT' }],
  })
  assert.equal(role.references[0].source_image_id, alternative.id)
  const entity = studio + '/entities/character/' + role.id
  const looks = entity + '/looks'
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'look.png', mimeType: 'image/png', buffer: originals.get(a.file_id) },
  } })
  assert.ok(upload.ok(), await upload.text())
  await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
  const controls = api + '/test/runtime-controls'
  const unchanged = () => Promise.all([send(entity), send(looks), send(actors + '/' + library.id),
    send(images(library)), send(studio + '/projects/' + project.id + '/story-identities'),
    send(studio + '/chapters?project_id=' + project.id)])
  assert.deepEqual(await send(tasks), before)
  await send(controls, { pause_worker: true })
  const look = (await send(looks))[0]
  const input = { request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
    references: [{ source_kind: 'actor', source_id: local.id, source_image_id: alternative.id,
      file_id: alternative.file_id, role: 'identity', view_angle: 'FRONT' }] }
  const target = looks + '/' + look.id + '/tasks'
  const accepted = await send(target, input)
  const readTask = async () => {
    const pending = (await send(looks + '?include_pending=true')).find(row => row.id === look.id)
    const task = pending.tasks.find(row => row.task_id === accepted.task_id)
    assert.equal(task.status, 'queued')
    assert.ok(task.generation.execution_prompt)
    const ref = task.generation.references[0]
    assert.equal(ref.source_image_id, alternative.id)
    assert.equal(ref.file_id, alternative.file_id)
    assert.equal(ref.view_angle, 'FRONT')
    return task
  }
  const queued = await readTask()
  const taskList = await send(tasks)
  const usage = await send(studio + '/files/' + alternative.file_id)
  assert.equal(usage.usage_count, 3)
  assert.deepEqual(usage.task_locations, [{ task_id: accepted.task_id, role: 'input', state: 'queued' }])
  console.log('受理', queued.task_id, queued.generation.references, usage.usage_count, usage.usage_status)
  const baseline = await unchanged()
  const writes = []
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/entities/')) writes.push(request.url())
  })
  await gallery(b)
  await button('放大侧面图片 2').click()
  await page.keyboard.press('Escape')
  await button('关闭').last().click()
  await preview(a)
  await verify(front, a)
  assert.deepEqual(writes, [])
  await gallery(a)
  await change(a, '设为主图侧面图片 1')
  await verify(a, a)
  await gallery(b)
  await change(b, '设为侧面默认图 ' + b.id)
  await verify(a, b)
  await add('purple', '侧面')
  const members = await verify(a, b)
  await reject(library, a, { is_primary: true }, 404)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  await reject(local, b, { is_primary: true }, 403)
  await send(controls, { subject: ['default', 'admin'] })
  assert.deepEqual(await verify(a, b), members)
  const unknown = await add('orange', '角度未定')
  async function correct(member, from, to, angle, defaults) {
    await reopen(local)
    await button('预览' + from + '图片 ' + member.id).click()
    await button('查看多角度图片').click()
    await button('校正视角 ' + member.id).click()
    const menu = page.getByRole('menu')
    if (member.id === front.id) await menu.getByText('原视角将补选可用默认图').waitFor({ timeout: 3000 })
    if (member.id === alternative.id) await menu.getByText('原视角将无默认图').waitFor({ timeout: 3000 })
    const choice = menu.getByRole('menuitem', { name: to, exact: true })
    assert.match(await choice.innerText(), member.id === front.id || member.id === alternative.id ? /保留默认图/ : /新增默认图/)
    const saved = page.waitForResponse(r => r.url().endsWith('/images/' + member.id) && r.request().method() === 'PATCH')
    await choice.click()
    const result = await saved
    assert.equal(result.status(), 200, await result.text())
    await reopen(local)
    await button('预览' + to + '图片 ' + member.id).waitFor()
    const after = await rows(local)
    assert.equal(after.length, originals.size)
    assert.equal(after.find(m => m.id === member.id).view_angle, angle)
    assert.deepEqual(after.filter(m => m.is_primary).map(m => m.file_id), [a.file_id])
    assert.deepEqual(Object.fromEntries(after.filter(m => m.is_view_default).map(m => [m.view_angle, m.id])), defaults)
    assert.equal(after.filter(m => m.is_view_default).length, Object.keys(defaults).length)
    console.log(member.id, from, to, defaults)
    return result.request().postDataJSON()
  }
  const stale = await correct(unknown, '角度未定', '背面', 'BACK', { FRONT: front.id, LEFT: b.id, BACK: unknown.id })
  await reject(local, unknown, stale, 409)
  await correct(front, '正面', '背面', 'BACK', { FRONT: alternative.id, LEFT: b.id, BACK: unknown.id })
  await correct(alternative, '正面', '侧面', 'LEFT', { LEFT: b.id, BACK: unknown.id })
  await correct(a, '侧面', '俯视', 'TOP', { LEFT: b.id, BACK: unknown.id, TOP: a.id })
  // 第一窗口已看到背面默认 8。第二窗口改选后，第一窗口不得按旧选择校正。
  await gallery(b)
  await button('校正视角 ' + b.id).click()
  const other = await device({ viewport: { width: 1440, height: 900 } })
  const changed = await other.request.patch(images(local) + '/' + front.id, { data: {
    is_view_default: true, expected_choice: { file_id: front.file_id, view_angle: 'BACK', view_default: unknown.id },
  } })
  assert.equal(changed.status(), 200, await changed.text())
  const conflict = page.waitForResponse(r => r.url().endsWith('/images/' + b.id) && r.request().method() === 'PATCH')
  await page.getByRole('menuitem', { name: '背面', exact: true }).click()
  assert.equal((await conflict).status(), 409)
  await page.getByRole('dialog').getByText(/视角校正未能确认/).first().waitFor()
  await reopen(local)
  await button('预览侧面图片 ' + b.id).waitFor()
  const latest = await rows(local)
  assert.equal(latest.find(m => m.id === b.id).view_angle, 'LEFT')
  assert.deepEqual(latest.filter(m => m.is_view_default).map(m => m.id).sort(), [front.id, a.id, b.id].sort())
  for (const member of [...members, unknown]) {
    const path = studio + '/files/' + member.file_id
    const detail = await send(path)
    assert.ok(detail.asset_locations.some(item => item.asset_id === local.id && item.image_id === member.id))
    assert.equal(detail.usage_count, member.id === alternative.id ? usage.usage_count : 1)
    if (member.id === alternative.id) {
      assert.deepEqual(detail.task_locations, usage.task_locations)
      assert.equal(detail.usage_status, usage.usage_status)
    }
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), originals.get(member.file_id))
    assert.equal((await page.request.delete(path + '?project_id=' + project.id)).status(), 409)
  }
  assert.deepEqual(await unchanged(), baseline)
  assert.deepEqual(await readTask(), queued)
  assert.deepEqual(await send(tasks), taskList)
  const replay = await send(target, input)
  assert.ok(replay.reused)
  assert.equal(replay.task_id, queued.task_id)
  assert.deepEqual(await send(tasks), taskList)
} finally {
  await cleanup()
}
