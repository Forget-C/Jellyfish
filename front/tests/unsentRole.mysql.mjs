// b9ef6511d 与当前版本共用一次性 MySQL、原件目录和独立的同步图片服务。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const received = []
let png
const inputs = []
const provider = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = JSON.parse(Buffer.concat(chunks))
  inputs.push(body.images.map(image => Buffer.from(image.image_url.split(',')[1], 'base64')))
  received.push([request.method, request.url, body.prompt])
  response.end(JSON.stringify({ data: [{ b64_json: png }] }))
}).listen(0, '127.0.0.1')
await once(provider, 'listening')
provider.unref()

async function start(resume) {
  const runtime = await (resume ? storyRuntime : old.storyRuntime)({
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: resume ? 'resume' : '',
      PORTRAIT_LOCAL_PORT: String(provider.address().port) },
    prefix: 's05a5_t14-', port: 28414, apiPort: 29414,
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
const samples = []
const files = new Map()
async function snapshot(read) {
  return {
    actor: (await read(role)).default_actor_id,
    gallery: await read(role + '/images'),
    portraits: await read(studio + '/entities/actor/' + actor + '/images'),
    replacement: await read(studio + '/entities/actor/' + replacement + '/images'),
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
const replacement = crypto.randomUUID()
let before, reference, look, lookTask, delivered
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
  png = await image('blue')
  const buffer = Buffer.from(await image('red'), 'base64')
  const upload = await page.request.post(studio + '/files/upload', { multipart: {
    project_id, file: { name: 'ref.png', mimeType: 'image/png', buffer },
  } })
  assert.ok(upload.ok(), await upload.text())
  reference = (await upload.json()).data.id
  files.set(reference, buffer)
  for (const [execution_prompt, status] of [['蓝衣', 'succeeded'], ['白衣', 'failed'], ['绿衣', 'cancelled']]) {
    const slot = await send(role + '/images', {})
    const url = studio + '/generation-tasks/characters/' + id + '/slots/' + slot.id + '/tasks'
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const data = { model_id: 'story-image-model', execution_prompt,
      media: { references: [{ file_id: reference, ordinal: 0, media_kind: 'image' }] },
      operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
    const response = await page.request.post(url, { data, headers })
    assert.equal(response.status(), 201, await response.text())
    const task = (await response.json()).data.task_id
    samples.push({ task, url, headers, data, status, slot: String(slot.id) })
    if (status === 'succeeded') {
      const result = await waitFor(send, task, status)
      files.set(result.outputs[0].file_id, Buffer.from(png, 'base64'))
      await initial.control({ pause_worker: true })
    } else {
      assert.equal((await send(tasks + task + '/status')).status, 'queued')
      if (status === 'cancelled') await send(tasks + task + '/cancel', {})
    }
  }
  // 同一队列中的有效造型按提交时的演员续办，换角不改变任务归属。
  png = await image('orange')
  look = await send(role + '/looks/prepare', { name: '风衣', request_id: crypto.randomUUID() })
  const receipt = await send(role + '/looks/' + look.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: 'story-image-model', view_angle: 'LEFT',
    actual_actor_id: actor, references: [{ file_id: reference, role: 'design' }], additional_instruction: '银色纽扣',
  })
  lookTask = receipt.task_id
  await send(studio + '/entities/actor', { id: replacement, project_id, name: '齐海' })
  await assignActor(send, role, replacement)
  before = await snapshot(send)
  assert.equal(before.actor, replacement)
  assert.equal((await send(tasks + lookTask + '/status')).status, 'queued')
  assert.equal((await send(tasks + samples[1].task + '/status')).status, 'queued')
  assert.equal((await send(tasks + samples[2].task + '/status')).status, 'cancelled')
  process.stdout.write(JSON.stringify({ received, tasks: samples.map(s => s.task) }) + '\n')
  assert.deepEqual(received, [['POST', '/v1/images/edits', '蓝衣']])
} finally {
  await initial.cleanup()
}
migratePortraitFixture()
for (const restart of [false, true]) {
  const current = await start(true)
  try {
    const { page: tab, send: read } = current
    await current.control({ pause_worker: false })
    await waitFor(read, samples[1].task, 'failed')
    const result = await waitFor(read, lookTask, 'succeeded')
    assert.equal(result.outputs.length, 1)
    const [output] = result.outputs
    assert.equal(output.delivery_status, 'published')
    const looks = await read(role + '/looks?include_pending=true')
    assert.equal(looks.length, 1)
    const [row] = looks
    assert.equal(row.id, look.id)
    assert.equal(row.images.length, 1)
    assert.equal(row.images[0].file_id, output.file_id)
    assert.equal(row.images[0].actual_actor.id, actor)
    const job = row.tasks.find(item => item.task_id === lookTask)
    assert.equal(job.generation.file_id, output.file_id)
    const lookPrompt = job.generation.execution_prompt
    assert.match(lookPrompt, /银色纽扣/)
    delivered ??= looks
    assert.deepEqual(looks, delivered)
    files.set(output.file_id, Buffer.from(png, 'base64'))
    process.stdout.write(JSON.stringify({ actor, replacement, lookTask, look: look.id, output }) + '\n')
    await tab.goto(origin + '/projects/' + project_id + '?tab=roles')
    await tab.getByRole('button', { name: '许蓝', exact: true }).click({ timeout: 45000 })
    await tab.getByRole('button', { name: '默认演员 · 齐海' }).waitFor()
    await tab.goto(origin)
    await tab.getByRole('button', { name: '任务中心', exact: true }).click()
    await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const history = tab.getByRole('dialog', { name: '任务历史' })
    for (const { task, url, headers, data, status, slot } of samples) {
      const replay = await tab.request.post(url, { headers, data })
      assert.equal(replay.status(), 201, await replay.text())
      const receipt = (await replay.json()).data
      assert.equal(receipt.task_id, task)
      assert.ok(receipt.reused)
      const result = await read(tasks + task + '/result')
      assert.equal(result.status, status)
      if (status === 'failed') assert.equal(result.error_code, 'character_profile_retired')
      if (status !== 'succeeded') assert.deepEqual(result.outputs, [])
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
      if (status === 'failed') assert.match(text, /角色档案照已停写，未提交生成/)
      if (status === 'cancelled') assert.match(text, /已取消/)
      await tab.keyboard.press('Escape')
      await detail.waitFor({ state: 'hidden' })
    }
    const records = (await read(tasks + '?project_id=' + project_id)).items
    assert.deepEqual(records.map(row => row.task_id).sort(), [...samples.map(s => s.task), lookTask].sort())
    assert.deepEqual(await snapshot(read), before)
    for (const [file, bytes] of files) {
      const response = await tab.request.get(studio + '/files/' + file + '/download')
      assert.ok(response.ok())
      assert.deepEqual(await response.body(), bytes)
    }
    assert.deepEqual(inputs[1], [files.get(reference)])
    assert.deepEqual(received, [['POST', '/v1/images/edits', '蓝衣'], ['POST', '/v1/images/edits', lookPrompt]])
    process.stdout.write(JSON.stringify({ restart, received, files: [...files.keys()] }) + '\n')
  } finally {
    await current.cleanup()
  }
}
provider.close()
