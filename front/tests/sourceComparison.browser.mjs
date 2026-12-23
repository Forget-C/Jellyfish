import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const incomplete = process.argv.includes('--incomplete')
const outside = process.argv.includes('--outside')
const long = '雨落在窗上。'.repeat(300)
const first = '旧站。灯已坏却发光。\n弃用车票。\n别走。\n' + long + '天亮了。'
const last = '他走到另一侧。'
const source = ['李哥好。', '', first, '站台。', '别走。', last, '她沉默。'].join('\n')
const repaired = source.replace('旧站', '新站').replace('却', '不再').replace('弃用车票。\n', '')
  .replace('天亮了。', '天亮。\n汽笛响。').replace(last, '他走到车尾。')
  .replace('她沉默。', outside ? '她开口。' : '她沉默。')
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
async function check() {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  await send(studio + '/chapters', { id: 'review', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  const chapter = studio + '/chapters/review'
  const history = await send(chapter + '/history')
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await page.getByRole('button', { name: /灯下 · 编辑章节/ }).click()
  if (process.argv.includes("--layouts")) {
    let index = 0
    return (await import("./differenceLayouts.mjs")).sourceLayouts(page, output, source, repaired, async () => {
      const id = "review-" + ++index
      await send(studio + "/chapters", { id, project_id: "canvas-project", index, title: "灯下" + index, raw_text: source })
      return origin + "/projects/canvas-project?tab=chapters&edit=" + id
    })
  }
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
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
  const before = await drafts()
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  await button('生成修复建议').click()
  const response = await receipt
  const task = (await response.json()).data.task_id
  const submitted = response.request().postDataJSON()
  assert.equal(submitted.script_text, source)
  const preview = report.getByRole('region', { name: '灯下 · 原文异常修复预览' })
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
    const params = { project_id: 'canvas-project', chapter_id: 'review' }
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
    await pane.press("PageUp")
  }
  if (outside) {
    await next.press('Enter')
    assert.equal(await right.locator('mark[aria-current=true]').textContent(), '开口')
  }
  await preview.getByRole("button", { name: "上一处" }).press("Enter")
  await verify()
  await button('返回报告').press('Enter')
  assert.equal(await intent.inputValue(), '指车尾')
  await button('查看修复预览').click()
  await report.getByRole('button', { name: '关闭', exact: true }).last().press('Enter')
  await report.waitFor({ state: 'hidden' })
  await button('检查结果').click()
  await verify()
  assert.equal((await send(studio + '/chapters/review?project_id=canvas-project')).raw_text, source)
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 2)
  assert.ok(calls.every(text => text.includes(source)))
  const received = JSON.parse(calls[1].split('## 一致性检查结果\n')[1].split('\n\n## 原文剧本')[0])
  assert.deepEqual(received.issues.map(i => [i.excerpt, i.instruction]), [[first, ''], [last, '指车尾']])
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    // 重新打开时弹窗祖先仍在按原按钮位置缩放，等进入动画结束再测实际布局。
    await page.waitForFunction(() => !document.querySelector('.ant-zoom-enter, .ant-zoom-appear, .ant-zoom-leave'))
    await preview.getByLabel('修改后').scrollIntoViewIfNeeded()
    const left = await preview.getByLabel('修改前').boundingBox()
    const right = await preview.getByLabel('修改后').boundingBox()
    assert.equal(right.y > left.y + 20, width === 375)
    assert.ok(right.x + right.width <= width, JSON.stringify({ width, left, right }))
  }
  if (outside) {
    await report.getByRole('button', { name: '关闭', exact: true }).last().click()
    await report.waitFor({ state: 'hidden' })
    assert.deepEqual(await drafts(), before)
    assert.deepEqual(await send(chapter + '/history'), history)
    const manual = source + '手写续稿。'
    await page.getByLabel('章节原文', { exact: true }).fill(manual)
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    assert.equal((await send(chapter)).raw_text, manual)
    assert.deepEqual((await send(chapter + '/history')).map(item => item.raw_text), [manual, source])
    assert.equal((await send(controls)).source_calls.length, 2)
    return
  }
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
try { await check() } finally {
  await cleanup()
}
