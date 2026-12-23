import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const excerpt = '坏灯亮着'
const source = '哈哈哈，坏灯亮着，她沉默。'
const repaired = '哈哈哈，坏灯熄灭，她开口。'
const issue = { excerpt, issue_type: 'fact', classification: 'contradiction', description: '灯状态矛盾', suggestion: '熄灯' }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'selection-scope-', port: 16113, apiPort: 17113,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues: [issue] }, repair: { optimized_script_text: repaired, change_summary: '修改' },
  }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  await send(studio + '/chapters', { id: 'scope', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  await send(studio + '/chapters', { id: 'extra', project_id: 'canvas-project', index: 1, title: '其他', raw_text: '禁止外借的资料' })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true }).last()
  await button(/灯下 · 编辑章节/).click()
  const raw = page.getByLabel('章节原文', { exact: true })
  await raw.focus()
  await raw.evaluate(field => field.setSelectionRange(4, 8))
  await button('选段添加解释').click()
  await page.getByRole('textbox', { name: '解释1内容' }).fill('此处是路灯')
  await button('确认此解释').click()
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const issueRow = report.getByRole('listitem').filter({ hasText: issue.description })
  assert.equal(await issueRow.locator('blockquote').textContent(), excerpt)
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  await report.getByLabel('问题1处理意见').fill('同时查其他章，改写她沉默')
  const path = api + '/api/v1/text/optimization/tasks'
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/optimization/tasks') && r.request().method() === 'POST')
  await button('生成修复建议').click()
  const response = await receipt
  const data = response.request().postDataJSON()
  assert.equal(await report.getByLabel('修改后').textContent(), repaired)
  assert.equal(await report.getByLabel('修改前').textContent(), source)
  assert.equal(await button('应用修复稿').count(), 0)
  assert.equal(await raw.inputValue(), source)
  assert.equal((await send(studio + '/chapters/scope')).raw_text, source)
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 2)
  assert.ok(calls.every(text => text.includes(source) && text.includes('此处是路灯') && !text.includes('禁止外借的资料')))
  const received = JSON.parse(calls[1].split('## 一致性检查结果\n')[1].split('\n\n## 原文剧本')[0])
  assert.deepEqual(received.issues.map(item => item.excerpt), [excerpt])
  data.consistency.issues[0].excerpt = '哈哈'
  data.request_id = crypto.randomUUID()
  const rejected = await page.request.post(path, { data })
  assert.equal(rejected.status(), 422)
  assert.match(await rejected.text(), /多处/)
  assert.equal((await send(controls)).source_calls.length, 2)
} finally {
  await cleanup()
}
