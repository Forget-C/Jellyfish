import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '门后是空荡荡的走廊。'
const { api, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-receipts-', port: 16132, apiPort: 17132,
  env: { CANVAS_TEST_SOURCE_USAGE: JSON.stringify({ input_tokens: 177, output_tokens: 23,
    total_tokens: 200, input_token_details: { cache_read: 15 } }), CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate },
    check: { has_issues: true, issues: [{ excerpt: '林渡推开门。', issue_type: 'fact', classification: 'contradiction',
      description: '门锁未开', suggestion: '先开锁' }] },
    repair: { optimized_script_text: '夜里。\n林渡开锁推开门。手写结尾。', change_summary: '先开锁' },
  }) },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const writes = []
  let ideaRequests = 0
  page.on('request', request => {
    if (request.url().endsWith('/text/idea/tasks') && request.method() === 'POST') ideaRequests++
    if (request.url().includes('/studio/chapters') && request.method() === 'POST') writes.push(request.url())
  })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const idea = '林渡推开门，看见了十年前已经去世的父亲。'
  const body = '夜里。\n林渡推开门。'
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  assert.equal(await button('生成候选稿').count(), 0)
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('夜归')
  await field('最初创意').fill(idea)
  await field('章节原文').fill(body)
  const advice = field('本次生成建议')
  await advice.fill('保留悬念', { timeout: 3000 })
  const notice = page.getByText('每次生成都会向模型发送最初创意、当前正文和本次生成建议，可能产生费用。')
  assert.ok(await notice.isVisible())
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const inputs = new Map()
  const generate = async (name = '再次生成') => {
    await button(name).waitFor()
    assert.ok(await notice.isVisible())
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
    await button(name).click()
    const response = await receipt
    const data = await response.json()
    console.log(response.status(), data)
    assert.equal(data.data.reused, name === '核实生成回执')
    inputs.set(data.data.task_id, response.request().postDataJSON())
    return data.data.task_id
  }
  const endpoint = api + '/api/v1/text/idea/tasks'
  let original, first, receipts
  await page.route('**/text/idea/tasks', async route => {
    original = route.request().postDataJSON()
    // MySQL 下并发送达原请求。两份真实回执均不传回浏览器，由用户重开核实。
    if (process.env.CANVAS_BROWSER_DATABASE_URL) {
      receipts = JSON.parse(execFileSync(process.env.CANVAS_TEST_PYTHON || 'python3',
        ['-m', 'tests.chapter_task_race', new URL(api).port],
        { cwd: new URL('../../backend/', import.meta.url), input: JSON.stringify(original), encoding: 'utf8' }))
    } else {
      receipts = [(await (await route.fetch()).json()).data]
    }
    first = receipts[0]?.task_id
    await route.abort()
  }, { times: 1 })
  await button('生成候选稿').click()
  await page.getByText(/可能重复调用/).first().waitFor()
  if (process.env.CANVAS_BROWSER_DATABASE_URL) {
    console.log('并发回执', receipts)
    assert.deepEqual(receipts.map(r => r.reused).sort(), [false, true])
    assert.equal(receipts[1].task_id, first)
  }
  assert.ok(first)
  console.log(first, original)
  const post = data => page.request.post(endpoint, { data })
  for (const change of [{ draft: '另一稿' }, { suggestion: '' }, { draft_id: crypto.randomUUID() }]) {
    assert.equal((await post({ ...original, ...change })).status(), 409)
  }
  await page.reload()
  await page.goto(origin + '/projects/canvas-project?tab=chapters&newDraft=' + original.draft_id)
  await page.getByText(/可能重复调用/).first().waitFor({ timeout: 4000 })
  assert.equal(await field('章节原文').inputValue(), body)
  assert.equal(ideaRequests, 1, '回执未知时重开不得自动重发')
  const replay = await generate('核实生成回执')
  assert.equal(replay, first)
  await field('候选稿').waitFor()
  const recovered = await result(first)
  assert.equal(recovered.status, 'succeeded')
  const stage = recovered.usage.stages.chapter_idea
  assert.deepEqual([stage.requests, stage.input_tokens, stage.output_tokens, stage.cached_tokens, stage.unavailable],
    [1, 177, 23, 15, 0])
  const task = (await send(api + '/api/v1/film/tasks')).items.find(t => t.task_id === first)
  assert.equal(task.target_id, original.draft_id)
  assert.equal(task.source.kind, 'chapter_draft')
  assert.equal((await send(controls)).source_calls.length, 1)
  await send(controls, { fail_next: true })
  const failed = await generate()
  await page.getByText('候选稿生成失败', { exact: true }).first().waitFor()
  assert.equal((await result(failed)).status, 'failed')
  await send(controls, { fail_next: false })
  const updated = body + '手写结尾。'
  await field('章节原文').fill(updated)
  await advice.fill('切换视角')
  const invalid = { ...original, retry_of_task_id: failed, request_id: crypto.randomUUID() }
  assert.equal((await post({ ...invalid, draft: updated })).status(), 409)
  assert.equal((await post({ ...invalid, draft_id: crypto.randomUUID() })).status(), 404)
  assert.equal((await post({ ...invalid, retry_of_task_id: first })).status(), 409)
  const retry = await generate('按原输入重试')
  await field('候选稿').nth(1).waitFor()
  assert.equal((await result(retry)).retry_of_task_id, failed)
  assert.equal((await send(endpoint, inputs.get(retry))).task_id, retry)
  assert.equal((await result(retry)).usage.stages.chapter_idea.requests, 1)
  assert.equal((await post({ ...inputs.get(retry), retry_of_task_id: null })).status(), 409)
  assert.equal(await field('章节原文').inputValue(), updated)
  await button('核对候选稿').nth(1).click()
  assert.equal(await button('预览整篇替换').isEnabled(), false)
  assert.equal(await button('局部取用').isEnabled(), false)
  await button('关闭核对').click()
  const expected = Array.from({ length: 3 }, () => ({ idea, draft: body, suggestion: '保留悬念' }))
  for (const suggestion of ['切换视角', '改用对白', '']) {
    await advice.fill(suggestion)
    const id = await generate()
    await field('候选稿').nth(expected.length - 1).waitFor()
    expected.push({ idea, draft: updated, suggestion })
    assert.equal((await result(id)).result.candidate, candidate)
    assert.equal((await result(id)).usage.stages.chapter_idea.requests, 1)
    assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), expected)
  }
  assert.equal(inputs.size, 6)
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  await report.getByLabel('问题1处理意见').fill('先开锁')
  const path = api + '/api/v1/text/optimization/tasks'
  const response = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  await button('生成修复建议').click()
  const accepted = await response
  const repair = accepted.request().postDataJSON()
  const repairId = (await accepted.json()).data.task_id
  console.log('repair', repairId)
  assert.equal(await report.getByLabel('修改后').textContent(), '夜里。\n林渡开锁推开门。手写结尾。')
  assert.equal((await send(path, repair)).task_id, repairId)
  for (const change of [{ excerpt: '手写结尾。' }, { instruction: '不要开锁' }]) {
    const data = structuredClone(repair)
    Object.assign(data.consistency.issues[0], change)
    assert.equal((await page.request.post(path, { data })).status(), 409)
  }
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 8)
  assert.ok(calls[7].includes('先开锁') && calls[7].includes(updated))
  assert.equal(writes.length, 0)
  await send(api + '/api/v1/studio/chapters', { id: original.draft_id, project_id: original.project_id, index: 47, title: '夜归' })
  assert.equal((await send(endpoint, original)).task_id, first)
  assert.equal((await send(endpoint, inputs.get(retry))).task_id, retry)
  assert.equal((await post({ ...original, request_id: crypto.randomUUID() })).status(), 409)
  assert.equal((await send(controls)).source_calls.length, 8)
  console.log('verified', calls.length)
} finally {
  await cleanup()
}
