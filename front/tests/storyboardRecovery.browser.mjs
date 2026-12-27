import { restoreDivision } from './restoreDivision.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-recovery-', port: 5698, apiPort: 9698,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  page.setDefaultNavigationTimeout(60000)
  const scenes = Array.from({ length: 5 }, (_, i) =>
    `第${i + 1}场｜雨夜。镜${3*i+1} 雨落。镜${3*i+2} 旁白中浮现童年回忆。镜${3*i+3} 镜头推向窗外。${'屋外雨声渐弱。'.repeat(35)}`)
  const note = '场记衔接说明：雨伞始终留在门口。'
  // 已有完整原文理解。本例只计量中断前后发出的划分，不把补分析当作划分重试。
  const raw_text = [...scenes, note].join('\n')
  const source_classifications = [{ id: 'body', start: 0, end: [...raw_text].length, excerpt: raw_text, category: '剧情正文' }]
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'preview', project_id: 'canvas-project', title: '雨夜', index: 1, raw_text, source_classifications },
  })
  assert.ok(response.ok(), await response.text())
  const { send } = storyboardRequests(page)
  const controls = api + '/test/runtime-controls'
  const control = async data => assert.ok((await page.request.post(controls, { data })).ok())
  const calls = async () => (await page.request.get(controls)).json()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await restoreDivision(page, studio, 'preview')
  await control({ hold_division: true, inspect_budget: true })
  const submission = page.waitForResponse(r => r.url().includes('/analysis?') && r.request().method() === 'POST')
  await button('智能划分').click()
  const original = await submission
  const id = (await original.json()).data.task_id
  const result = task => send(api + '/api/v1/film/tasks/' + task + '/result')
  for (let i = 0; i < 100 && !(await calls()).model_invocations; i++) await page.waitForTimeout(50)
  assert.equal((await calls()).model_invocations, 1)
  await control({ restart_worker: true })
  await button('重试划分').waitFor()
  await control({ hold_division: false })
  await page.reload()
  await button('重试划分').waitFor()
  const failed = await result(id)
  assert.match(failed.error, /重复计费/)
  await page.getByText('划分结果未核实，重试可能重复计费').waitFor()
  assert.equal(failed.usage.stages.initial.requests, 1)
  const replay = await page.request.fetch(original.request())
  assert.equal((await replay.json()).data.task_id, id)
  assert.equal((await calls()).model_invocations, 1)
  await control({ pause_worker: true })
  const retry = page.waitForResponse(r => r.url().includes('/analysis?') && r.request().method() === 'POST')
  await button('重试划分').click()
  await button('确认重试').click()
  const retried = await retry
  assert.ok(retried.ok(), await retried.text())
  const next = (await retried.json()).data.task_id
  assert.notEqual(next, id)
  const restart = async count => {
    await control({ restart_worker: count === 2 ? 'before_send' : true })
    for (let i = 0; i < 100 && (await calls()).restarts < count; i++) await page.waitForTimeout(50)
    assert.equal((await calls()).restarts, count)
  }
  await restart(2)
  assert.equal((await calls()).model_invocations, 1)
  const status = await send(api + '/api/v1/film/tasks/' + next + '/status')
  assert.equal(status.status, 'queued')
  await control({ pause_worker: false, interrupt_received: true })
  for (let i = 0; i < 100 && (await calls()).restarts < 3; i++) await page.waitForTimeout(50)
  assert.equal((await calls()).restarts, 3)
  assert.equal((await send(api + '/api/v1/film/tasks/' + next + '/status')).status, 'queued')
  assert.equal((await calls()).model_invocations, 2)
  await control({ pause_worker: false })
  await button('放弃候选').waitFor()
  await restart(4)
  await page.reload()
  await page.getByText('5 场 · 待确认 · 全部覆盖').waitFor()
  assert.equal((await calls()).model_invocations, 2)
  assert.match((await calls()).budget_calls.at(-1), /模型请求 1\/6/)
  const completed = await result(next)
  assert.equal(completed.retry_of_task_id, id)
  assert.equal(completed.usage.stages.retry.requests, 1)
  assert.equal(completed.usage.plan.requests, 2)
} finally {
  await cleanup()
}
