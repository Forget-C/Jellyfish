// 样本 K、O。只在第 46 票前的隔离服务提交旧槽位，切换后重读同库。
import { migratePortraitFixture } from './portraitCutover.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { storyRuntime } from './story-runtime.mjs'

assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT && process.env.PORTRAIT_OLD_TREE)
const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
const race = process.env.PORTRAIT_RACE
if (race) assert.ok(['old-first', 'cancel-first', 'success-first'].includes(race))
async function start(phase, offset = 0) {
  const runtime = await (phase === 'resume' ? storyRuntime : old.storyRuntime)({
    ...(race ? { prefix: 's05a5_t21-', port: 28521, apiPort: 29521 } : { prefix: 's05a5_t17-', port: 28517, apiPort: 29517 }),
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase, PORTRAIT_TAKEOVER: '1',
      PORTRAIT_REMOTE_OFFSET: String(offset) },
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
const { api, studio, origin, page, send, control, cleanup } = await start('kling')
const tasks = api + '/api/v1/film/tasks/'
const actors = studio + '/entities/actor'
const project = { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' }
const people = ['江涛', '吴凡', '齐海', '沈明'].map(name => ({ id: crypto.randomUUID(), name, project_id: project.id, hair: '银发' }))
const [late, queued, cancelled, unknown] = people
const photos = person => actors + '/' + person.id + '/images'
const result = person => tasks + person.task + '/result'
const entry = origin + '/projects/' + project.id + '?tab=actors'
const candidate = {}
const appearance = '候选红发'
let template, previous
try {
  await send(studio + '/projects', project)
  template = await send(studio + '/prompts', {
    name: '旧模板', category: 'actor_image',
    content: '旧式 {{purpose}} {{description}} {{visual_style}} {{style}} {{view_angle}} {{reference_instruction}} {{additional_instruction}}',
  })
  for (const person of people) {
    await send(actors, { ...person, prompt_template_id: template.id })
    person.initial = await send(photos(person))
    person.url = studio + '/generation-tasks/actors/' + person.id + '/slots/' + person.initial.items[0].id + '/tasks'
  }
  const submit = async person => {
    person.headers = { 'Idempotency-Key': crypto.randomUUID() }
    person.data = { model_id: 'story-image-model', execution_prompt: person.name + '，青年银发', operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
    const response = await page.request.post(person.url, { data: person.data, headers: person.headers })
    assert.equal(response.status(), 201, await response.text())
    person.task = (await response.json()).data.task_id
  }
  await control({ media_submit_reply: 'lost' })
  await submit(unknown)
  await until(async () => (await send(result(unknown))).stage === 'submission_unknown')
  await page.goto(entry)
  await page.getByRole('button', { name: late.name, exact: true }).first().click()
  await page.getByRole('button', { name: '生成图片', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '生成演员图片' })
  await dialog.getByRole('textbox', { name: '本次附加要求' }).fill('仅旧任务柔光')
  const [posted] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/generation-tasks/actors/') && r.request().method() === 'POST'),
    dialog.getByRole('button', { name: '生成', exact: true }).click(),
  ])
  assert.equal(posted.status(), 201, await posted.text())
  late.task = (await posted.json()).data.task_id
  late.url = api + new URL(posted.url()).pathname
  late.data = posted.request().postDataJSON()
  late.headers = { 'Idempotency-Key': posted.request().headers()['idempotency-key'] }
  await until(async () => (await control()).media_calls.some(c => c.poll))
  await control({ pause_worker: true })
  await submit(queued)
  await submit(cancelled)
  assert.equal((await send(tasks + cancelled.task + '/cancel', {})).status, 'cancelled')
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  candidate.task = (await send(endpoint, { appearance })).task_id
  for (const person of [...people, candidate]) {
    assert.equal((await send(result(person))).initiator_user_id, 'admin')
  }
  assert.equal((await send(result(candidate))).status, 'queued')
  assert.equal((await send(result(queued))).status, 'queued')
  assert.equal((await send(result(late))).status, 'running')
  // 旧版浏览器提交时另建空槽位，交付前应保持提交后的相册。
  late.initial = await send(photos(late))
  assert.ok(late.initial.items.every(item => !item.file_id))
  previous = (await control()).media_calls
  log({ previous, tasks: people.map(p => p.task), late: late.data })
  assert.deepEqual((await control()).calls, [])
  assert.equal(previous.filter(c => c.submit).length, 2)
  assert.equal(previous[0].reply, 'lost')
  assert.equal(previous[1].submit, previous[2].poll)
  assert.match(previous[1].body.contents[0].text, /旧式.*银发.*仅旧任务柔光/s)
} finally {
  await cleanup()
}
migratePortraitFixture('f14156a3b76e')
const current = await start('resume', previous.length)
try {
  const { page: tab, send: read, control: update } = current
  await until(async () => (await update()).restarts === 1)
  const replay = async person => {
    const response = await tab.request.post(person.url, { headers: person.headers, data: person.data })
    if (person.headers['Idempotency-Key']) {
      assert.equal(response.status(), 201, await response.text())
      assert.equal((await response.json()).data.task_id, person.task)
    } else assert.equal(response.status(), 409)
    const fresh = await tab.request.post(person.url, { headers: { 'Idempotency-Key': crypto.randomUUID() }, data: person.data })
    assert.equal(fresh.status(), 409, await fresh.text())
  }
  for (const person of people) await replay(person)
  assert.deepEqual((await update()).media_calls, [])
  await update({ hold_first_poll: true, pause_worker: false, media_hold: false })
  await until(async () => (await update()).media_calls.some(c => c.held))
  await until(async () => (await read(result(queued))).status === 'succeeded')
  await until(async () => (await read(result(candidate))).status === 'succeeded')
  const active = (await update()).media_calls.find(c => c.held)
  assert.equal(active.poll, previous[1].submit)
  const cancelFirst = race === 'cancel-first'
  const cancelLate = () => read(tasks + late.task + '/cancel', {})
  log({ at: Date.now(), held: active.poll, task: late.task })
  await update({ restart_worker: 'takeover', hold_next_poll: Boolean(race) })
  if (race) {
    await until(async () => (await update()).media_calls.some(c => c.next && c.poll === active.poll))
    const state = await update()
    log({ at: Date.now(), restarts: state.restarts, race })
    assert.equal(state.restarts, 2)
    assert.ok(!state.late_worker_done)
    if (race === 'old-first') {
      await update({ hold_first_poll: false })
      await until(async () => (await update()).late_worker_done)
      const pending = await read(result(late))
      log({ at: Date.now(), oldDone: pending.status })
      assert.equal(pending.status, 'running')
      assert.deepEqual(pending.outputs, [])
      assert.deepEqual(await read(photos(late)), late.initial)
      assert.ok(!(await update()).media_calls.some(c => c.download === '/' + active.poll + '.png'))
    }
    if (cancelFirst) {
      const receipt = await cancelLate()
      log({ at: Date.now(), receipt })
      assert.ok(receipt.cancel_requested)
      assert.equal(receipt.effective_immediately, false)
    }
    await update({ hold_next_poll: false })
  }
  const outcome = cancelFirst ? 'cancelled' : 'succeeded'
  await until(async () => (await read(result(late))).status === outcome)
  const settled = await read(result(late))
  log({ at: Date.now(), outcome, remoteCancellation: settled.remote_cancellation, outputs: settled.outputs })
  if (race === 'success-first') {
    const receipt = await cancelLate()
    log({ at: Date.now(), receipt })
    assert.equal(receipt.status, 'succeeded')
  }
  const delivered = await read(photos(late))
  await update({ hold_first_poll: false })
  await until(async () => (await update()).late_worker_done)
  assert.deepEqual(await read(photos(late)), delivered)
  const { media_calls: calls } = await update()
  log({ at: Date.now(), calls })
  assert.equal((await read(result(late))).status, outcome)
  assert.deepEqual((await read(result(late))).outputs, settled.outputs)
  assert.equal(calls.filter(c => c.cancel).length, 0)
  if (race) {
    assert.equal(calls.filter(c => c.poll === active.poll).length, 2)
    assert.ok(calls.find(c => c.next).returned)
  }
  if (cancelFirst) {
    assert.deepEqual(settled.outputs, [])
    assert.equal(settled.remote_cancellation, 'unconfirmed')
    assert.deepEqual(delivered, late.initial)
    assert.ok(!calls.some(c => c.download === '/' + active.poll + '.png'))
  }
  assert.equal(calls.filter(c => c.submit).length, 2)
  const resumed = calls.find(c => c.submit && c.body.contents[0].text === queued.data.execution_prompt)
  const trial = calls.find(c => c.submit && c.body.contents[0].text.includes(appearance))
  assert.ok(calls.filter(c => c.poll).every(c => [active.poll, resumed.submit, trial.submit].includes(c.poll)))
  assert.ok(!previous.some(c => c.submit === resumed.submit))
  assert.equal(new Set(calls.filter(c => c.download).map(c => c.digest)).size, cancelFirst ? 2 : 3)
  assert.equal(resumed.body.contents[0].text, queued.data.execution_prompt)
  assert.equal(calls.filter(c => c.download).length, cancelFirst ? 2 : 3)
  assert.ok(calls.find(c => c.held).returned)
  const archive = await read(result(candidate))
  const [photo] = archive.outputs
  assert.equal(photo.delivery_status, 'skipped')
  assert.equal(photo.delivery_reason, 'appearance_candidate')
  assert.equal(archive.metadata.appearance_candidate.execution_prompt, trial.body.contents[0].text)
  const candidateFile = studio + '/files/' + photo.file_id
  const detail = await read(candidateFile)
  assert.deepEqual(detail.asset_locations, [])
  assert.equal(detail.usage_status, 'history')
  const original = await tab.request.get(candidateFile + '/download')
  assert.ok(original.ok())
  assert.equal(createHash('sha256').update(await original.body()).digest('hex'), calls.find(c => c.download === '/' + trial.submit + '.png').digest)
  log({ candidate, photo, name: detail.name })
  for (const [person, remote, prompt] of [[late, active.poll, previous[1].body.contents[0].text], [queued, resumed.submit, queued.data.execution_prompt]]) {
    if (person === late && cancelFirst) continue
    const [output] = (await read(result(person))).outputs
    assert.equal(output.delivery_status, 'published')
    const files = (await read(photos(person))).items.filter(i => i.file_id)
    assert.deepEqual(files.map(i => i.file_id), [output.file_id])
    const saved = await read(tasks + 'asset-images/actor/' + person.id + '/' + files[0].id + '/parameters')
    log({ task: person.task, file: output.file_id, saved })
    assert.equal(saved.task_id, person.task)
    assert.equal(saved.execution_prompt, prompt)
    const file = studio + '/files/' + output.file_id
    const detail = await read(file)
    assert.deepEqual(detail.projects, { [project.id]: project.name })
    assert.equal(detail.visible_usage_count, 1)
    const bytes = await tab.request.get(file + '/download')
    assert.ok(bytes.ok())
    assert.equal(createHash('sha256').update(await bytes.body()).digest('hex'), calls.find(c => c.download === '/' + remote + '.png').digest)
  }
  assert.equal((await read(studio + '/prompts/' + template.id)).content, template.content)
  for (const person of [unknown, cancelled]) {
    assert.deepEqual(await read(photos(person)), person.initial)
    assert.deepEqual((await read(result(person))).outputs, [])
    const retry = await tab.request.post(studio + '/generation-tasks/appearance-tasks/' + person.task + '/retry')
    assert.ok([404, 409].includes(retry.status()), await retry.text())
  }
  assert.equal((await read(result(unknown))).stage, 'submission_unknown')
  assert.equal((await read(result(cancelled))).status, 'cancelled')
  await tab.goto(origin + '/projects/' + project.id + '?tab=files')
  await tab.locator('[data-file-id="' + photo.file_id + '"]').getByRole('button', { name: '预览' + detail.name }).click()
  await tab.getByRole('dialog').getByText('仅历史使用', { exact: true }).waitFor()
  await tab.goto(entry)
  await tab.getByRole('button', { name: cancelFirst ? queued.name : late.name, exact: true }).first().click()
  await tab.getByRole('button', { name: '查看参数', exact: true }).click({ timeout: 5000 })
  assert.equal(await tab.getByRole('textbox', { name: '历史提示词' }).inputValue(), cancelFirst ? queued.data.execution_prompt : previous[1].body.contents[0].text)
  await tab.goto(origin)
  await tab.getByRole('button', { name: '任务中心', exact: true }).click()
  await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = tab.getByRole('dialog', { name: '任务历史' })
  await history.locator('[data-row-key="' + candidate.task + '"]').getByRole('button', { name: '查看结果' }).click()
  const panel = tab.getByRole('dialog', { name: '任务结果' })
  await panel.getByText('已归档，待采用').waitFor()
  assert.equal(await panel.locator('li img').getAttribute('data-preview-file-id'), photo.file_id)
  await tab.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await history.locator('[data-row-key="' + unknown.task + '"]').getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  await tab.getByRole('dialog', { name: '任务结果' }).getByText(/外发受理未知.*重复消耗/).waitFor({ timeout: 4000 })
  for (const person of people) await replay(person)
  assert.deepEqual((await read(tasks + '?project_id=' + project.id)).items.map(i => i.task_id).sort(), [...people, candidate].map(p => p.task).sort())
  assert.deepEqual((await update()).media_calls, calls)
  assert.deepEqual((await update()).calls, [])
} finally {
  await current.cleanup()
}
