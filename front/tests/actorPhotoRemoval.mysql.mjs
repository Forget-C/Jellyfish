import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

process.env.S05A_NO_GENERATION = '1'
const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a1_t24-', port: 28124, apiPort: 29124, env: { CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1' },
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
  const originals = new Map()
  async function add(color, label, actor = local) {
    await reopen(actor)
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
  const inspect = async (member, label, actor = local) => {
    await reopen(actor)
    await button('预览' + label + '图片 ' + member.id).click()
    await button('查看多角度图片').click()
    await button('移除档案照 ' + member.id).click({ timeout: 4000 })
    return page.getByRole('dialog', { name: '移除档案照', exact: true })
  }
  const confirm = async (dialog, status = 200) => {
    const result = page.waitForResponse(r => r.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '确认移除' }).click()
    const response = await result
    assert.equal(response.status(), status, await response.text())
  }
  const controls = api + '/test/runtime-controls'
  const pathB = images(local) + '/' + b.id
  const prior = await send(pathB + '/removal')
  assert.equal((await page.request.delete(pathB)).status(), 409)
  assert.equal((await page.request.get(images(library) + '/' + b.id + '/removal')).status(), 404)
  await send(controls, { subject: ['default', 'member'], denied_projects: [project.id] })
  assert.equal((await page.request.get(pathB + '/removal')).status(), 403)
  assert.equal((await page.request.delete(pathB + '?review=' + prior.review)).status(), 403)
  await send(controls, { subject: ['default', 'admin'] })
  const ordinary = await inspect(b, '侧面')
  await ordinary.getByRole('button', { name: /取.*消/ }).click()
  assert.equal((await rows(local)).length, 4)
  await confirm(await inspect(b, '侧面'))
  await reopen(local)
  assert.deepEqual((await rows(local)).map(row => row.id).sort(), [front.id, alternative.id, a.id].sort())
  const stale = await inspect(front, '正面')
  await stale.getByText(/主图将改为/).waitFor()
  const other = await device({ viewport: { width: 1280, height: 800 } })
  const update = await other.request.patch(images(local) + '/' + a.id, { data: {
    is_primary: true, expected_choice: { file_id: a.file_id, view_angle: a.view_angle, primary: front.id },
  } })
  assert.equal(update.status(), 200, await update.text())
  await confirm(stale, 409)
  assert.equal((await rows(local)).length, 3)
  const angle = await inspect(front, '正面')
  await angle.getByText('视角默认图将改为 #' + alternative.id).waitFor()
  await confirm(angle)
  await reopen(local)
  assert.equal((await rows(local)).find(m => m.id === alternative.id).is_view_default, true)
  const main = await inspect(a, '侧面')
  await main.getByText('主图将改为 #' + alternative.id).waitFor()
  await main.getByText('移除后此视角无默认图').waitFor()
  await confirm(main)
  await reopen(local)
  const remaining = await rows(local)
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].id, alternative.id)
  assert.ok(remaining[0].is_primary && remaining[0].is_view_default)
  const last = await add('purple', '正面', library)
  const final = await inspect(last, '正面', library)
  await final.getByText(/最后一张可用档案照/).waitFor()
  await confirm(final)
  await reopen(library)
  assert.deepEqual(await rows(library), [])
  for (const member of [front, a, b, last]) {
    const path = studio + '/files/' + member.file_id
    const detail = await send(path)
    assert.equal(detail.usage_count, 0)
    assert.deepEqual(Object.keys(detail.projects), member === last ? [] : [project.id])
    assert.deepEqual(await (await page.request.get(path + '/download')).body(), originals.get(member.file_id))
    console.log('原件', member.id, detail.projects, detail.usage_status)
  }
  const role = await send(studio + '/entities/character', {
    id: crypto.randomUUID(), project_id: project.id, name: '林渡',
    references: [{ role: 'identity', source_kind: 'actor', source_id: local.id,
      source_image_id: alternative.id, file_id: alternative.file_id, view_angle: 'FRONT' }],
  })
  assert.equal(role.references[0].source_image_id, alternative.id)
  const entity = studio + '/entities/character/' + role.id
  // 同一文件的另一个位置可单独解除，已明确参考的成员不随之移除。
  const sharedFile = studio + '/files/' + alternative.file_id
  const duplicate = await send(images(local), { file_id: alternative.file_id, view_angle: 'LEFT' })
  assert.equal((await send(sharedFile)).usage_count, 3)
  await confirm(await inspect(duplicate, '侧面'))
  await reopen(local)
  assert.deepEqual(await rows(local), remaining)
  assert.deepEqual((await send(entity)).references, role.references)
  assert.equal((await send(sharedFile)).usage_count, 2)
  const looks = entity + '/looks'
  const upload = await page.request.post(looks + '/uploads', { multipart: {
    file: { name: 'look.png', mimeType: 'image/png', buffer: originals.get(a.file_id) },
  } })
  assert.ok(upload.ok(), await upload.text())
  await send(looks + '/confirm-uploads', { name: '工装', request_id: crypto.randomUUID(),
    images: [{ upload_id: (await upload.json()).data, view_angle: 'FRONT' }] })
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
  for (const file_id of [null, front.file_id]) {
    const denied = await other.request.patch(images(local) + '/' + alternative.id, { data: { file_id } })
    assert.equal(denied.status(), 409, await denied.text())
  }
  assert.deepEqual(await rows(local), remaining)
  const taskList = await send(tasks)
  const usage = await send(studio + '/files/' + alternative.file_id)
  assert.equal(usage.usage_count, 3)
  assert.deepEqual(usage.task_locations, [{ task_id: accepted.task_id, role: 'input', state: 'queued' }])
  const blocked = await inspect(alternative, '正面')
  await blocked.getByText(/长期参考.*林渡/).waitFor()
  await blocked.getByText(/在途任务/).waitFor()
  assert.ok(await blocked.getByRole('button', { name: '确认移除' }).isDisabled())
  const protectedPath = images(local) + '/' + alternative.id
  const scope = await send(protectedPath + '/removal')
  assert.equal((await page.request.delete(protectedPath + '?review=' + scope.review)).status(), 409)
  console.log('受保护', scope.blockers, queued.task_id)
  assert.deepEqual(await (await page.request.get(studio + '/files/' + alternative.file_id + '/download')).body(), originals.get(alternative.file_id))
  await reopen(local)
  assert.deepEqual(await rows(local), remaining)
  assert.deepEqual(await readTask(), queued)
  assert.deepEqual(await send(tasks), taskList)
  assert.deepEqual((await send(entity)).references, role.references)
  assert.deepEqual(await send(studio + '/files/' + alternative.file_id), usage)
} finally {
  await cleanup()
}
