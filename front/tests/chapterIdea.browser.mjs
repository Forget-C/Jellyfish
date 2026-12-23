import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '门后是空荡荡的走廊。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-idea-', port: 16118, apiPort: 17118,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate }, check: { has_issues: true, issues: [{
      excerpt: '夜里。', issue_type: 'fact', classification: 'ambiguity', description: '核对时刻', suggestion: '交代时间',
    }] },
  }) },
})
console.log(output)
try {
  const page = await device()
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
  const url = api + '/api/v1/text/idea/tasks'
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const generate = async (name = '再次生成') => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
    await button(name).click()
    if (await advice.inputValue() === '保留午夜') await button('保留已有决定并生成').click()
    const response = await receipt
    const data = await response.json()
    console.log(response.status(), data)
    return { id: data.data?.task_id, input: response.request().postDataJSON() }
  }
  const first = await generate('生成候选稿')
  await field('候选稿').waitFor({ timeout: 15000 })
  assert.equal(await field('候选稿').inputValue(), candidate)
  assert.equal(await field('章节原文').inputValue(), body)
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
  ])
  assert.equal((await result(first.id)).result.candidate, candidate)
  assert.equal((await send(url, first.input)).task_id, first.id)
  for (const [changes, status] of [
    [{ suggestion: '不同的意见' }, 409], [{ idea: '  ' }, 422],
    [{ chapter_id: 'existing' }, 422], [{ budget: 500 }, 422], [{ project_id: 'missing' }, 404],
  ]) assert.equal((await page.request.post(url, { data: { ...first.input, ...changes } })).status(), status)
  const updated = body + '雨停了。'
  await field('章节原文').fill(updated)
  const expected = [{ idea, draft: body, suggestion: '保留悬念' }]
  for (const suggestion of ['保留悬念', '改用对白', '']) {
    assert.equal(await advice.inputValue(), expected.at(-1).suggestion)
    await advice.fill(suggestion)
    const receipt = await generate()
    expected.push({ idea, draft: updated, suggestion })
    await field('候选稿').nth(expected.length - 1).waitFor({ timeout: 12000 })
    assert.equal((await result(receipt.id)).result.candidate, candidate)
    assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), expected)
  }
  await button('不用此稿').first().click()
  await advice.fill('不要更改前文')
  await send(controls, { pause_worker: true })
  const queued = await generate()
  await button('取消生成').click()
  await page.getByText('已取消生成', { exact: true }).first().waitFor({ timeout: 10000 })
  assert.equal((await result(queued.id)).status, 'cancelled')
  await send(controls, { pause_worker: false, fail_next: true })
  const failed = await generate()
  await page.getByText('候选稿生成失败').waitFor({ timeout: 15000 })
  assert.equal((await result(failed.id)).status, 'failed')
  expected.push({ idea, draft: updated, suggestion: '不要更改前文' })
  await send(controls, { fail_next: false })
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  await report.getByLabel('问题1处理意见').fill('保留午夜')
  const close = report.getByRole('button', { name: '关闭', exact: true }).last()
  await close.click()
  await report.waitFor({ state: 'hidden' })
  await advice.fill('')
  await page.getByRole('button', { name: /补充处理意见.*保留午夜/ }).click()
  assert.equal(await advice.inputValue(), '保留午夜')
  await button('再次生成').click()
  await button('返回编辑').click()
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 6)
  assert.ok(calls[5].includes(updated))
  await generate()
  await field('候选稿').nth(3).waitFor({ timeout: 12000 })
  await button('检查结果').click()
  assert.equal(await report.getByLabel('问题1处理意见').inputValue(), '保留午夜')
  await close.click()
  await report.waitFor({ state: 'hidden' })
  await advice.fill('')
  const settings = api + '/api/v1/llm/model-settings'
  await send(settings, { default_text_model_id: null }, 'PUT')
  await generate()
  await page.getByText('默认文本模型不可用，请检查模型设置').waitFor({ timeout: 5000 })
  assert.equal(await field('候选稿').count(), 4)
  assert.equal(await advice.inputValue(), '')
  assert.equal(await field('章节原文').inputValue(), updated)
  const final = updated + '手写结尾。'
  await field('章节原文').fill(final)
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  await button('确认创建').click()
  const response = await creation
  const chapter = (await response.json()).data
  const read = studio + '/chapters/' + chapter.id
  for (const value of [response.request().postDataJSON(), chapter, await send(read), await send(read + '/history')]) {
    const json = JSON.stringify(value)
    assert.ok(json.includes(JSON.stringify(final)))
    for (const withheld of [candidate, idea, '不要更改前文']) assert.ok(!json.includes(withheld))
  }
  await page.waitForURL(url => url.searchParams.has('edit') || url.searchParams.has('canvases'))
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /夜归 · 编辑章节/ }).click()
  assert.equal(await field('章节原文').inputValue(), final)
  assert.equal(await button('生成候选稿').count(), 0)
  assert.equal(first.input.draft_id, chapter.id)
  const replay = await send(url, first.input)
  assert.equal(replay.task_id, first.id)
  assert.equal(replay.reused, true)
  const newRequest = { ...first.input, request_id: crypto.randomUUID() }
  assert.equal((await page.request.post(url, { data: newRequest })).status(), 409)
  const received = (await send(controls)).source_calls
  assert.deepEqual(received.slice(0, 5).map(value => JSON.parse(value)), expected)
  assert.equal(received.length, 7)
  assert.deepEqual(JSON.parse(received[6]), { idea, draft: updated, suggestion: '保留午夜' })
} finally {
  await cleanup()
}
