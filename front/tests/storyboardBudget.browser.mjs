import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const operation = process.env.CANVAS_TEST_OPERATION
const switchModel = process.env.CANVAS_TEST_MODEL_CHANGE === '1'
const timeout = process.env.CANVAS_TEST_BUDGET_TIMEOUT === '1'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-budget-', port: timeout ? 5682 : 5782, apiPort: timeout ? 9682 : 9782,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_INPUT_TOKENS: operation === 'tools' ? '65536' : '4400' },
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
    budget_usage: operation === 'input' ? { input_tokens: 1000000, output_tokens: 5, total_tokens: 1000005 } : null,
    inspect_budget: true, hold_reference_update: operation === 'output',
    report_mode: ({ tools: 'exhaust-tools', corrections: 'malformed', seconds: 'timeout' })[operation]
      || (timeout || switchModel ? 'timeout' : 'empty'),
    organization_sources: Object.fromEntries(texts.map(text => [text, props])),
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
  if (operation === 'output') {
    try {
      for (let i = 0; i < 100 && ((await calls()).model_invocations || 0) < 3; i++) await new Promise(resolve => setTimeout(resolve, 100))
      const caps = (await calls()).budget_output_caps.slice(1)
      assert.equal(caps.length, 2)
      assert.ok(caps.every(value => value > 0) && caps[0] + caps[1] <= 100000, JSON.stringify(caps))
    } finally {
      await page.request.post(api + '/test/runtime-controls', { data: { hold_reference_update: false } })
    }
  }
  const details = button('整理达到限额')
  const checkTimeout = async () => {
    try {
      for (let i = 0; i < 100 && (await calls()).organization_calls?.length !== 2; i++) {
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      assert.equal((await calls()).organization_calls.length, 2)
      await details.waitFor({ timeout: 315000 })
      await details.click()
      const dialog = page.getByRole('dialog', { name: '整理达到限额' })
      assert.match(await dialog.innerText(), /任务执行时间已达上限.*已完成 1 批，剩余 65 批/s)
      assert.equal((await calls()).organization_calls.length, 2)
      await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'empty' } })
      await dialog.getByRole('button', { name: '追加额度并继续' }).click()
      for (let i = 0; i < 120 && (await calls()).organization_calls.length < 14; i++) {
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      await details.waitFor()
      const batches = (await calls()).organization_calls
      assert.equal(batches.length, 14)
      assert.deepEqual(batches[2], batches[1])
    } finally {
      await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'empty' } })
    }
  }
  const checkLimits = async () => {
    await details.waitFor({ timeout: 12000 })
    await details.click()
    const limit = page.getByRole('dialog', { name: '整理达到限额' })
    assert.match(await limit.innerText(), /已完成 12 批.*剩余 54 批/s)
    assert.match(await limit.innerText(), /任务模型请求次数已达上限/)
    await limit.getByRole('button', { name: '结束本次处理' }).click()
    await page.reload()
    await details.waitFor()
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
    const llm = api + '/api/v1/llm'
    const active = (await send(llm + '/model-settings')).default_text_model_id
    assert.equal(initial.model, (await send(llm + '/models/' + active)).name)
    assert.equal(initial.stages.initial.requests, 12)
    assert.ok(initial.stages.initial.estimated_input > 0)
    assert.ok(initial.elapsed_ms > 0)
    const retryWith = async data => {
      const first = Object.keys((await send(path + query)).organization_tasks)[0]
      await page.request.post(api + '/test/runtime-controls', { data })
      await details.click()
      await limit.getByRole('button', { name: '追加额度并继续' }).click()
      await send(path + '/object-organization/' + first + '/retry' + query, {}, 'POST')
      for (let i = 0; i < 100; i++) {
        const ids = Object.keys((await send(path + query)).organization_tasks)
        if (ids.length && !ids.includes(first)) break
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      await details.waitFor()
      assert.ok(!Object.keys((await send(path + query)).organization_tasks).includes(first))
      return (await calls()).organization_calls.length
    }
    assert.equal(await retryWith({ budget_usage: { input_tokens: 1000, input_token_details: { cache_read: 400 }, output_tokens: 65536, total_tokens: 66536 } }), 13)
    const batch = call => call.organization_members.map(item => item.id).sort().join(',')
    assert.ok(!organization_calls.map(batch).includes(batch((await calls()).organization_calls.at(-1))))
    const retried = await receipt()
    assert.equal(retried.stages.additional.requests, 1)
    assert.equal(retried.stages.additional.input_tokens, 1000)
    assert.equal(retried.stages.additional.cached_tokens, 400)
    assert.equal(retried.stages.additional.output_tokens, 65536)
    assert.equal(retried.plan.requests, initial.plan.requests + 1)
    assert.equal(await retryWith({ budget_usage: { input_tokens: 1048576, output_tokens: 42, total_tokens: 1048618 } }), 14)
    // 首次判断与结构修正分开计，第三批错误后不再发出纠错请求。
    assert.equal(await retryWith({ report_mode: 'malformed', budget_usage: null }), 19)
    const final = await receipt()
    assert.equal(final.stages.additional.requests, 3)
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
    assert.equal(failed.stages.additional.unavailable, failed.stages.additional.requests)
    assert.ok(failed.stages.additional.elapsed_ms >= 90)
    await page.goto(origin + '/projects/canvas-project?tab=dashboard')
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心', exact: true }).getByRole('button', { name: /历\s*史/ }).click()
    const history = page.getByRole('dialog', { name: '任务历史' })
    const dialog = page.getByRole('dialog', { name: '任务结果' })
    for (let i = 0; i < 2; i++) {
      await history.getByRole('button', { name: '查看结果' }).nth(1).click()
      await dialog.getByText('结构纠错', { exact: true }).waitFor()
      assert.match(await dialog.innerText(), /方案累计\s+请求 /)
      assert.match(await dialog.innerText(), /用户追加/)
      assert.match(await dialog.innerText(), /按 UTF-8 字节数估算/)
      await dialog.getByRole('button', { name: /Close|关闭/ }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await history.getByRole('button', { name: '查看结果' }).first().click()
    await dialog.getByText(/用量不可得/).first().waitFor()
    assert.equal((await calls()).model_invocations, failed.plan.requests)
  }
  if (switchModel) {
    const provider = api + '/api/v1/llm/providers/canvas-runtime-provider'
    for (let i = 0; i < 100 && (await calls()).organization_calls?.length !== 2; i++) await page.waitForTimeout(100)
    assert.equal((await calls()).organization_calls.length, 2)
    await send(provider, { base_url: 'https://alternate.invalid/v1' }, 'PATCH')
    await page.request.post(api + '/test/runtime-controls', { data: { report_mode: 'empty' } })
    await button('重试失败范围').waitFor()
    const task = Object.keys((await send(path + query)).organization_tasks)[0]
    const receipt = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(receipt.result.completed_batches, 2)
    assert.equal(receipt.result.failed_batches.length, 64)
    assert.equal(receipt.usage.stages.initial.requests, 2)
    await button('重试失败范围').click()
    await button('确认更换模型').click()
    await details.waitFor()
    const batches = (await calls()).organization_calls
    assert.equal(batches.length, 14)
    assert.notDeepEqual(batches[0], batches[2])
  } else if (operation) {
    await details.waitFor()
    await page.reload()
    const draft = await send(path + query)
    const task = Object.keys(draft.organization_tasks)[0]
    const receipt = await send(api + '/api/v1/film/tasks/' + task + '/result')
    if (operation === 'seconds') {
      assert.equal((await calls()).organization_calls.length, 2)
      assert.match(receipt.result.stop_reason, /执行时间/)
      assert.ok(receipt.usage.elapsed_ms <= 3000)
    } else if (operation === 'tools') {
      assert.equal(receipt.usage.stages.semantic.tools, 1)
      assert.equal(receipt.usage.stages.semantic.corrections, 1)
      assert.equal((await calls()).model_invocations, 5)
    } else {
      assert.equal((await calls()).model_invocations, 4)
    }
    if (operation === 'input') assert.equal(receipt.usage.stages.initial.input_tokens, 1000000)
    assert.match(receipt.result.stop_reason, /操作总预算/)
    assert.equal(receipt.result.completed_batches, operation === 'corrections' ? 0 : 1)
    assert.equal(receipt.result.failed_batches.length, operation === 'tools' ? 1 : 66 - receipt.result.completed_batches)
    assert.equal((await send(path + '/cross-scene-objects' + query)).items.length, 24)
    if (operation === 'requests') {
      await details.click()
      await button('追加额度并继续').click()
      await details.waitFor()
      let next
      for (let i = 0; i < 100; i++) {
        const tasks = (await send(path + query)).organization_tasks
        next = Object.keys(tasks).find(id => id !== task && tasks[id] === 'failed')
        if (next) break
        await page.waitForTimeout(150)
      }
      assert.ok(next)
      const continued = await send(api + '/api/v1/film/tasks/' + next + '/result')
      assert.equal(continued.usage.stages.additional.requests, 12)
      assert.equal(continued.result.reused_batches, 1)
      assert.equal((await calls()).model_invocations, 16)
      assert.equal((await calls()).note_objects.length, 2)
    }
  } else await (timeout ? checkTimeout() : checkLimits())
} finally {
  if (operation === 'seconds') await fetch(api + '/test/runtime-controls', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report_mode: 'empty' }),
  })
  await cleanup()
}
