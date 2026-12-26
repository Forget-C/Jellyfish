// 将 b9ef6511d 独立导出至 PORTRAIT_OLD_TREE。只将本版本的浏览器测试服务器复制到旧树同路径。
// 两次启动共用独占的 JELLYFISH_BROWSER_OUTPUT 和同一个新建 MySQL 测试库。仅第一次播种。
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { storyboardRequests } from './browser-runtime.mjs'
import { assignActor } from './lookConfirmations.mjs'
import { migratePortraitFixture } from './portraitCutover.mjs'
import { storyRuntime } from './story-runtime.mjs'

const old = await import(process.env.PORTRAIT_OLD_TREE + '/front/tests/story-runtime.mjs')
assert.ok(process.env.JELLYFISH_BROWSER_OUTPUT)
const start = async phase => {
  const runtime = await (phase === 'resume' ? storyRuntime : old.storyRuntime)({
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase },
    prefix: 's05a1_t37-', port: 28137, apiPort: 29137,
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  return { ...runtime, page, send, control: data => send(controls, data) }
}
async function until(read) {
  for (let i = 0; i < 150; i++) {
    if (await read()) return
    await delay(200)
  }
  assert.fail(String(read))
}
const { api, studio, origin, page, send, control, cleanup } = await start('before')
const tasks = api + '/api/v1/film/tasks/'
const roles = studio + '/entities/character'
const actors = studio + '/entities/actor'
const create = async name => {
  const project_id = crypto.randomUUID()
  await send(studio + '/projects', { id: project_id, name, style: '真人都市' })
  const role = await send(roles, { id: crypto.randomUUID(), project_id, name, description: '短发绿衣' })
  return { project_id, role: roles + '/' + role.id, id: role.id, name }
}
const body = { model_id: 'story-image-model', execution_prompt: '短发绿衣', operation_input: { kind: 'image_generation', target_ratio: '1:1' } }
const submit = async sample => {
  const slot = await send(sample.role + '/images', {})
  sample.url = studio + '/generation-tasks/characters/' + sample.id + '/slots/' + slot.id + '/tasks'
  sample.headers = { 'Idempotency-Key': crypto.randomUUID() }
  const response = await page.request.post(sample.url, { data: body, headers: sample.headers })
  assert.equal(response.status(), 201, await response.text())
  sample.task = tasks + (await response.json()).data.task_id
  sample.gallery = await send(sample.role + '/images')
}
let changed, removed, denied, expired, unknown, queued, look, original, replacement, before
try {
  changed = await create('林渡')
  const actor = name => send(actors, { id: crypto.randomUUID(), project_id: changed.project_id, name })
  original = await actor('江涛')
  replacement = await actor('吴凡')
  for (const person of [original, replacement]) person.gallery = await send(actors + '/' + person.id + '/images')
  await assignActor(send, changed.role, original.id)
  changed.empty = await send(changed.role + '/images', {})
  removed = await create('罗川')
  denied = await create('陈云')
  expired = await create('韩风')
  unknown = await create('王星')
  queued = await create('许蓝')
  for (const [index, sample] of [changed, removed, denied, expired].entries()) {
    await submit(sample)
    await until(async () => {
      const calls = (await control()).media_calls
      return calls.some(c => c.poll && c.poll === calls.findLast(s => s.submit)?.submit) && calls.filter(c => c.submit).length === index + 1
    })
  }
  const prepared = await send(changed.role + '/looks/prepare', { name: '风衣', request_id: crypto.randomUUID() })
  look = await send(changed.role + '/looks/' + prepared.id + '/tasks', {
    request_id: crypto.randomUUID(), model_id: body.model_id, view_angle: 'LEFT', actual_actor_id: original.id,
  })
  await until(async () => (await control()).media_calls.filter(c => c.submit).length === 5)
  await control({ media_fail_next: true })
  await submit(unknown)
  await until(async () => (await send(unknown.task + '/status')).stage === 'submission_unknown')
  await control({ pause_worker: true })
  await submit(queued)
  before = (await control()).media_calls
  assert.equal((await send(queued.task + '/status')).status, 'queued')
} finally {
  console.log('original provider', (await control()).media_calls)
  await cleanup()
}
migratePortraitFixture()
const current = await start('resume')
try {
  const { send: read, page: tab, control: update } = current
  const button = name => tab.getByRole('button', { name, exact: true })
  const open = async () => {
    await tab.goto(origin + '/projects/' + changed.project_id + '?tab=roles')
    await button(changed.name).click({ timeout: 45000 })
  }
  const result = sample => read(sample.task + '/result')
  const replay = (headers, data = body) => tab.request.post(changed.url, { headers, data })
  const receipt = await replay(changed.headers)
  assert.equal(receipt.status(), 201, await receipt.text())
  const { data } = await receipt.json()
  assert.equal(tasks + data.task_id, changed.task)
  assert.ok(data.reused)
  assert.equal((await replay(changed.headers, { ...body, execution_prompt: '改参' })).status(), 409)
  for (const headers of [{}, { 'Idempotency-Key': crypto.randomUUID() }]) {
    const response = await replay(headers)
    assert.equal(response.status(), 409, await response.text())
    assert.match(await response.text(), /角色档案照已停写/)
  }
  const empty = await tab.request.post(changed.url.replace(/slots\/\d+/, 'slots/' + changed.empty.id), { data: body })
  assert.equal(empty.status(), 409, await empty.text())
  await open()
  await button('默认演员 · 江涛').click()
  await tab.getByRole('radio', { name: replacement.name, exact: true }).check()
  await button('保存选角').click()
  await until(async () => (await read(changed.role)).default_actor_id === replacement.id)
  const review = await read(removed.role + '/removal')
  const deletion = await tab.request.delete(removed.role + '?review=' + review.review)
  console.log('removal', deletion.status(), await deletion.text())
  assert.equal(deletion.status(), 409)
  assert.match(await deletion.text(), /等待相关任务/)
  const project = studio + '/projects/' + expired.project_id
  const retire = await tab.request.delete(project)
  console.log('project removal', retire.status(), await retire.text())
  assert.ok(retire.ok())
  assert.equal((await tab.request.get(expired.role)).status(), 404)
  await update({ subject: ['default', 'admin'], denied_projects: [denied.project_id], pause_worker: false, media_hold: false })
  await until(async () => (await result(changed)).status !== 'running')
  await until(async () => (await result(queued)).status === 'failed')
  await until(async () => (await read(tasks + look.task_id + '/result')).status !== 'running')
  await until(async () => (await result(removed)).status === 'succeeded')
  await until(async () => (await update()).media_calls.filter(c => c.download).length === 3)
  assert.ok(!(await tab.request.get(denied.task + '/result')).ok())
  await update({ subject: ['default', 'admin'] })
  await until(async () => (await result(denied)).status === 'failed')
  assert.equal((await result(denied)).error_code, 'task_access_denied')
  const [retained] = (await result(removed)).outputs
  assert.equal(retained.delivery_reason, 'character_profile_retired')
  const [output] = (await result(changed)).outputs
  assert.equal(output.delivery_status, 'skipped')
  assert.equal(output.delivery_reason, 'character_profile_retired')
  assert.equal((await result(queued)).error_code, 'character_profile_retired')
  assert.equal((await result(unknown)).stage, 'submission_unknown')
  assert.equal((await result(denied)).outputs.length, 0)
  await open()
  await button('默认演员 · 吴凡').waitFor()
  for (const sample of [changed, removed, denied, unknown, queued]) {
    assert.deepEqual(await read(sample.role + '/images'), sample.gallery)
  }
  for (const actor of [original, replacement]) {
    assert.deepEqual(await read(actors + '/' + actor.id + '/images'), actor.gallery)
  }
  const [published] = await read(changed.role + '/looks')
  assert.equal(published.images[0].actual_actor.id, original.id)
  const calls = (await update()).media_calls
  assert.ok(!calls.some(c => c.submit))
  const remote = before.filter(c => c.submit).map(c => c.submit)
  assert.equal(remote.length, 6)
  assert.equal((await read(tasks + look.task_id + '/result')).outputs[0].delivery_status, 'published')
  for (const [id, file, task] of [[remote[0], output.file_id, changed.task], [remote[1], retained.file_id, removed.task],
    [remote[4], published.images[0].file_id, tasks + look.task_id]]) {
    const detail = await read(studio + '/files/' + file)
    assert.ok(detail.task_locations.some(location => tasks + location.task_id === task))
    assert.ok(calls.some(c => c.poll === id))
    assert.equal(calls.filter(c => c.download === '/' + id + '.png').length, 1)
    const download = await tab.request.get(studio + '/files/' + file + '/download')
    assert.ok(download.ok())
    const digest = createHash('sha256').update(await download.body()).digest('hex')
    assert.equal(digest, calls.find(c => c.download === '/' + id + '.png').digest)
    console.log({ id, file, task, digest })
  }
  assert.equal((await tab.request.get(expired.role)).status(), 404)
  assert.ok(!calls.some(c => c.poll === remote[2] || c.poll === remote[3]))
  assert.equal(calls.filter(c => c.download).length, 3)
  assert.deepEqual((await read(changed.role)).references, [])
  // 旧请求只查回原任务。已退出的目标不能用候选逐项重试接口复活。
  for (const sample of [changed, queued, unknown]) {
    const repeated = await tab.request.post(sample.url, { data: body, headers: sample.headers })
    assert.equal(repeated.status(), 201, await repeated.text())
    assert.equal(tasks + (await repeated.json()).data.task_id, sample.task)
    const retry = await tab.request.post(studio + '/generation-tasks/appearance-tasks/' + sample.task.slice(tasks.length) + '/retry')
    assert.equal(retry.status(), 404, await retry.text())
  }
  await tab.goto(origin)
  await button('任务中心').click()
  await tab.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = tab.getByRole('dialog', { name: '任务历史' })
  const view = sample => history.locator('[data-row-key="' + sample.task.slice(tasks.length) + '"]')
    .getByRole('button', { name: '查看结果' }).click({ timeout: 5000 })
  const detail = tab.getByRole('dialog', { name: '任务结果' })
  await view(changed)
  await detail.getByText('#' + changed.task.slice(tasks.length), { exact: false }).waitFor()
  await detail.locator('img').first().waitFor({ timeout: 5000 })
  await detail.getByText("角色档案照已停写，请前往演员详情维护档案照。").waitFor({ timeout: 4000 })
  await tab.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  await view(unknown)
  await detail.getByText(/外发受理未知.*重复消耗/).waitFor({ timeout: 4000 })
  assert.deepEqual((await update()).media_calls, calls)
  assert.deepEqual((await update()).calls, [])
} finally {
  console.log('after', (await current.control()).media_calls)
  await current.cleanup()
}
