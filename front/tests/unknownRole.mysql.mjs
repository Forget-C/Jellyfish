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
    prefix: 's05a5_t16-', port: 28416, apiPort: 29416,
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
let before, reference, digest
const samples = []
let referenceBytes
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
  referenceBytes = buffer
  await page.goto(api + '/test/runtime-controls')
  for (const [reply, color, status] of [
    ['timeout', '白', 'running'], ['missing', '紫', 'running'], ['reject', '绿', 'failed'],
    ['normal', '黄', 'succeeded'], ['business', '蓝', 'succeeded'],
  ]) {
    const slot = String((await send(role + '/images', {})).id)
    const url = studio + '/generation-tasks/characters/' + id + '/slots/' + slot + '/tasks'
    const data = { model_id: 'story-image-model', execution_prompt: '许蓝' + color + '衣',
      media: { references: [{ file_id: reference, ordinal: 0, media_kind: 'image' }] },
      operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    if (status !== 'succeeded') await initial.control({ media_submit_reply: reply })
    else await initial.control({ media_hold: reply === 'business' })
    let dropped
    if (reply === 'business') {
      // 丢弃服务端已提交的响应，调用端只能用原标识查回。
      await page.route(url, async route => {
        dropped = await route.fetch()
        await route.abort('connectionreset')
      })
      const received = await page.evaluate(({ url, headers, data }) => fetch(url, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      }).then(() => true, () => false), { url, headers, data })
      assert.equal(received, false)
      assert.equal(dropped.status(), 201, await dropped.text())
    }
    const response = await page.request.post(url, { data, headers })
    assert.equal(response.status(), 201, await response.text())
    const { task_id: task, reused } = (await response.json()).data
    samples.push({ task, slot, url, headers, data, status })
    log({ task, slot, reply })
    if (dropped) {
      assert.ok(reused)
      assert.equal(task, (await dropped.json()).data.task_id)
      await until(async () => (await initial.control()).media_calls.at(-1)?.poll)
    } else if (status === 'running') {
      await until(async () => {
        const result = await send(tasks + task + '/result')
        assert.ok(['queued', 'running'].includes(result.status), JSON.stringify(result))
        return result.stage === 'submission_unknown'
      })
    } else await waitFor(send, task, status)
  }
  before = await snapshot(send)
  const { media_calls: calls, calls: textCalls } = await initial.control()
  assert.deepEqual(textCalls, [])
  const creates = calls.filter(c => c.submit)
  assert.deepEqual(creates.map(c => c.body.contents[0].text), samples.map(s => s.data.execution_prompt))
  assert.deepEqual(creates.slice(0, 3).map(c => c.reply), ['timeout', 'missing', 'reject'])
  assert.equal(calls.at(-1).poll, creates[4].submit)
  samples[4].remote = creates[4].submit
  assert.equal(calls.filter(c => c.download).length, 1)
  samples[3].digest = calls.find(c => c.download).digest
  log({ id, reference, calls: calls.map(({ body: _, ...rest }) => rest) })
} finally {
  await initial.cleanup()
}
migratePortraitFixture()
for (const restart of [false, true]) {
  const current = await start(true)
  try {
    const { page: tab, send: read, control } = current
    await until(async () => (await control()).restarts === 1)
    const { url, headers, data } = samples[0]
    await control({ subject: ['default', 'artist'] })
    assert.ok([403, 404, 409].includes((await tab.request.post(url, { headers, data })).status()))
    await control({ subject: ['default', 'admin'], pause_worker: false, media_hold: false })
    assert.ok([400, 409, 422].includes((await tab.request.post(url, { data })).status()))
    assert.equal((await tab.request.post(url, { headers, data: { ...data, media: { references: [] } } })).status(), 409)
    await waitFor(read, samples[4].task, 'succeeded')
    const { media_calls: calls } = await control()
    log({ restart, calls })
    if (!restart) {
      assert.ok(calls.some(c => c.poll))
      assert.ok(calls.every(c => c.poll === samples[4].remote || c.download === '/' + samples[4].remote + '.png'))
      assert.equal(calls.filter(c => c.download).length, 1)
      digest = calls.find(c => c.download).digest
    }
    await tab.goto(origin + '/projects/' + project_id + '?tab=roles')
    await tab.getByRole('button', { name: '许蓝', exact: true }).click({ timeout: 45000 })
    await tab.getByRole('button', { name: '默认演员 · 吴凡' }).waitFor()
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
      if (status === 'failed') assert.equal(result.error_code, 'submission_failed')
      if (status !== 'succeeded') assert.deepEqual(result.outputs, [])
      else {
        assert.equal(result.outputs.length, 1)
        const [output] = result.outputs
        const downloaded = await tab.request.get(studio + '/files/' + output.file_id + '/download')
        assert.ok(downloaded.ok())
        assert.equal(createHash('sha256').update(await downloaded.body()).digest('hex'),
          task === samples[4].task ? digest : samples[3].digest)
        if (task === samples[4].task) assert.equal(output.delivery_reason, 'character_profile_retired')
      }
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
      if (status === 'running') {
        assert.equal(result.stage, 'submission_unknown')
        assert.match(text, /外发受理未知.*可能重复消耗/)
      }
      await tab.keyboard.press('Escape')
      await detail.waitFor({ state: 'hidden' })
    }
    const records = (await read(tasks + '?project_id=' + project_id)).items
    assert.deepEqual(records.map(row => row.task_id).sort(), samples.map(s => s.task).sort())
    assert.deepEqual(await snapshot(read), before)
    const response = await tab.request.get(studio + '/files/' + reference + '/download')
    assert.ok(response.ok())
    assert.deepEqual(await response.body(), referenceBytes)
    const final = await control()
    assert.deepEqual(final.calls, [])
    assert.deepEqual(final.media_calls, restart ? [] : calls)
  } finally {
    await current.cleanup()
  }
}
