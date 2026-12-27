// 已成图中断。只在第 46 票前的隔离服务提交旧槽位，切换后重读同库。
import { migratePortraitFixture } from './portraitCutover.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT && process.env.PORTRAIT_OLD_TREE)
const race = process.env.RACE_RELEASE && await import('./taskRelease.mjs')
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
async function start(phase) {
  const runtime = await (phase === 'resume' ? storyRuntime : old.storyRuntime)({
    prefix: 's05a5_t19-', port: race ? 28738 : 28719, apiPort: race ? 29738 : 29719,
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase, PORTRAIT_TAKEOVER: '1',
      PORTRAIT_REMOTE_OFFSET: phase === 'resume' ? '12' : '0' },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, control: body => send(controls, body) }
}
async function until(read) {
  for (let i = 0; i < 180; i++) {
    if (await read()) return
    await delay(150)
  }
  assert.fail(String(read))
}
const log = data => process.stdout.write(JSON.stringify(data) + '\n')
const oldRuntime = await start('kling')
const { studio, api, origin } = oldRuntime
const project_id = crypto.randomUUID()
const read = (runtime, id) => runtime.send(api + '/api/v1/film/tasks/' + id + '/result')
const records = []
try {
  const { send, control, page } = oldRuntime
  await send(studio + '/projects', { id: project_id, name: '潮汐', style: '真人都市' })
  await control({ media_hold: false })
  for (const kind of ['character', 'actor']) {
    for (const fault of [{ media_download_reply: 'lost' }, { media_upload_loss: true }]) {
      const id = crypto.randomUUID()
      const name = kind + records.length
      const base = studio + '/entities/' + kind
      await send(base, { id, project_id, name })
      const images = base + '/' + id + '/images'
      const slot = (await send(images)).items[0] ?? await send(images, {})
      const url = studio + '/generation-tasks/' + kind + 's/' + id + '/slots/' + slot.id + '/tasks'
      const data = { model_id: 'story-image-model', execution_prompt: name,
        operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
      const headers = { 'Idempotency-Key': crypto.randomUUID() }
      await control(fault)
      const response = await page.request.post(url, { data, headers })
      assert.equal(response.status(), 201, await response.text())
      const task = (await response.json()).data.task_id
      await until(async () => (await read(oldRuntime, task)).status === 'failed')
      const calls = (await control()).media_calls
      log({ task, fault, calls: calls.slice(-3) })
      assert.ok(calls.at(-1).download)
      records.push({ slot, task, kind, images, fault, url, headers, data, initial: await send(images), digest: calls.at(-1).digest })
    }
  }
  if (race) await race.seed(oldRuntime, project_id)
  const { media_calls, calls } = await control()
  assert.deepEqual(calls, [])
  assert.equal(media_calls.filter(c => c.submit).length, 4)
  assert.equal(media_calls.filter(c => c.download).length, 4)
  assert.equal(media_calls.filter(c => c.poll).length, 4)
  assert.equal(media_calls.length, 12)
} finally { await oldRuntime.cleanup() }
migratePortraitFixture()
const current = await start('resume')
try {
  const { page, control, send } = current
  await control({ pause_worker: false, media_hold: false })
  const button = name => page.getByRole('button', { name, exact: true })
  const history = async task => {
    await page.goto(origin)
    await button('任务中心').click({ timeout: 45000 })
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    await page.locator('[data-row-key="' + task + '"]').getByRole('button', { name: '查看结果' }).click()
    await page.getByRole('dialog', { name: '任务结果' }).getByText('最终提示词').waitFor()
  }
  for (const record of records) {
    const { task } = record
    const archive = studio + '/generation-tasks/appearance-tasks/' + task + '/archive'
    const owner = ['default', 'admin']
    for (const subject of [['default', 'reader'], ['other', 'admin']]) {
      await control({ subject })
      const rejected = await page.request.post(archive)
      assert.equal(rejected.status(), 404)
      assert.ok(!(await rejected.text()).includes(record.data.execution_prompt))
    }
    await control({ subject: owner, denied_actions: ['execute'] })
    assert.equal((await page.request.post(archive)).status(), 403)
    await control({ subject: owner, denied_actions: record.fault.media_upload_loss ? ['update'] : [] })
    const before = await read(current, task)
    assert.deepEqual(before.outputs, [])
    const testPause = record === records[0]
    if (testPause) await control({ hold_first_poll: true })
    if (race && testPause) await race.before(current, record)
    await history(task)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/' + task + '/archive'), { timeout: 8000 }),
      button('取回原图并重新归档').click({ timeout: 5000 }),
    ])
    assert.equal(response.status(), 201, await response.text())
    const child = (await response.json()).data.task_id
    if (testPause) {
      await until(async () => (await control()).media_calls.at(-1)?.held)
      log({ child, polling: Date.now() })
      if (race) await race.during(current, record, child)
      await control({ subject: owner, unavailable_actions: ['execute'], hold_first_poll: false })
      await until(async () => (await control()).unavailable_checks >= 2)
      const paused = await read(current, child)
      log({ child, paused: Date.now(), stage: paused.stage, calls: (await control()).media_calls })
      assert.equal(paused.stage, 'checking_access')
      assert.deepEqual(paused.outputs, [])
      assert.deepEqual((await control()).media_calls.map(c => c.poll), ['remote-0'])
      await control({ subject: owner })
    }
    await until(async () => (await read(current, child)).status === 'succeeded')
    assert.equal((await send(archive, {})).task_id, child)
    const replay = await page.request.post(record.url, { data: record.data, headers: record.headers })
    assert.equal((await replay.json()).data.task_id, task)
    const result = await read(current, child)
    const output = result.outputs[0]
    const file = await page.request.get(studio + '/files/' + output.file_id + '/download')
    assert.equal(createHash('sha256').update(await file.body()).digest('hex'), record.digest)
    assert.deepEqual((await read(current, task)).outputs, [])
    assert.equal(result.metadata.legacy_portrait.execution_prompt, record.data.execution_prompt)
    const delivery = studio + '/generation-tasks/appearance-tasks/' + child + '/delivery'
    if (record.kind === 'character') {
      assert.equal((await page.request.post(delivery)).status(), 404)
    } else if (record.fault.media_upload_loss) {
      assert.equal(output.delivery_status, 'conflicted')
      assert.ok(!(await send(record.images)).items.some(i => i.file_id))
      assert.equal((await page.request.post(delivery)).status(), 403)
      await control({ subject: owner })
      await history(child)
      await button('恢复原交付').click()
      const confirmation = page.getByRole('dialog').filter({ has: button('确认补交') })
      const text = await confirmation.innerText()
      assert.ok(text.includes('原槽位 #' + record.slot.id), text)
      assert.match(text, /保留原槽位视角/)
      assert.match(text, /不会新增照片或覆盖已有图片/)
      assert.doesNotMatch(text, /未知|未指定|角度未定/)
      const pending = race && race.delivery(current, records[0])
      if (race) log({ deliveryStart: Date.now() })
      const [confirmed] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/' + child + '/delivery')),
        button('确认补交').click(),
      ])
      if (race) log({ deliveryEnd: Date.now() })
      await pending
      const delivered = (await confirmed.json()).data
      assert.equal(delivered.delivery_status, 'published')
      assert.equal(delivered.file_id, output.file_id)
      assert.deepEqual(await send(delivery, {}), delivered)
    }
    const photos = await send(record.images)
    if (record.kind === 'character') {
      assert.equal(output.delivery_reason, 'character_profile_retired')
      assert.deepEqual(photos.items.map(i => i.file_id), record.initial.items.map(i => i.file_id))
    } else {
      assert.equal((await read(current, child)).outputs[0].delivery_status, 'published')
      const filled = photos.items.find(item => item.id === record.slot.id)
      assert.equal(filled.file_id, output.file_id)
      assert.equal(filled.view_angle, record.slot.view_angle)
      assert.equal(photos.items.length, record.initial.items.length)
      assert.deepEqual(photos.items.filter(i => i.file_id).map(i => i.file_id), [output.file_id])
    }
    record.file = output.file_id
    record.child = child
    record.output = (await read(current, child)).outputs[0]
    log({ task, child, output, origin, observed: Date.now() })
  }
  const actors = studio + '/entities/actor'
  const actor = await send(actors, { project_id, id: crypto.randomUUID(), name: '齐海' })
  const photos = async () => (await send(actors + '/' + actor.id + '/images')).items.filter(row => row.file_id)
  const append = actors + '/' + actor.id + '/candidate-photos'
  const images = records.slice(0, 2).map(r => ({ task_id: r.child, ordinal: 0, file_id: r.file, view_angle: 'UNKNOWN' }))
  const data = { request_id: crypto.randomUUID(), project_id, images }
  const denied = async (body, status) => {
    assert.equal((await page.request.post(append, { data: body })).status(), status)
    assert.deepEqual(await photos(), [])
  }
  await denied({ ...data, images: [images[0], { ...images[1], file_id: records[2].file }] }, 409)
  await control({ subject: ['other', 'admin'] })
  const foreign = await page.request.post(append, { data })
  assert.equal(foreign.status(), 404, await foreign.text())
  assert.ok(!(await foreign.text()).includes(records[0].data.execution_prompt))
  await control({ subject: ['default', 'admin'], unavailable_actions: ['update'] })
  await denied(data, 503)
  await control({ subject: ['default', 'admin'], denied_actions: ['update'] })
  await denied(data, 403)
  await control({ subject: ['default', 'reader'] })
  const readable = await page.request.get(studio + '/files/' + records[2].file + '/download')
  assert.equal(readable.status(), 200)
  assert.equal(createHash('sha256').update(await readable.body()).digest('hex'), records[2].digest)
  await denied({ ...data, images: [{ ...images[0], task_id: records[2].child, file_id: records[2].file }] }, 403)
  await denied(data, 403)
  await control({ subject: ['default', 'admin'] })
  const members = await send(append, data)
  assert.deepEqual(members.map(i => i.file_id), images.map(i => i.file_id))
  assert.deepEqual(await send(append, data), members)
  assert.equal((await photos()).length, 2)
  await history(records[2].child)
  const choose = async () => {
    await button('另行采用').click({ timeout: 5000 })
    await page.getByRole('radio', { name: new RegExp(actor.id) }).check({ timeout: 5000 })
  }
  await choose()
  await page.getByRole('dialog', { name: '另行采用' }).getByRole('button', { name: /取\s*消/ }).click()
  assert.equal((await photos()).length, 2)
  await choose()
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/candidate-photos') && r.request().method() === 'POST'),
    button('确认补入档案').click(),
  ])
  assert.equal(response.status(), 201, await response.text())
  const [added] = (await response.json()).data
  assert.equal(added.file_id, records[2].file)
  await page.goto(origin + '/projects/' + project_id + '?tab=actors')
  await button(actor.name).first().click()
  await page.locator('input[value="' + actor.name + '"]').waitFor()
  assert.deepEqual((await photos()).map(i => i.file_id).sort(), records.slice(0, 3).map(r => r.file).sort())
  for (const record of records) {
    const source = await read(current, record.task)
    assert.equal(source.metadata.legacy_portrait.archive_task_id, record.child)
    assert.equal(source.metadata.legacy_portrait.execution_prompt, record.data.execution_prompt)
    assert.deepEqual((await read(current, record.child)).outputs, [record.output])
    const file = await page.request.get(studio + '/files/' + record.file + '/download')
    assert.equal(createHash('sha256').update(await file.body()).digest('hex'), record.digest)
  }
  const { calls, media_calls } = await control()
  assert.deepEqual(calls, [])
  assert.deepEqual(media_calls.map(c => c.poll || c.download), ['remote-0', '/remote-0.png', 'remote-6', '/remote-6.png'])
  log({ members, added, media_calls })
  if (race) await race.submit(current, until)
} finally { await current.cleanup() }
