import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const timeout = process.env.CANVAS_TEST_REPAIR_TIMEOUT
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-organize-recovery-', port: timeout ? 5638 : 5626, apiPort: timeout ? 9638 : 9626,
  env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device()
  const project = 'canvas-project'
  const id = crypto.randomUUID()
  const path = studio + '/chapters/partial/storyboard-drafts/' + id
  const query = '?project_id=' + project
  const { send } = storyboardRequests(page)
  const calls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
  const chain = ['北客', '东客', '桥客', '南客', '西客']
  const extras = [['学徒', '小工', '外卖员'], ['工人'], [], ['老张'], ['张师傅']]
  const sources = {}
  const texts = chain.map((name, i) => {
    const actor = (name, excerpt) => ({ kind: 'character', name, excerpt, description: '' })
    const actors = [actor(name, name + '交接包裹。'), ...extras[i].map(person =>
      actor(person, person + (i < 2 ? '佩戴同一枚银章。' : '左手金表。')))]
    const text = '甲组。' + actors.map(obj => obj.excerpt).join('')
    sources[text] = actors
    return text
  })
  const setup = await page.request.post(api + '/test/runtime-controls', {
    data: { organization_sources: sources, hold_organization: true },
  })
  assert.ok(setup.ok())
  const raw = texts.join('')
  await send(studio + '/chapters', { id: 'partial', project_id: project, title: '交接', index: 0, raw_text: raw })
  const scenes = texts.map((text, i) => {
    const start = raw.indexOf(text)
    return { id: 'abcde'[i], title: '地点' + i, span: { start, end: start + text.length } }
  })
  await send(path + query, { revision: 0, stage: 'configure', scenes,
    source_version: createHash('sha256').update(raw).digest('hex') }, 'PUT')
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=dashboard')
  await button('画布').click()
  await page.getByRole('region', { name: '创建中' }).getByText('配置分镜').click()
  assert.equal((await calls()).model_invocations || 0, 0)
  await button('批量提取对象').click()
  await button('提取所选（5 场）').click()
  await page.getByRole('article', { name: '北客 · 待确认' }).waitFor()
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    assert.fail('后台整理未到预期阶段')
  }
  await until(async () => (await calls()).organization_calls?.length === 1)
  const state = await send(path + query)
  const task = Object.keys(state.organization_tasks)[0]
  await page.reload()
  await button('取消整理').click({ timeout: 4000 })
  const control = async data => assert.ok((await page.request.post(api + '/test/runtime-controls', { data })).ok())
  await control({ hold_organization: false })
  await page.getByText('整理已取消').waitFor()
  await page.reload()
  await page.getByText('整理已取消').waitFor()
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/status')).status, 'cancelled')
  const objects = async () => (await send(path + '/cross-scene-objects' + query)).items
  const items = await objects()
  assert.equal(items.length, 11)
  assert.equal(new Set(items.map(row => row.story_id || row.candidate.id)).size, 11)
  assert.equal((await calls()).organization_calls.length, 1)
  await control({ report_mode: 'hold-repair', inspect_budget: true })
  const review = await send(path + '/cross-scene-objects' + query)
  const request = { revision: review.revision, request_id: crypto.randomUUID(),
    members: Object.fromEntries(items.map(item => [item.candidate.id, item.task_id])) }
  const organize = path + '/object-organization'
  await send(organize + query, request)
  await send(organize + query, request)
  await until(async () => (await calls()).repairs?.length === 1)
  const pending = Object.keys((await send(path + query)).organization_tasks).find(id => id !== task)
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  if (timeout) {
    try {
      for (let i = 0; i < 320 && (await result(pending)).status === 'running'; i++) await page.waitForTimeout(1000)
      const receipt = await result(pending)
      assert.equal(receipt.status, 'succeeded', receipt.error)
      const stopped = receipt.result
      assert.equal(stopped.pending_request, true)
      assert.equal(stopped.completed_batches, 1)
      assert.equal(stopped.failed_batches.length, 1)
      await page.reload()
      await button('整理达到限额').click({ timeout: 5000 })
      await page.getByRole('dialog').getByText(/重复计费/).waitFor({ timeout: 4000 })
      assert.equal((await calls()).repairs.length, 1)
      assert.equal((await calls()).organization_calls.length, 2)
      await button('结束本次处理').click()
    } finally {
      await control({ report_mode: 'empty' })
    }
  } else {
    await control({ restart_worker: true })
    await until(async () => (await calls()).restarts === 1)
    await control({ report_mode: 'empty' })
    await page.reload()
    assert.match((await result(pending)).error, /重复计费/)
    assert.equal((await calls()).organization_calls.length, 2)
    await page.getByText(/整理结果未核实，重试可能重复计费/).waitFor({ timeout: 4000 })
    await button('重试失败范围').click()
    await send(organize + '/' + pending + '/retry' + query, {})
    await until(async () => (await calls()).repairs.length === 2)
    await until(async () => new Set((await objects()).map(row => row.story_id || row.candidate.id)).size < 10)
    const final = await calls()
    assert.equal(final.organization_calls.length, 2)
    assert.deepEqual(final.repairs[1], final.repairs[0])
    assert.match(final.budget_calls.at(-1), /模型请求 2\/12/)
    await control({ report_mode: 'fail-repair' })
    const current = await send(path + '/cross-scene-objects' + query)
    const again = await send(organize + query, { ...request, revision: current.revision, request_id: crypto.randomUUID() })
    const retryable = Object.keys(again.organization_tasks)[0]
    await until(async () => (await result(retryable)).status === 'succeeded')
    const receipt = await result(retryable)
    const omitted = items.find(row => row.candidate.name === '外卖员')
    assert.ok(receipt.result.failed_batches?.flat().includes(omitted.candidate.id))
    await control({ report_mode: 'empty' })
    await send(organize + '/' + retryable + '/retry' + query, {})
    await until(async () => (await calls()).organization_calls.length === 4)
    const retried = (await calls()).organization_calls.at(-1).organization_members
    assert.ok(retried.length < items.length)
    assert.ok(retried.some(row => row.id === omitted.candidate.id))
  }
} finally {
  await cleanup()
}
