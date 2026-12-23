import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const candidate = '门后是空荡荡的走廊。'
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-tasks-', port: 19664, apiPort: 18664,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_SOURCE_USAGE: JSON.stringify({ input_tokens: 177, output_tokens: 23,
    total_tokens: 200, input_token_details: { cache_read: 15 } }), CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    idea: { candidate },
    check: { has_issues: true, issues: [{ excerpt: '林渡推开门。', issue_type: 'fact', classification: 'contradiction', description: '门锁未开', suggestion: '先开锁' }] },
    repair: { optimized_script_text: '夜里。\n林渡开锁推开门。', change_summary: '先开锁' },
    simplify: { simplified_script_text: '林渡夜里推门。', simplification_summary: '省略重复' },
  }) },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const writes = []
  page.on('request', request => {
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
  const result = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const requests = new Map()
  const generate = async (name = '再次生成') => {
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/idea/tasks') && r.request().method() === 'POST')
    await button(name).click()
    const response = await receipt
    const data = await response.json()
    requests.set(data.data.task_id, response.request())
    console.log(response.status(), data)
    return data.data.task_id
  }
  await send(controls, { pause_worker: true })
  const first = await generate('生成候选稿')
  const pending = await send(api + '/api/v1/film/tasks/' + first + '/status')
  assert.equal(pending.status, 'queued')
  assert.equal(pending.task_id, first)
  const raw = field('章节原文')
  await raw.focus()
  await page.keyboard.press('ControlOrMeta+a')
  const position = () => raw.evaluate(input => [
    document.activeElement === input, input.selectionStart, input.selectionEnd, input.scrollTop,
    // 候选区展开时外层会补偿滚动，核对正文在屏幕上的实际位置。
    Math.round(input.getBoundingClientRect().top),
  ])
  const before = await position()
  assert.deepEqual(before.slice(0, 3), [true, 0, body.length])
  await send(controls, { pause_worker: false })
  await field('候选稿').waitFor({ timeout: 15000 })
  assert.deepEqual(await position(), before)
  assert.equal(await field('候选稿').inputValue(), candidate)
  assert.equal(await field('章节原文').inputValue(), body)
  assert.deepEqual((await send(controls)).source_calls.map(value => JSON.parse(value)), [
    { idea, draft: body, suggestion: '保留悬念' },
  ])
  assert.equal((await result(first)).result.candidate, candidate)
  assert.equal((await result(first)).usage?.stages.chapter_idea.requests, 1)
  await page.reload()
  const tasks = async () => (await send(api + '/api/v1/film/tasks')).items
  const draft = (await tasks()).find(t => t.task_id === first).target_id
  await button('任务中心').click()
  await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
  const history = page.getByRole('dialog', { name: '任务历史' })
  await history.getByRole('row').filter({ hasText: '候选' }).getByText('查看', { exact: true }).click({ timeout: 4000 })
  await field('候选稿').waitFor({ timeout: 4000 })
  assert.equal(await field('章节原文').inputValue(), body)
  const run = async (action, path) => {
    const blocker = { 'consistency-check': '原文一致性检查', optimization: '修复建议生成' }[path]
    if (blocker) await send(controls, { pause_worker: true })
    const receipt = page.waitForResponse(r => r.url().endsWith('/text/' + path + '/tasks') && r.request().method() === 'POST')
    await button(action).click()
    const response = await receipt
    const { data } = await response.json()
    requests.set(data.task_id, response.request())
    console.log(action, data)
    const task = (await tasks()).find(t => t.task_id === data.task_id)
    assert.equal(task.project_id, 'canvas-project')
    assert.equal(task.target_id, draft)
    assert.equal(task.source.kind, 'chapter_draft')
    if (blocker) {
      assert.equal(task.status, 'queued')
      await page.getByText('请等待' + blocker + '结束或取消后创建', { exact: true }).waitFor()
      const rejected = await page.request.post(studio + '/chapters', { data: {
        id: draft, project_id: task.project_id, index: 99, title: '夜归', raw_text: body,
      } })
      assert.equal(rejected.status(), 409)
      assert.ok((await rejected.text()).includes(blocker))
      await send(controls, { pause_worker: false })
    }
    return data.task_id
  }
  const check = await run('原文一致性检查', 'consistency-check')
  await button('检查结果').click()
  assert.equal((await result(check)).result.issues[0].excerpt, '林渡推开门。')
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  const repair = await run('生成修复建议', 'optimization')
  assert.equal(await report.getByLabel('修改后').textContent(), '夜里。\n林渡开锁推开门。')
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  await report.waitFor({ state: 'hidden' })
  const simplify = await run('智能精简', 'simplification')
  await button('精简结果').click()
  assert.equal(await field('精简内容').inputValue(), '林渡夜里推门。')
  assert.equal((await result(simplify)).result.simplified_script_text, '林渡夜里推门。')
  assert.equal((await result(repair)).result.optimized_script_text, '夜里。\n林渡开锁推开门。')
  const list = origin + '/projects/canvas-project?tab=chapters'
  const revisit = async id => {
    const task = (await tasks()).find(t => t.task_id === id)
    await page.goto(list)
    await button('任务中心').click()
    await page.getByRole('dialog', { name: '任务中心' }).getByRole('button', { name: /历\s*史/ }).click()
    await history.locator('[data-row-key="' + task.task_id + '"]')
      .getByText('查看', { exact: true }).click()
    await page.waitForURL(url => url.searchParams.get('sourceTask') === id)
    await field('章节原文').waitFor()
  }
  await revisit(repair)
  assert.equal(await report.getByLabel('修改后').textContent({ timeout: 4000 }), '夜里。\n林渡开锁推开门。')
  await revisit(check)
  await report.getByRole('combobox', { name: '问题1性质' }).waitFor({ timeout: 4000 })
  await revisit(simplify)
  assert.equal(await field('精简内容').inputValue({ timeout: 4000 }), '林渡夜里推门。')
  const version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('hex')
  assert.equal((await result(simplify)).metadata.source_version, version)
  const checked = (await result(check)).result
  assert.equal(checked.source_version, version)
  const repairInput = requests.get(repair).postDataJSON()
  assert.equal(repairInput.check_task_id, check)
  assert.equal(repairInput.consistency.issues[0].excerpt, '林渡推开门。')
  assert.equal(repairInput.consistency.issues[0].resolution, 'repair')
  assert.equal((await result(repair)).result.source_text, body)
  for (const key of ['review_version', 'policy_version', 'explanation_version']) {
    assert.ok(checked[key])
    assert.equal(repairInput.consistency[key], checked[key])
    assert.equal((await result(repair)).result[key], checked[key])
  }
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 4)
  for (const prompt of calls.slice(1)) assert.ok(prompt.includes(body))
  await page.goto(list)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('radio', { name: '从创意开始' }).check()
  await field('章节名称').fill('夜归')
  await field('最初创意').fill('同名的另一稿')
  const other = '窗户被风吹开。'
  await field('章节原文').fill(other)
  const second = await generate('生成候选稿')
  const namesake = (await tasks()).find(t => t.task_id === second)
  assert.notEqual(namesake.target_id, draft)
  await page.reload()
  await revisit(second)
  assert.equal(await field('章节原文').inputValue(), other)
  await field('候选稿').waitFor({ timeout: 5000 })
  await revisit(first)
  await page.getByText('指定任务的候选稿').waitFor()
  assert.equal(await field('章节原文').inputValue(), body)
  // 同名新稿不能接收另一人的任务链接，也不能作为无权目标的回退定位。
  const originalLink = page.url()
  await send(controls, { subject: ['default', 'other'] })
  await page.goto(list)
  await button(/新建章节/).click()
  await field('章节名称').fill('夜归')
  await raw.fill('另一人的夜归')
  await page.getByText(/已暂存到本浏览器/).waitFor()
  assert.equal((await page.request.get(api + '/api/v1/film/tasks/' + first + '/result')).status(), 404)
  await page.goto(originalLink)
  await page.getByText('任务不可用或不属于当前稿，请返回章节列表').waitFor()
  assert.equal(await raw.count(), 0)
  await button('返回章节列表').click()
  await raw.waitFor({ state: 'hidden' })
  await button(/新建章节/).click()
  await button('续写 · 夜归').click()
  assert.equal(await raw.inputValue(), '另一人的夜归')
  assert.equal(await field('候选稿').count(), 0)
  await send(controls, { subject: ['default', 'admin'] })
  await page.goto(originalLink)
  await page.getByText('指定任务的候选稿').waitFor()
  assert.equal(await raw.inputValue(), body)
  await send(controls, { pause_worker: true })
  const { task_id: queued } = await send(api + '/api/v1/text/simplification/tasks', {
    project_id: 'canvas-project', draft_id: draft, request_id: crypto.randomUUID(), script_text: body,
  })
  assert.equal((await result(queued)).status, 'queued')
  const creation = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  await button('确认创建').click()
  const chapter = (await (await creation).json()).data
  assert.equal((await send(studio + '/chapters/' + chapter.id)).raw_text, body)
  assert.equal((await result(queued)).status, 'queued')
  const owned = (await tasks()).filter(t => [check, repair, simplify, queued].includes(t.task_id))
  assert.equal(owned.length, 4)
  for (const task of owned) {
    assert.equal(task.source.kind, 'chapter_draft')
    assert.equal(task.target_id, draft)
  }
  await send(controls, { pause_worker: false })
  const deadline = Date.now() + 15000
  while ((await result(queued)).status !== 'succeeded') {
    assert.ok(Date.now() < deadline)
    await page.waitForTimeout(100)
  }
  assert.equal((await result(queued)).metadata.draft_id, draft)
  assert.equal((await send(studio + '/chapters/' + chapter.id)).condensed_text, chapter.condensed_text)
  await page.goto(list)
  await button(/夜归 · 编辑章节/).click()
  await field('章节原文').waitFor()
  assert.equal(await page.getByText('上次检查').count(), 0)
  const accepted = page.waitForResponse(r => r.url().endsWith('/text/consistency-check/tasks') && r.request().method() === 'POST')
  await button('原文一致性检查').click()
  const formal = (await (await accepted).json()).data.task_id
  console.log('正式检查', formal)
  await page.reload()
  await button('检查结果').waitFor()
  await page.getByText(/上次检查/).waitFor()
  assert.equal((await result(formal)).metadata.chapter_id, chapter.id)
  await button('故事理解').press('Enter')
  assert.equal(await button('故事理解').getAttribute('aria-pressed'), 'true')
  await revisit(formal)
  await report.getByRole('combobox', { name: '问题1性质' }).waitFor()
  assert.equal((await send(controls)).source_calls.length, 7)
  for (const id of [first, check, repair, simplify, second, formal]) {
    const value = await result(id)
    assert.equal(value.task_id, id)
    assert.equal(value.status, 'succeeded')
    const usage = value.usage.stages[value.operation_key]
    assert.deepEqual([usage.requests, usage.input_tokens, usage.output_tokens, usage.cached_tokens, usage.unavailable],
      [1, 177, 23, 15, 0])
    assert.equal(value.usage.plan.requests, 1)
    console.log('回执', id, value.operation_key, usage)
  }
  const target = page.url()
  await page.goto(target + '&sourceIssue=1')
  await report.getByRole('combobox', { name: '问题1性质' }).waitFor()
  await report.getByText('林渡推开门。', { exact: true }).waitFor({ timeout: 3000 })
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  await report.waitFor({ state: 'hidden' })
  assert.equal(await button('编辑原文').getAttribute('aria-pressed'), 'true')
  await page.goto(target + '&sourceIssue=2')
  await page.getByText('指定问题已失效，请返回章节列表').waitFor({ timeout: 3000 })
  await button('返回').press('Enter')
  await button(/夜归 · 编辑章节/).waitFor()
  assert.equal((await result(formal)).result.source_version, version)
  // 创建后重新核对原任务的受理依据，公开结果不能代替已清除的本机稿。
  const archive = await send(studio + '/chapters/' + chapter.id + '/history')
  for (const id of [first, check, repair, simplify]) {
    const request = requests.get(id)
    const input = request.postDataJSON()
    const receipt = await result(id)
    assert.equal(receipt.metadata.draft_id, draft)
    assert.equal(receipt.metadata.project_id, 'canvas-project')
    const replay = await send(request.url(), input)
    assert.equal(replay.task_id, id)
    assert.equal(replay.reused, true)
    const changed = id === first ? { suggestion: '改写结尾' } : id === repair
      ? { consistency: { ...input.consistency, issues: input.consistency.issues.map(item => ({ ...item, instruction: '另一个意见' })) } }
      : { script_text: '另一稿' }
    const rejected = await page.request.post(request.url(), { data: { ...input, ...changed } })
    assert.equal(rejected.status(), 409)
    assert.deepEqual((await result(id)).result, receipt.result)
  }
  assert.deepEqual(await send(studio + '/chapters/' + chapter.id + '/history'), archive)
  assert.equal((await send(controls)).source_calls.length, 7)
  const selection = list + '&edit=' + chapter.id + '&sourceVersion=' + version + '&sourceStart=4&sourceEnd=9'
  await page.goto(selection)
  await page.waitForFunction(() => {
    const input = document.activeElement
    return input instanceof HTMLTextAreaElement && input.value.slice(input.selectionStart, input.selectionEnd) === '林渡推开门'
  }, null, { timeout: 4000 })
  await page.goto(selection.replace(version, 'old'))
  await page.getByText('原文已变更或选段无效，请返回章节列表').waitFor({ timeout: 4000 })
  assert.equal(writes.length, 1)
  await page.goto(list + '&newDraft=' + draft + '&sourceTask=' + first)
  await page.getByText('本机找不到原新建稿，可能已创建或清除').waitFor()
  assert.equal(await field('章节原文').count(), 0)
  await button('返回章节列表').click()
  await revisit(second)
  await send(controls, { fail_next: true })
  const failed = await generate()
  await page.getByText('候选稿生成失败', { exact: true }).first().waitFor()
  assert.equal((await result(failed)).status, 'failed')
  assert.equal((await result(failed)).usage.stages.chapter_idea.unavailable, 1)
  await send(controls, { fail_next: false })
  await revisit(failed)
  assert.equal(await field('章节原文').inputValue(), other)
  await page.getByText('候选稿生成失败', { exact: true }).first().waitFor({ timeout: 3000 })
  assert.equal((await send(controls)).source_calls.length, 8)
  const deepLink = page.url()
  const alternate = await device()
  await alternate.goto(deepLink)
  await alternate.getByText('本机没有这份新建稿，请在原设备核对').waitFor()
  assert.equal(await alternate.getByRole('textbox', { name: '章节原文' }).count(), 0)
  await button('放弃草稿').click()
  await button('放弃修改并继续').click()
  await field('章节原文').waitFor({ state: 'hidden' })
  await page.goto(deepLink)
  await page.getByText('本机已放弃这份新建稿').waitFor()
  assert.equal(await field('章节原文').count(), 0)
  assert.equal((await send(controls)).source_calls.length, 8)
  for (const target of [{ draft_id: draft }, { project_id: 'canvas-project' },
    { project_id: 'canvas-project', draft_id: draft, chapter_id: chapter.id }]) {
    const invalid = await page.request.post(api + '/api/v1/text/consistency-check/tasks', { data: {
      ...target, script_text: body, request_id: crypto.randomUUID(),
    } })
    assert.equal(invalid.status(), 422)
  }
} finally {
  await cleanup()
}
