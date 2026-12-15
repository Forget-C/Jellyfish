import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-budget-', port: 5682, apiPort: 9682, env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: '4200' },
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
  assert.equal(await retryWith({ budget_usage: { input_tokens: 1000, output_tokens: 65536, total_tokens: 66536 } }), 13)
  assert.equal(await retryWith({ budget_usage: { input_tokens: 1048576, output_tokens: 42, total_tokens: 1048618 } }), 14)
  // 首次判断与结构修正分开计，第三批错误后不再发出纠错请求。
  assert.equal(await retryWith({ report_mode: 'malformed', budget_usage: null }), 19)
} finally {
  await cleanup()
}
