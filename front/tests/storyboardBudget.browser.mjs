import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-budget-', port: 5682, apiPort: 9682, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: '4400' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/budget/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const props = Array.from({ length: 12 }, (_, i) => ({
    kind: 'prop', name: '奖杯' + i, excerpt: '手持奖杯' + i + '。', description: '金色'.repeat(250),
  }))
  const texts = ['甲组。', '乙组。'].map(prefix => prefix + props.map(prop => prop.excerpt).join(''))
  const setup = await page.request.post(api + '/test/runtime-controls', { data: {
    inspect_budget: true, report_mode: 'empty', organization_sources: Object.fromEntries(texts.map(text => [text, props])),
  } })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'budget', project_id: project, title: '快递', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 's' + i, title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（2 场）').click()
  await button('重试失败范围').waitFor()
  const { organization_calls, budget_calls } = await calls()
  assert.equal(organization_calls.length, 12)
  const caps = (await calls()).budget_output_caps
  assert.ok(caps.at(-1) > 0 && caps.at(-1) < 65536)
  assert.match(budget_calls.at(-1), /模型请求 11\/12，剩余 1 次.*执行时间 .*\/300 秒/)
  assert.match(budget_calls.at(-1), /已完成 11 批，当前待核对 4 个成员/)
  assert.equal((await send(path + '/cross-scene-objects' + query)).items.length, 24)
  const receipt = async () => {
    const task = Object.keys((await send(path + query)).organization_tasks)[0]
    return (await send(api + '/api/v1/film/tasks/' + task + '/result')).usage
  }
  const initial = await receipt()
  assert.equal(initial.provider, 'openai')
  assert.equal(initial.model, 'controlled-text')
  assert.equal(initial.stages.initial.requests, 12)
  assert.ok(initial.stages.initial.estimated_input > 0)
  assert.ok(initial.elapsed_ms > 0)
  const retry = button('重试失败范围')
  const retryWith = async data => {
    const first = Object.keys((await send(path + query)).organization_tasks)[0]
    await page.request.post(api + '/test/runtime-controls', { data })
    await retry.click()
    for (let i = 0; i < 100; i++) {
      const ids = Object.keys((await send(path + query)).organization_tasks)
      if (ids.length && !ids.includes(first)) break
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    await retry.waitFor()
    assert.ok(!Object.keys((await send(path + query)).organization_tasks).includes(first))
    return (await calls()).organization_calls.length
  }
  assert.equal(await retryWith({ budget_usage: { input_tokens: 1000, input_token_details: { cache_read: 400 }, output_tokens: 65536, total_tokens: 66536 } }), 13)
  const retried = await receipt()
  assert.equal(retried.stages.retry.requests, 1)
  assert.equal(retried.stages.retry.input_tokens, 1000)
  assert.equal(retried.stages.retry.cached_tokens, 400)
  assert.equal(retried.stages.retry.output_tokens, 65536)
  assert.equal(retried.plan.requests, initial.plan.requests + 1)
  assert.equal(await retryWith({ budget_usage: { input_tokens: 1048576, output_tokens: 42, total_tokens: 1048618 } }), 14)
  // 首次判断与结构修正分开计，第三批错误后不再发出纠错请求。
  assert.equal(await retryWith({ report_mode: 'malformed', budget_usage: null }), 19)
  const final = await receipt()
  assert.equal(final.stages.retry.requests, 3)
  assert.equal(final.stages.structure.requests, 2)
  assert.equal(final.stages.structure.corrections, 2)
  const count = (await calls()).model_invocations
  assert.equal(final.plan.requests, count)
  const failedRequest = retryWith({ fail_organization: true, hold_organization: true })
  for (let i = 0; i < 50 && (await calls()).organization_calls.length === 19; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  await new Promise(resolve => setTimeout(resolve, 100))
  await page.request.post(api + '/test/runtime-controls', { data: { hold_organization: false } })
  await failedRequest
  const failed = await receipt()
  assert.equal(failed.stages.retry.unavailable, failed.stages.retry.requests)
  assert.ok(failed.stages.retry.elapsed_ms >= 90)
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心', exact: true }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  const dialog = page.getByRole('dialog', { name: '任务结果' })
  for (let i = 0; i < 2; i++) {
    await history.getByRole('button', { name: '查看结果' }).nth(1).click()
    await dialog.getByText('结构纠错', { exact: true }).waitFor()
    assert.match(await dialog.innerText(), /方案累计\s+请求 /)
    assert.match(await dialog.innerText(), /失败重试/)
    assert.match(await dialog.innerText(), /估算/)
    await dialog.getByRole('button', { name: /Close|关闭/ }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await history.getByRole('button', { name: '查看结果' }).first().click()
  await dialog.getByText(/用量不可得/).first().waitFor()
  assert.equal((await calls()).model_invocations, failed.plan.requests)
} finally {
  await cleanup()
}
