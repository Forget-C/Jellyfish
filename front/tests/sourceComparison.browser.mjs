import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const cancel = process.argv.includes('--cancel-repair')
const interrupted = cancel || process.argv.includes('--truncated')
const incomplete = process.argv.includes('--incomplete')
const large = process.argv.includes('--large-rejection')
const outside = large || process.argv.includes('--outside')
const long = '雨落在窗上。'.repeat(300)
const first = '旧站。灯已坏却发光。\n弃用车票。\n别走。\n' + long + '天亮了。'
const last = '他走到另一侧。'
const source = ['李哥好。', '', first, '站台。', '别走。', last, '她沉默。'].join('\n')
const repaired = source.replace('旧站', '新站').replace('却', '不再').replace('弃用车票。\n', '')
  .replace('天亮了。', '天亮。\n汽笛响。').replace(last, '他走到车尾。')
  .replace('她沉默。', large ? '她开口。' + '风'.repeat(600) : outside ? '她开口。' : '她沉默。')
const issues = [first, last, '李哥好。', '她沉默。'].map((excerpt, i) => ({
  excerpt, issue_type: 'fact', classification: ['contradiction', 'ambiguity', 'optional', 'optional'][i],
  description: '核实' + excerpt, suggestion: '核实原意',
}))
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'source-review-', port: Number(process.env.SOURCE_REVIEW_PORT || 4933), apiPort: Number(process.env.SOURCE_REVIEW_API_PORT || 8933),
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues }, repair: incomplete ? { change_summary: '不可展示原始输出' } : { optimized_script_text: repaired, change_summary: '修正两处' },
  }) },
})
console.log(output)
async function check(creating = false) {
  const page = await device({ hasTouch: outside, viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  if (!creating) await send(studio + '/chapters', { id: 'review', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  const chapter = studio + '/chapters/review'
  const history = await send(chapter + '/history')
  const original = (await send(chapter)).raw_text
  const chapters = studio + '/chapters?project_id=canvas-project'
  const count = (await send(chapters)).pagination.total
  const raw = page.getByLabel('章节原文', { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  if (creating) {
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: '已有章节内容' }).check()
    await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('灯下')
    await raw.fill(source)
    await raw.selectText()
    await button('选段添加解释').click()
    await page.getByRole('textbox', { name: '解释1内容' }).fill('场景在车外')
    await button('确认此解释').click()
  } else await page.getByRole('button', { name: /灯下 · 编辑章节/ }).click()
  if (process.argv.includes("--layouts")) {
    let index = 0
    return (await import("./differenceLayouts.mjs")).sourceLayouts(page, output, source, repaired, async () => {
      const id = "review-" + ++index
      await send(studio + "/chapters", { id, project_id: "canvas-project", index, title: "灯下" + index, raw_text: source })
      return origin + "/projects/canvas-project?tab=chapters&edit=" + id
    })
  }
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  for (const [i, label] of ['原文异常，需要修复', '原文异常，需要修复', '正常表述，需要解释', '暂不确定'].entries()) {
    await report.getByRole('combobox', { name: '问题' + (i + 1) + '性质' }).click()
    await page.locator('.ant-select-dropdown:visible:not(.ant-slide-up-leave)').getByText(label, { exact: true }).last().click()
    await page.locator(".ant-select-dropdown:visible").first().waitFor({ state: "hidden" })
  }
  const intent = report.getByLabel('问题2处理意见')
  await intent.fill('指车尾')
  await report.getByLabel('问题3处理意见').fill('沿用称呼')
  const drafts = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('jellyfish:chapter:')))
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  if (interrupted) await send(controls, { report_mode: 'hold-repair' })
  await button('生成修复建议').click()
  const response = await receipt
  const task = (await response.json()).data.task_id
  const submitted = response.request().postDataJSON()
  assert.equal(submitted.script_text, source)
  const preview = report.getByRole('region', { name: '灯下 · 原文异常修复预览' })
  if (interrupted) {
    const calls = creating ? 4 : 2
    const base = api + '/api/v1/film/tasks/' + task
    const deadline = Date.now() + 15000
    while ((await send(controls)).source_calls.length < calls && Date.now() < deadline) await page.waitForTimeout(50)
    assert.ok((await send(controls)).source_calls.at(-1).includes('指车尾'))
    assert.equal((await send(base + '/status')).status, 'running')
    const publicReads = async () => {
      for (const url of [base + '/status', base + '/result', api + '/api/v1/film/tasks']) {
        const body = JSON.stringify(await send(url))
        assert.ok(body.includes(task))
        assert.doesNotMatch(body, /李哥好|他走到车尾|修正两处|Traceback|指车尾/)
        assert.ok(!body.includes(submitted.request_id))
      }
    }
    await publicReads()
    if (cancel) await send(base + '/cancel', {})
    await send(controls, { report_mode: 'truncate-repair' })
    const events = await page.request.get(base + '/events?cursor=0')
    assert.ok(events.ok())
    assert.doesNotMatch(await events.text(), /李哥好|他走到车尾|修正两处|text_delta|Traceback/)
    await publicReads()
    const result = await send(base + '/result')
    console.log(task, result.status, result.usage)
    assert.equal(result.status, cancel ? 'cancelled' : 'failed')
    if (!cancel) assert.match(result.error, /无法读取完整修复稿/)
    assert.ok(!result.result && !result.partial_result)
    assert.equal(await preview.count(), 0)
    assert.equal(await intent.inputValue(), '指车尾')
    assert.equal(await raw.inputValue(), source)
    assert.equal((await send(chapter)).raw_text, original)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(controls)).source_calls.length, calls)
    return
  }
  if (incomplete) {
    await page.getByText(/任务处理失败/).first().waitFor()
    const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(failed.status, 'failed')
    assert.ok(!JSON.stringify(failed).includes('不可展示原始输出'))
    assert.equal(await preview.count(), 0)
    assert.equal((await send(chapter)).raw_text, source)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(controls)).source_calls.length, 2)
    return
  }
  await preview.waitFor({ timeout: 15000 })
  const before = await drafts()
  if (outside) assert.ok(!JSON.stringify(before).includes("她开口。"))
  const verify = async () => {
    assert.equal(await preview.getByLabel('修改前').textContent(), source)
    assert.equal(await preview.getByLabel('修改后').textContent(), repaired)
    assert.equal(await page.getByLabel('章节原文', { exact: true }).inputValue(), source)
  }
  if (outside) {
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded')
    assert.deepEqual(result.result, { rejection_reason: 'outside_selection', applicable: false })
    const url = api + '/api/v1/text/optimization/tasks/' + task + '/rejection'
    const params = { project_id: 'canvas-project', ...(creating ? { draft_id: submitted.draft_id } : { chapter_id: 'review' }) }
    const headers = { 'request-id': submitted.request_id }
    for (const options of [
      { params, headers: { 'request-id': 'wrong' } },
      { params: { ...params, chapter_id: 'other' }, headers },
      { params: { ...params, project_id: 'other' }, headers },
    ]) assert.equal((await page.request.get(url, options)).status(), 404)
    const comparison = (await (await page.request.get(url, { params, headers })).json()).data
    assert.equal(comparison.source_text, submitted.script_text)
    assert.equal(comparison.rejected_text, repaired)
    assert.equal(comparison.applicable, false)
    await verify()
    await report.getByText(/修改超出所选范围，整份建议未应用且不可应用/).waitFor()
    assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 0)
  }
  if (large) {
    await preview.getByText('无法可靠定位变化，请对照两侧全文').waitFor()
    assert.equal(await preview.locator('mark').count(), 0)
    assert.equal((await send(controls)).source_calls.length, creating ? 4 : 2)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    return
  }
  const next = preview.getByRole('button', { name: '下一处' })
  await next.waitFor({ timeout: 3000 })
  const left = preview.getByLabel("修改前")
  const right = preview.getByLabel("修改后")
  const stops = await left.locator("mark").count()
  assert.ok(stops >= 6)
  assert.ok((await left.locator("mark").allTextContents()).includes("弃用车票。\n"))
  assert.ok((await right.locator("mark").allTextContents()).includes("汽笛响。\n"))
  for (let i = 1; i < stops - Number(outside); i++) await next.press("Enter")
  assert.ok(await next.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"))
  for (const [pane, word] of [[left, "另一侧"], [right, "车尾"]]) {
    const mark = pane.locator("mark[aria-current=true]")
    assert.equal(await mark.textContent(), word)
    assert.ok(await mark.evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom))
    const scrollEnd = pane.evaluate(el => new Promise(resolve =>
      el.addEventListener('scrollend', () => resolve(true), { once: true })))
    await pane.press("PageUp")
    await scrollEnd
  }
  if (outside) {
    assert.match(await preview.getByRole('status').innerText(), /选中范围内/)
    await next.press('Enter')
    assert.match(await preview.getByRole('status').innerText(), /越界：修改了未选中的内容/)
    assert.equal(await right.locator('mark[aria-current=true]').textContent(), '开口')
  }
  await preview.getByRole("button", { name: "上一处" }).press("Enter")
  await verify()
  const position = await right.evaluate(el => el.scrollTop)
  const selected = await right.locator('mark[aria-current=true]').textContent()
  await button('返回报告').press('Enter')
  assert.equal(await intent.inputValue(), '指车尾')
  if (outside) {
    assert.ok(await report.evaluate(el => el.contains(document.activeElement)))
    await report.getByText(/修改超出所选范围，整份建议未应用且不可应用/).waitFor()
  }
  await button('查看修复预览').click()
  assert.equal(await right.locator('mark[aria-current=true]').textContent(), selected)
  assert.equal(await right.evaluate(el => el.scrollTop), position)
  await report.getByRole('button', { name: '关闭', exact: true }).last().press('Enter')
  await report.waitFor({ state: 'hidden' })
  await button('检查结果').click()
  await verify()
  assert.equal((await send(studio + '/chapters/review?project_id=canvas-project')).raw_text, original)
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, creating ? 4 : 2)
  assert.ok(calls.every(text => text.includes(source)))
  const received = JSON.parse(calls.at(-1).split('## 一致性检查结果\n')[1].split('\n\n## 原文剧本')[0])
  assert.deepEqual(received.issues.map(i => [i.excerpt, i.instruction]), [[first, ''], [last, '指车尾']])
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    // 重新打开时弹窗祖先仍在按原按钮位置缩放，等进入动画结束再测实际布局。
    await page.waitForFunction(() => !document.querySelector('.ant-zoom-enter, .ant-zoom-appear, .ant-zoom-leave'))
    await preview.getByLabel('修改后').scrollIntoViewIfNeeded()
    const left = await preview.getByLabel('修改前').boundingBox()
    const right = await preview.getByLabel('修改后').boundingBox()
    if (outside && width === 375) {
      await next.tap()
      assert.equal(await preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent(), '开口')
      await preview.getByLabel('修改前').tap()
      await preview.getByLabel('修改后').tap()
      assert.equal(await preview.getByLabel('修改前').locator('mark[aria-current=true]').textContent(), '沉默')
      await preview.getByRole('button', { name: '上一处' }).tap()
      await button('返回报告').tap()
      assert.equal(await intent.inputValue(), '指车尾')
      await button('查看修复预览').tap()
      assert.equal(await preview.getByLabel('修改后').locator('mark[aria-current=true]').textContent(), '车尾')
    }
    assert.equal(right.y > left.y + 20, width === 375)
    assert.ok(right.x + right.width <= width, JSON.stringify({ width, left, right }))
  }
  if (outside) {
    await report.getByRole('button', { name: '关闭', exact: true }).last().click()
    await report.waitFor({ state: 'hidden' })
    assert.deepEqual(await drafts(), before)
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(chapters)).pagination.total, count)
    if (creating) {
      assert.equal((await send(controls)).source_calls.length, 4)
      return
    }
    const manual = source + '手写续稿。'
    await page.getByLabel('章节原文', { exact: true }).fill(manual)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    assert.equal((await send(chapter)).raw_text, manual)
    assert.deepEqual((await send(chapter + '/history')).map(item => item.raw_text), [manual, source])
    assert.equal((await send(controls)).source_calls.length, 2)
    return
  }
  assert.equal((await send(chapters)).pagination.total, count)
  const repair = await send(api + '/api/v1/film/tasks/' + task + '/result')
  assert.equal(repair.operation_key, 'script_optimize')
  assert.equal(repair.result.source_text, source)
  assert.equal(repair.result.optimized_script_text, repaired)
  assert.equal(creating ? repair.metadata.draft_id : repair.metadata.chapter_id, creating ? submitted.draft_id : 'review')
  assert.equal(await report.getByRole('button', { name: /应用/ }).count(), 1)
  const reads = []
  page.on('request', request => {
    if (request.url().endsWith('/film/tasks/' + task + '/result')) reads.push(request)
  })
  await button('应用修复稿').dblclick()
  await report.waitFor({ state: 'hidden' })
  assert.equal(reads.length, 1)
  assert.equal(await raw.inputValue(), repaired)
  assert.equal((await send(chapter)).raw_text, original)
  assert.deepEqual(await send(chapter + '/history'), history)
  assert.equal((await send(chapters)).pagination.total, count)
  if (creating) await button(/待复核.*场景在车外/).waitFor({ timeout: 3000 })
  await raw.press('ControlOrMeta+z')
  assert.ok(await raw.inputValue() === source, '撤销应还原冻结原文')
  await raw.press('ControlOrMeta+Shift+z')
  assert.equal(await raw.inputValue(), repaired)
  await page.reload()
  if (creating) {
    await button(/新建章节/).click()
    await button(/续写 · 灯下/).click()
  }
  assert.equal(await raw.inputValue(), repaired)
  const final = repaired + '手写续稿。'
  await raw.fill(final)
  if (creating) {
    const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    const id = (await (await created).json()).data.id
    assert.equal((await send(studio + '/chapters/' + id)).raw_text, final)
    return
  }
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(chapter)).raw_text, final)
  assert.deepEqual((await send(chapter + '/history')).map(item => item.raw_text), [final, source])
  await page.goto(origin + '/tests/sourceComparison.html')
  for (const label of ['无可比较内容', '加载中', '加载失败', '两侧内容相同']) {
    await page.getByText(label, { exact: true }).waitFor()
  }
  const draft = page.getByLabel('新稿').last()
  assert.equal(await draft.isEditable(), false)
  await draft.press('Control+End')
  assert.equal(await draft.inputValue(), '甲\n\n丙')
  assert.deepEqual(await page.getByRole("button").allTextContents(), ["上一处", "下一处"])
  assert.equal(await page.getByLabel("返回稿").textContent(), "李哥好。\n她开口。")
  assert.equal(await page.getByLabel("返回稿").locator("mark").textContent(), "开口")
  assert.equal(await page.getByLabel("旧篇").textContent(), "甲".repeat(600))
  assert.equal(await page.getByLabel("新篇").textContent(), "乙".repeat(600))
}
try {
  await check()
  if (!incomplete && !process.argv.includes('--layouts')) await check(true)
} finally {
  await cleanup()
}
