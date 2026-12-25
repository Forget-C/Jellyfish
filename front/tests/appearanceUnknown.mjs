// 样本 N。只从提供方实收判断外发次数，受控断开创建响应，绝不由测试补写任务状态。
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const record = data => process.stdout.write(JSON.stringify(data) + '\n')
const subject = ['default', 'artist']
const project = { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' }
const warning = '外发受理未知，请先核实原任务。再次生成可能重复消耗。'
async function start(phase) {
  const runtime = await storyRuntime({
    prefix: 's05a3_t39-', port: 28339, apiPort: 29339,
    env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1', PORTRAIT_CUTOVER: phase === 'direct' ? '' : phase },
  })
  const page = await runtime.device({ viewport: { width: 1440, height: 900 } })
  const controls = runtime.api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const tasks = runtime.api + '/api/v1/film/tasks'
  return { ...runtime, page, send, control: data => send(controls, data), read: id => send(tasks + '/' + id + '/result') }
}
async function until(read) {
  for (let i = 0; i < 100; i++) {
    if (await read()) return
    await delay(150)
  }
  assert.fail(String(read))
}
async function submit({ origin, page }, appearance) {
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  const posted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/appearance-candidates'))
  await page.getByRole('button', { name: '生成候选', exact: true }).click()
  const response = await posted
  assert.equal(response.status(), 201, await response.text())
  return {
    id: (await response.json()).data.task_id,
    data: response.request().postDataJSON(),
    headers: { 'Idempotency-Key': response.request().headers()['idempotency-key'] },
  }
}

async function replay({ page, studio }, { id, data, headers }) {
  const route = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const receipt = await page.request.post(route, { data, headers })
  assert.equal(receipt.status(), 201, await receipt.text())
  assert.equal((await receipt.json()).data.task_id, id)
  const retry = await page.request.post(studio + '/generation-tasks/appearance-tasks/' + id + '/retry')
  assert.equal(retry.status(), 409, await retry.text())
}
async function verifyUnknown(runtime, request) {
  const { read } = runtime
  const result = await read(request.id)
  record({ id: request.id, stage: result.stage, error: result.error_code })
  assert.equal(result.status, 'running')
  assert.equal(result.stage, 'submission_unknown')
  assert.equal(result.error_code, 'submission_unknown')
  assert.equal(result.initiator_user_id, subject[1])
  assert.equal(result.metadata.appearance_candidate.project_id, project.id)
  assert.equal(result.metadata.appearance_candidate.external_status, undefined)
  assert.ok(!result.generation_delivery?.provider_task_id)
  assert.deepEqual(result.outputs, [])
  await replay(runtime, request)
}

export async function unknown(phase, reply) {
  const first = await start(phase)
  const { page, control, send, studio, read } = first
  const requests = []
  try {
    await send(studio + '/projects', project)
    await control({ subject, media_submit_reply: reply })
    const missing = await submit(first, '青年短发')
    requests.push(missing)
    await until(async () => (await read(missing.id)).error_code)
    await verifyUnknown(first, missing)
    await page.getByText(warning).waitFor({ timeout: 4500 })
    assert.equal(await page.getByText('等待生成和归档').count(), 0)
    assert.equal(await page.getByText('仅重试这一张').count(), 0)
    await page.reload()
    await page.getByRole('button', { name: '任务中心', exact: true }).click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const history = page.getByRole('dialog', { name: '任务历史' })
    await history.getByRole('button', { name: '查看结果' }).click()
    const dialog = page.getByRole('dialog', { name: '任务结果' })
    await dialog.getByText('#' + missing.id, { exact: false }).waitFor()
    await dialog.getByText(warning).waitFor({ timeout: 4500 })
    assert.equal(await dialog.getByText('仅重试这一张').count(), 0)
    await control({ restart_worker: true })
    await until(async () => (await control()).restarts === 1)
    await verifyUnknown(first, missing)
    const initial = await control()
    record({ phase, project: project.id, media: initial.media_calls })
    assert.equal(initial.media_calls.length, 1)
    assert.deepEqual(initial.calls, [])
    if (phase === 'vidu') {
      for (const invalid of ['malformed', 'long']) {
        await control({ media_submit_reply: invalid })
        const request = await submit(first, '青年短发' + invalid)
        await until(async () => (await read(request.id)).error_code)
        await verifyUnknown(first, request)
      }
      assert.deepEqual((await control()).media_calls.map(c => c.reply), ['missing', 'malformed', 'long'])
    }
    if (phase === 'direct') {
      // 提供方已记录请求，HTTP 仍未返回。替换执行者，核对不会补发。
      await control({ media_hold: true })
      const inFlight = await submit(first, '短发中年')
      await until(async () => (await control()).media_calls.length === 2)
      assert.equal((await read(inFlight.id)).stage, 'submission_in_flight')
      await control({ restart_worker: true })
      await until(async () => (await control()).restarts === 2)
      await control({ media_hold: false })
      await verifyUnknown(first, inFlight)
      const { media_calls: media, calls } = await control()
      assert.equal(media.length, 2)
      assert.deepEqual(calls, [])
      assert.equal(media[1].body.prompt, (await read(inFlight.id)).metadata.appearance_candidate.execution_prompt)
    }
    if (phase !== 'kling') return

    await control({ media_submit_reply: 'lost' })
    const lost = await submit(first, '银发青年')
    requests.push(lost)
    await until(async () => (await read(lost.id)).error_code)
    await verifyUnknown(first, lost)
    await control({ pause_worker: true })
    const queued = await submit(first, '圆脸青年')
    const cancel = await send(first.api + '/api/v1/film/tasks/' + queued.id + '/cancel', {})
    assert.equal(cancel.status, 'cancelled')
    await replay(first, queued)
    assert.equal((await control()).media_calls.length, 2)
    await control({ pause_worker: false, media_hold: false, media_submit_reply: 'reject' })
    const refused = await submit(first, '长发青年')
    await until(async () => (await read(refused.id)).error_code)
    assert.equal((await read(refused.id)).error_code, 'generation_rejected')
    const retry = studio + '/generation-tasks/appearance-tasks/' + refused.id + '/retry'
    const posted = page.waitForResponse(response => response.url().endsWith('/' + refused.id + '/retry'))
    await page.getByRole('button', { name: '仅重试这一张' }).click({ timeout: 5000 })
    const child = (await (await posted).json()).data.task_id
    assert.equal((await send(retry, {})).task_id, child)
    await until(async () => (await read(child)).status === 'succeeded')
    const success = await read(child)
    assert.equal(success.retry_of_task_id, refused.id)
    assert.equal(success.outputs.length, 1)
    assert.equal((await read(refused.id)).metadata.appearance_candidate.retry_task_id, child)
    const { calls, media_calls: media } = await control()
    record({ queued: queued.id, refused: refused.id, child, output: success.outputs[0].file_id, media })
    assert.deepEqual(calls, [])
    assert.deepEqual(media.filter(c => c.submit).map(c => c.reply), ['missing', 'lost', 'reject', undefined])
    assert.deepEqual(media[3].body, media[2].body)
    assert.equal(media.length, 6)
    for (const [index, request] of [missing, lost, refused].entries()) {
      record({ request: request.headers['Idempotency-Key'], task: request.id, reply: media[index].reply })
      assert.equal(media[index].body.contents[0].text, (await read(request.id)).metadata.appearance_candidate.execution_prompt)
    }
    assert.deepEqual(media.filter(c => c.poll).map(c => c.poll), [media[3].submit])
    assert.deepEqual(media.filter(c => c.download).map(c => c.download), ['/' + media[3].submit + '.png'])
  } finally {
    await first.cleanup()
  }

  const next = await start('resume')
  try {
    await next.control({ subject })
    await until(async () => (await next.control()).restarts === 1)
    await next.control({ pause_worker: false, media_hold: false })
    for (const request of requests) await verifyUnknown(next, request)
    assert.deepEqual((await next.control()).media_calls, [])
    assert.deepEqual((await next.control()).calls, [])
  } finally {
    await next.cleanup()
  }
}
