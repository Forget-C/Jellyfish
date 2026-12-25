// 样本 O。暂停实际领取，核对明确取消、重启、重放和两个浏览器入口。
import assert from 'node:assert/strict'
import { storyRuntime } from './story-runtime.mjs'
import { storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await storyRuntime({
  prefix: 's05a3_t36-', port: 28336, apiPort: 29336,
  env: { PORTRAIT_BROWSER_FIXTURE: '1', CHAPTER_IDENTITY_TEST: '1' },
})
try {
  const fresh = () => device({ viewport: { width: 1440, height: 900 } })
  let page = await fresh()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: crypto.randomUUID(), name: '潮汐', style: '真人都市' })
  const subject = ['default', 'artist']
  await send(controls, { subject, pause_worker: true })
  const open = async () => {
    await page.goto(origin + '/projects/' + project.id + '?tab=actors')
    await page.getByRole('button', { name: '新建', exact: true }).first().click()
    await page.getByRole('button', { name: /^智能创建/ }).click()
    return page.getByRole('dialog', { name: '智能创建', exact: true })
  }
  const dialog = await open()
  const appearance = '青年短发，鼻梁有一颗小痣'
  const text = dialog.getByRole('textbox', { name: '外貌要求' })
  await text.fill(appearance)
  const submission = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await dialog.getByRole('button', { name: '生成候选', exact: true }).click()
  const response = await submission
  assert.equal(response.status(), 201, await response.text())
  const { data: { task_id } } = await response.json()
  const task = api + '/api/v1/film/tasks/' + task_id
  const read = () => send(task + '/result')
  const queued = async () => {
    const current = await read()
    assert.equal(current.status, 'queued')
    assert.ok(!current.cancel_requested)
    assert.deepEqual((await send(controls)).media_calls, [])
  }
  await dialog.getByText('等待生成和归档', { exact: false }).waitFor()
  await dialog.getByRole('button', { name: '外貌要求', exact: true }).click()
  await text.fill('未提交的编辑')
  await text.press('Escape')
  await page.getByRole('button', { name: '放弃修改' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await queued()
  await page.reload()
  await queued()
  await page.close()
  page = await fresh()
  track(page)
  await queued()
  const denials = []
  for (const denied of [{ subject: ['default', 'reader'] }, { subject: ['another', 'admin'] }, { subject, denied_actions: ['cancel'] }]) {
    await send(controls, denied)
    const res = await page.request.post(task + '/cancel', { data: {} })
    assert.ok([403, 404].includes(res.status()), await res.text())
    denials.push({ denied, code: res.status() })
  }
  await send(controls, { subject })
  await queued()
  const history = async status => {
    await page.goto(origin)
    await page.getByRole('button', { name: '任务中心', exact: true }).click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    const row = page.getByRole('dialog', { name: '任务历史' }).getByRole('row').filter({ hasText: '潮汐' }).filter({ hasText: '外貌候选' })
    await row.getByText(status, { exact: true }).waitFor({ timeout: 5000 })
    return row
  }
  const row = await history('排队中')
  const cancel = page.waitForResponse(r => r.url().endsWith('/' + task_id + '/cancel'))
  await row.getByRole('button', { name: /取\s*消/ }).click()
  const receipt = (await (await cancel).json()).data
  assert.equal(receipt.status, 'cancelled')
  assert.equal(receipt.effective_immediately, true)
  assert.equal((await send(task + '/cancel', {})).status, 'cancelled')
  await send(controls, { restart_worker: true, pause_worker: false })
  for (let i = 0; i < 100 && !(await send(controls)).restarts; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).restarts, 1)
  await page.close()
  page = await fresh()
  track(page)
  const after = await history('已取消')
  await after.getByRole('button', { name: '查看结果' }).click()
  const detail = page.getByRole('dialog', { name: '任务结果' })
  await detail.getByText('#' + task_id, { exact: false }).waitFor()
  await detail.getByText('外部执行 · 未进入').waitFor({ timeout: 3000 })
  await detail.getByText('文件归档 · 未进入').waitFor({ timeout: 3000 })
  const reopened = await open()
  await reopened.getByRole('button', { name: '找回已提交的候选' }).click()
  await reopened.getByRole('button').filter({ hasText: task_id }).filter({ hasText: '已取消' }).click()
  const record = reopened.getByRole('region', { name: '任务执行记录' })
  await record.getByText('外部执行 · 未进入').waitFor({ timeout: 3000 })
  await record.getByText('已取消', { exact: true }).waitFor({ timeout: 3000 })
  const result = await read()
  assert.equal(result.status, 'cancelled')
  assert.equal(result.started_at_ts, null)
  assert.deepEqual(result.outputs, [])
  // 另一次真实提交。在执行资格服务等待期间取消，让迟到的授权照常返回。
  await send(controls, { pause_worker: true })
  const next = await open()
  await next.getByRole('textbox', { name: '外貌要求' }).fill('执行中取消，青年卷发')
  const posted = page.waitForResponse(r => r.url().endsWith('/appearance-candidates') && r.request().method() === 'POST')
  await next.getByRole('button', { name: '生成候选', exact: true }).click()
  const second = (await (await posted).json()).data.task_id
  assert.notEqual(second, task_id)
  const running = api + '/api/v1/film/tasks/' + second
  await send(controls, { hold_execution: second, pause_worker: false })
  for (let i = 0; i < 100 && !(await send(controls)).execution_checks; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).execution_checks, 1)
  assert.equal((await send(running + '/result')).status, 'queued')
  await send(controls, { hold_execution: second, allow_checks: 1 })
  for (let i = 0; i < 100 && (await send(controls)).execution_checks < 2; i++) await page.waitForTimeout(100)
  assert.equal((await send(controls)).execution_checks, 2)
  const active = await send(running + '/result')
  assert.equal(active.status, 'running')
  assert.ok(active.started_at_ts)
  assert.deepEqual((await send(controls)).media_calls, [])
  const late = await send(running + '/cancel', {})
  assert.ok(late.cancel_requested)
  assert.equal(late.effective_immediately, false)
  await send(controls, { hold_execution: null })
  for (let i = 0; i < 100 && (await send(running + '/result')).status === 'running'; i++) await page.waitForTimeout(100)
  const stopped = await send(running + '/result')
  assert.equal(stopped.status, 'cancelled')
  assert.deepEqual(stopped.outputs, [])
  await send(controls, { subject: ['default', 'admin'] })
  assert.equal((await send(studio + '/files?project_id=' + project.id)).pagination.total, 0)
  for (const kind of ['actor', 'character']) {
    assert.deepEqual((await send(studio + '/entities/' + kind + '?project_id=' + project.id)).items, [])
  }
  const { media_calls, calls } = await send(controls)
  assert.deepEqual(media_calls, [])
  assert.deepEqual(calls, [])
  process.stdout.write(JSON.stringify({ project: project.id, receipt, denials, late, stage: active.stage,
    status: stopped.status, media_calls, calls }) + '\n')
} finally {
  await cleanup()
}
