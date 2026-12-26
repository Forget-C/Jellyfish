// 样本 L：请求实际提交后在 Chrome 收到回执前丢弃响应，不模拟提供方断网。
import { recordEvidence } from './appearance-evidence.mjs'
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'
import { defaultPrompt } from './appearancePrompt.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t32-', port: 28332, apiPort: 29332,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const client = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const other = await send(studio + '/projects', { id: crypto.randomUUID(), name: '归航', style: '真人都市' })
  const subject = ['default', 'artist']
  await send(controls, { subject, pause_worker: true })
  await page.goto(origin + '/projects/' + project.id + '?tab=actors')
  await page.getByRole('button', { name: '新建', exact: true }).first().click()
  await page.getByRole('button', { name: /^智能创建/ }).click()
  const appearance = '青年短发，鼻梁有一颗小痣'
  await page.getByRole('textbox', { name: '外貌要求' }).fill(appearance)
  await page.getByText(/潮汐.*候选.*1 张辨识图/).waitFor()
  const endpoint = studio + '/generation-tasks/projects/' + project.id + '/appearance-candidates'
  const button = page.getByRole('button', { name: '生成候选', exact: true })
  const requests = []
  await page.route(endpoint.replace(api, origin), route => { requests.push(route) })
  await button.click()
  const next = async index => {
    for (let i = 0; i < 80 && !requests[index]; i++) await page.waitForTimeout(50)
    assert.equal(requests.length, index + 1)
    return requests[index]
  }
  const first = await next(0)
  const data = first.request().postDataJSON()
  const key = first.request().headers()['idempotency-key'] ?? crypto.randomUUID()
  const headers = { 'Idempotency-Key': key }
  const post = (body = data, url = endpoint) => client.request.post(url, { data: body, headers })
  const read = async response => {
    assert.equal(response.status(), 201, await response.text())
    return (await response.json()).data
  }
  const concurrent = Promise.all([first.fetch({ headers: { ...first.request().headers(), ...headers } }), post()].map(r => r.then(read)))
  await button.dispatchEvent('click')
  const [a, b] = await concurrent
  assert.equal(requests.length, 1)
  assert.equal(a.task_id, b.task_id)
  assert.notEqual(a.reused, b.reused)
  assert.equal(first.request().headers()['idempotency-key'], key)
  const { task_id, creation_id, batch_id } = a
  assert.equal(new Set([task_id, creation_id, batch_id, key]).size, 4)
  const tasks = api + '/api/v1/film/tasks'
  const resultUrl = tasks + '/' + task_id + '/result'
  assert.equal((await send(resultUrl)).status, 'queued')
  assert.deepEqual((await send(controls)).media_calls, [])
  const lose = async route => {
    await route.abort('failed')
    await page.getByText(/未收到提交回执/).waitFor({ timeout: 4000 })
    await button.click()
  }
  await lose(first)
  const second = await next(1)
  assert.equal(second.request().headers()['idempotency-key'], key)
  const replay = await read(await second.fetch())
  assert.deepEqual(replay, { ...a, reused: true })
  await send(controls, { pause_worker: false })
  for (let i = 0; i < 100 && (await send(resultUrl)).status !== 'succeeded'; i++) await page.waitForTimeout(100)
  const original = await send(resultUrl)
  assert.equal(original.status, 'succeeded')
  await lose(second)
  const third = await next(2)
  assert.equal(third.request().headers()['idempotency-key'], key)
  const response = await third.fetch()
  assert.deepEqual(await read(response), { ...replay, status: 'succeeded' })
  await third.fulfill({ response })
  await page.getByText('已归档，待采用', { exact: true }).waitFor()
  const file = original.outputs[0].file_id
  assert.ok((await page.getByRole('img', { name: '外貌候选', exact: true }).getAttribute('src')).includes(file))
  for (const body of [{ ...data, appearance: '不同要求' }, { ...data, views: ['LEFT'] }, { ...data, creation_id }]) {
    assert.equal((await post(body)).status(), 409)
  }
  assert.equal((await post(data, endpoint.replace(project.id, other.id))).status(), 409)
  for (const denial of [{ denied_actions: ['execute'] }, { denied_actions: ['create'] }, { denied_actions: ['read'] },
    { denied_projects: [project.id] }, { subject: ['default', 'admin'] }, { subject: ['another', 'admin'] }]) {
    await send(controls, { subject, ...denial })
    const denied = await post()
    assert.ok([403, 404, 409].includes(denied.status()), await denied.text())
    assert.ok(!(await denied.text()).includes(task_id))
  }
  await send(controls, { subject })
  assert.equal((await client.request.post(endpoint, { data, headers: { 'Idempotency-Key': 'x'.repeat(129) } })).status(), 422)
  assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items.map(row => row.task_id), [task_id])
  assert.deepEqual((await send(resultUrl)).outputs, original.outputs)
  assert.equal((await page.request.get(studio + '/files/' + file + '/download')).status(), 200)
  // 主动续做有独立请求号。取消后按原号查回不能重新排队。
  await send(controls, { pause_worker: true })
  const nextKey = crypto.randomUUID()
  const again = () => client.request.post(endpoint, {
    data: { ...data, creation_id }, headers: { 'Idempotency-Key': nextKey },
  }).then(read)
  const cancelled = await again()
  assert.equal(cancelled.creation_id, creation_id)
  assert.notEqual(cancelled.task_id, task_id)
  await send(tasks + '/' + cancelled.task_id + '/cancel', {})
  assert.deepEqual(await again(), { ...cancelled, status: 'cancelled', reused: true })
  await send(controls, { pause_worker: false })
  assert.deepEqual((await send(tasks + '?project_id=' + project.id)).items.map(row => row.task_id).sort(), [task_id, cancelled.task_id].sort())
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(calls, [])
  assert.equal(media_calls.length, 1)
  assert.equal(media_calls[0].body.prompt, defaultPrompt(appearance))
  recordEvidence({ project: project.id, key, a, b, cancelled, file, media: media_calls[0].body, calls })
} finally {
  await cleanup()
}
