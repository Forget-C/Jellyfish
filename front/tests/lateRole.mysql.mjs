// b9ef6511d 与当前版本共用一次性 MySQL、原件目录和受控 Kling 服务。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
async function start(resume) {
  const runtime = await (resume ? storyRuntime : old.storyRuntime)({
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: resume ? 'resume' : 'kling',
      PORTRAIT_TAKEOVER: '1' },
    prefix: 's05a5_t15-', port: 28415, apiPort: 29415,
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, control: data => send(controls, data) }
}

const initial = await start(false)
const { studio, api, origin, send, page } = initial
const project_id = crypto.randomUUID()
const id = crypto.randomUUID()
const actor = crypto.randomUUID()
const role = studio + '/entities/character/' + id
const tasks = api + '/api/v1/film/tasks/'
const replacement = crypto.randomUUID()
const log = value => process.stdout.write(JSON.stringify(value) + '\n')
async function until(check) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return
    await delay(150)
  }
  assert.fail(String(check))
}
async function snapshot(read) {
  return {
    actor: (await read(role)).default_actor_id,
    references: (await read(role)).references,
    replacement: await read(studio + '/entities/actor/' + replacement + '/images'),
    gallery: await read(role + '/images'),
    portraits: await read(studio + '/entities/actor/' + actor + '/images'),
    looks: await read(role + '/looks'),
  }
}
async function waitFor(read, task, expected) {
  for (let i = 0; i < 100; i++) {
    const result = await read(tasks + task + '/result')
    if (result.status === expected) return result
    assert.ok(['running', 'queued'].includes(result.status), JSON.stringify(result))
    await delay(200)
  }
  assert.fail(task + ' 未到达 ' + expected)
}
let before, reference, task, url, data, slot, remote, archive, digest
const headers = { 'Idempotency-Key': crypto.randomUUID() }
try {
  await send(studio + '/projects', { id: project_id, name: '切换前', style: '真人都市' })
  await send(studio + '/entities/character', { id, project_id, name: '许蓝' })
  await send(studio + '/entities/actor', { id: actor, project_id, name: '吴凡' })
  await assignActor(send, role, actor)
  const image = color => page.evaluate(color => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    context.fillStyle = color
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL().split(',')[1]
  }, color)
  const buffer = Buffer.from(await image('red'), 'base64')
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'ref.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  reference = (await upload.json()).data.id
  const portrait = await send(studio + '/entities/actor/' + actor + '/images', { file_id: reference, view_angle: 'FRONT' })
  await send(role, { references: [{ role: 'identity', source_kind: 'actor', source_id: actor,
    source_image_id: portrait.id, file_id: reference, view_angle: 'FRONT' }] }, 'PATCH')
  await send(studio + '/entities/actor', { id: replacement, project_id, name: '齐海' })
  await send(role + '/looks/prepare', { name: '风衣', request_id: crypto.randomUUID() })
  slot = String((await send(role + '/images', {})).id)
  url = studio + '/generation-tasks/characters/' + id + '/slots/' + slot + '/tasks'
  data = { model_id: 'story-image-model', execution_prompt: '许蓝白衣',
    media: { references: [{ file_id: reference, ordinal: 0, media_kind: 'image' }] },
    operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
  const response = await page.request.post(url, { data, headers })
  assert.equal(response.status(), 201, await response.text())
  task = (await response.json()).data.task_id
  await until(async () => (await initial.control()).media_calls.some(c => c.poll))
  await assignActor(send, role, replacement)
  before = await snapshot(send)
  assert.equal(before.actor, replacement)
  assert.equal(before.references[0].file_id, reference)
  const { media_calls: calls } = await initial.control()
  remote = calls[0].submit
  assert.ok(remote && calls.slice(1).every(c => c.poll === remote))
  assert.equal(calls[0].body.contents[0].text, data.execution_prompt)
  assert.equal((await send(tasks + task + '/result')).status, 'running')
  log({ task, remote, reference, slot, polls: calls.length - 1 })
} finally {
  await initial.cleanup()
}
migratePortraitFixture()
for (const restart of [false, true]) {
  const current = await start(true)
  try {
    const { page: tab, send: read } = current
    const update = current.control
    await until(async () => (await update()).restarts === 1)
    if (!restart) {
      // 恢复 Worker 前先确认旧请求仍由原主体按当前项目范围查回。
      const owner = ['default', 'admin']
      await update({ subject: ['default', 'artist'] })
      assert.ok([403, 404, 409].includes((await tab.request.post(url, { headers, data })).status()))
      await update({ subject: owner, denied_projects: [project_id] })
      assert.equal((await tab.request.get(tasks + task + '/result')).status(), 404)
      await update({ subject: owner })
      assert.deepEqual(await snapshot(read), before)
      assert.deepEqual((await update()).media_calls, [])
      await update({ hold_first_poll: true, pause_worker: false, media_hold: false })
      await until(async () => (await update()).media_calls.some(c => c.held))
      await update({ restart_worker: 'takeover' })
      await waitFor(read, task, 'succeeded')
      await update({ hold_first_poll: false })
      await until(async () => (await update()).late_worker_done)
    } else await update({ pause_worker: false, media_hold: false })
    await tab.goto(origin + '/projects/' + project_id + '?tab=roles')
    await tab.getByRole('button', { name: '许蓝', exact: true }).click({ timeout: 45000 })
    await tab.getByRole('button', { name: '默认演员 · 齐海' }).waitFor()
    await tab.goto(origin)
    await tab.getByRole('button', { name: '任务中心', exact: true }).click()
    await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const history = tab.getByRole('dialog', { name: '任务历史' })
    const replay = await tab.request.post(url, { headers, data })
    assert.equal(replay.status(), 201, await replay.text())
    const receipt = (await replay.json()).data
    assert.equal(receipt.task_id, task)
    assert.ok(receipt.reused)
    const result = await read(tasks + task + '/result')
    assert.equal(result.status, 'succeeded')
    assert.equal(result.outputs.length, 1)
    const [output] = result.outputs
    log(output)
    assert.equal(output.delivery_status, 'skipped')
    assert.equal(output.delivery_reason, 'character_profile_retired')
    archive ??= output.file_id
    assert.equal(output.file_id, archive)
    const basis = result.metadata.legacy_portrait
    assert.equal(basis.entity_id, id)
    assert.equal(basis.slot_id, slot)
    assert.equal(basis.execution_prompt, data.execution_prompt)
    assert.equal(basis.model_id, data.model_id)
    assert.equal(basis.parameters.target_ratio, '1:1')
    assert.deepEqual(basis.references, [{ file_id: reference, ordinal: 0 }])
    await history.locator('[data-row-key="' + task + '"]').getByRole('button', { name: '查看结果' }).click()
    const detail = tab.getByRole('dialog', { name: '任务结果' })
    await detail.getByText(data.execution_prompt).waitFor()
    const text = await detail.innerText()
    assert.ok(text.includes(reference) && text.includes(id))
    assert.deepEqual(await snapshot(read), before)
    const file = studio + '/files/' + archive
    assert.deepEqual((await read(file)).projects, { [project_id]: '切换前' })
    const response = await tab.request.get(file + '/download')
    assert.ok(response.ok())
    const { media_calls: calls } = await update()
    log({ restart, calls })
    if (!restart) {
      const downloads = calls.filter(c => c.download)
      assert.equal(downloads.length, 1)
      assert.equal(downloads[0].download, '/' + remote + '.png')
      digest = downloads[0].digest
      assert.ok(calls.some(c => c.held && c.returned))
      assert.ok(calls.filter(c => c.poll).length >= 2)
      assert.ok(calls.every(c => c.poll === remote || c.download))
    } else assert.deepEqual(calls, [])
    assert.equal(createHash('sha256').update(await response.body()).digest('hex'), digest)
    assert.match(text, /已归档.*未写入角色相册/)
  } finally {
    await current.cleanup()
  }
}
