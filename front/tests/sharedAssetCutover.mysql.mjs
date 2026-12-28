import { createHash } from 'node:crypto'
// 旧版受理后停服，由当前版本领取，不依赖槽位编号跨类型唯一。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

const database = process.env.CANVAS_BROWSER_DATABASE_URL
assert.match(database ?? '', /^mysql\+aiomysql:\/\/[^/?#]+@127\.0\.0\.1:\d+\/jellyfish_check_s05a5_\w+$/)
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const tree = process.env.PORTRAIT_OLD_TREE
const old = await import(tree + '/front/tests/story-runtime.mjs')
function migrate(cwd, ...args) {
  return execFileSync(process.env.CANVAS_TEST_PYTHON, ['-m', 'alembic', ...args], {
    cwd, env: { ...process.env, DATABASE_URL: database }, encoding: 'utf8',
  }).trim()
}
async function start(resume) {
  const runtime = await (resume ? storyRuntime : old.storyRuntime)({
    prefix: 's05a5-t46-', port: 28446, apiPort: 29446,
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', LOOK_ANGLE_FIXTURE: '1', RECORD_IMAGE_DIGEST: '1', CANVAS_RESUME_HISTORY: resume ? '1' : '0' },
  })
  const page = await runtime.device()
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, controls }
}
const project_id = crypto.randomUUID()
const samples = []
const roleId = crypto.randomUUID()
assert.equal(migrate(tree + '/backend', 'current'), '')
migrate(tree + '/backend', 'upgrade', 'head')
assert.match(migrate(tree + '/backend', 'current'), /^3ea8191c814b /)
const first = await start(false)
const tasks = first.api + '/api/v1/film/tasks'
try {
  const { send, studio, page, controls } = first
  await send(controls, { pause_worker: true })
  await send(studio + '/projects', { id: project_id, name: '旧渡口', style: '真人都市' })
  await send(studio + '/entities/character', { id: roleId, name: '林渡', project_id })
  for (const [kind, name] of [['scene', '河岸'], ['prop', '银扣'], ['costume', '蓝衣'], ['prop', '待取消']]) {
    const base = studio + '/entities/' + kind
    const id = crypto.randomUUID()
    await send(base, { id, name, project_id })
    const gallery = base + '/' + id + '/images'
    const [slot] = (await send(gallery)).items
    const prompt = name + '蓝色背景'
    const response = await page.request.post(studio + '/generation-tasks/assets/' + kind + '/' + id + '/slots/' + slot.id + '/tasks', {
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      data: { model_id: 'story-image-model', execution_prompt: prompt,
        operation_input: { kind: 'image_generation', size: '1024x1024' } },
    })
    assert.equal(response.status(), 201, await response.text())
    const { task_id } = (await response.json()).data
    assert.equal((await send(tasks + '/' + task_id + '/status')).status, 'queued')
    const cancelled = name === '待取消'
    if (cancelled) assert.equal((await send(tasks + '/' + task_id + '/cancel', {})).status, 'cancelled')
    samples.push({ kind, id, gallery, slot, prompt, task_id, cancelled })
  }
  assert.deepEqual((await send(controls)).media_calls, [])
} finally { await first.cleanup() }

const backend = new URL('../../backend/', import.meta.url)
migrate(backend, 'upgrade', 'head')
assert.match(migrate(backend, 'current'), /^c09b62000001 /)
const next = await start(true)
try {
  const { send, controls, page, studio } = next
  for (const { kind, id, gallery, slot, prompt, task_id, cancelled } of samples) {
    const result = tasks + '/' + task_id + '/result'
    let state = await send(result)
    for (let i = 0; i < 150 && ['queued', 'running'].includes(state.status); i++) {
      await page.waitForTimeout(200)
      state = await send(result)
    }
    if (cancelled) {
      assert.equal(state.status, 'cancelled')
      assert.deepEqual(state.outputs, [])
      assert.ok(!(await send(gallery)).items.find(row => row.id === slot.id)?.file_id)
      continue
    }
    assert.equal(state.status, 'succeeded', JSON.stringify(state))
    assert.equal(state.outputs.length, 1)
    const [output] = state.outputs
    assert.equal(output.delivery_status, 'published')
    const photo = (await send(gallery)).items.find(row => row.id === slot.id)
    assert.equal(photo[kind + '_id'], id)
    assert.equal(photo.file_id, output.file_id)
    const file = studio + '/files/' + photo.file_id
    const download = await page.request.get(file + '/download')
    assert.equal(download.status(), 200)
    const calls = (await send(controls)).media_calls
    const index = calls.findIndex(call => call.body.prompt === prompt)
    assert.ok(index >= 0)
    assert.equal(createHash('sha256').update(await download.body()).digest('hex'), calls[index].digest)
    assert.equal((await page.request.delete(file)).status(), 409)
    process.stdout.write([kind, task_id, slot.id, photo.file_id].join(' ') + '\n')
    const images = studio + '/entities/character/' + roleId + '/images'
    const data = { file_id: photo.file_id, view_angle: 'FRONT' }
    assert.equal((await page.request.post(images, { data })).status(), 409)
    assert.deepEqual((await send(images)).items, [])
  }
  const { media_calls, calls } = await send(controls)
  assert.equal(media_calls.length, 3)
  assert.deepEqual(calls, [])
} finally { await next.cleanup() }
