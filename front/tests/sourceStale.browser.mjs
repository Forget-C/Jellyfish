import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '灯已坏却发光。\n\n别走。\n别走。'
const repaired = source.replace('却', '不再')
const issue = { excerpt: '灯已坏却发光。', issue_type: 'fact', classification: 'contradiction', description: '灯已损坏', suggestion: '熄灯' }
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'source-stale-', port: 4919, apiPort: 8919,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues: [issue] }, repair: { optimized_script_text: repaired, change_summary: '熄灯' },
  }) },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const list = origin + '/projects/canvas-project?tab=chapters'
  const edit = list + '&edit=adopt'
  const endpoint = studio + '/chapters/adopt'
  const raw = page.getByLabel('章节原文', { exact: true })
  const button = name => page.getByRole('button', { name, exact: true }).last()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const external = source + '另窗保存'
  const other = await device({})
  const preview = async () => {
    await button('原文一致性检查').click()
    await button('检查结果').click()
    await report.getByRole('combobox', { name: '问题1性质' }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
    await send(controls, { pause_worker: true })
    const accepted = page.waitForResponse(r => r.url().endsWith('/optimization/tasks'))
    await button('生成修复建议').click()
    assert.ok((await accepted).ok())
    await button('关闭').click()
    await report.waitFor({ state: 'hidden' })
    assert.ok(await raw.isDisabled())
    await other.goto(edit)
    const remote = other.getByLabel('章节原文', { exact: true })
    await remote.waitFor()
    assert.ok(await remote.isDisabled())
    await storyboardRequests(other, controls).send(endpoint, { raw_text: external }, 'PATCH')
    await button('检查结果').focus()
    await send(controls, { pause_worker: false })
    await page.locator('textarea[aria-label=章节原文]:enabled').waitFor()
    assert.equal(await raw.inputValue(), source)
    assert.ok(await button('检查结果').evaluate(el => el === document.activeElement))
    await button('检查结果').click()
    assert.equal(await report.getByLabel('修改后').textContent(), repaired)
  }
  await send(studio + '/chapters', { id: 'adopt', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  const source_version = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))).toString('hex')
  await send(endpoint, { source_explanations: [{
    id: 'light', policy_version: 2, kind: 'explanation', source_version,
    excerpt: '灯', start: 0, end: 1, text: '指路灯',
  }] }, 'PATCH')
  assert.equal((await send(endpoint)).source_explanations[0].source_version, source_version)
  const posts = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/api/v1/')) posts.push(new URL(request.url()).pathname)
  })
  await page.goto(edit)
  await preview()
  await report.getByRole('button', { name: '关闭', exact: true }).last().click()
  await report.waitFor({ state: 'hidden' })
  await button('检查结果').click()
  await button('返回报告').click()
  await report.getByLabel('问题1处理意见').fill('保留灯罩')
  await button('查看修复预览').click()
  assert.ok(await button('应用修复稿').isDisabled())
  await button('关闭').click()
  await report.waitFor({ state: 'hidden' })
  const current = source + '新内容'
  await raw.fill(current)
  await button('检查结果').click()
  assert.ok(await button('应用修复稿').isDisabled())
  await report.locator('summary').first().click({ timeout: 3000 })
  assert.equal(await report.getByLabel('生成时依据').inputValue(), source)
  assert.equal(await report.getByLabel('当前手改').inputValue(), current)
  assert.equal(await report.getByLabel('新结果').inputValue(), repaired)
  await button('返回报告').click()
  assert.ok(await button('生成修复建议').isDisabled())
  await button('重新检查').click()
  await page.getByText('新报告将替换本次处理意见和未应用的修复稿').waitFor()
  await page.locator('.ant-popconfirm').getByRole('button').first().click()
  await button('查看修复预览').click()
  assert.equal(posts.length, 2)
  await send(controls, { fail_next: true })
  const recheck = async () => {
    await report.getByRole('button', { name: '重新检查', exact: true }).click()
    await page.getByText('新报告将替换本次处理意见和未应用的修复稿').waitFor()
    await button('重新检查').click()
  }
  await recheck()
  await report.locator('.ant-alert-error').waitFor()
  assert.ok(await button('应用修复稿').isDisabled())
  await button('返回报告').click()
  await report.getByLabel('问题1处理意见').waitFor()
  await send(controls, { fail_next: false })
  await recheck()
  await report.getByLabel('问题1处理意见').waitFor({ state: 'hidden' })
  assert.equal(await button('查看修复预览').count(), 0)
  assert.ok(await button('生成修复建议').isDisabled())
  assert.equal(posts.filter(path => path.includes('optimization')).length, 1)
  await button('关闭').click()
  assert.equal(await raw.inputValue(), current)
  assert.equal((await send(endpoint)).raw_text, external)
  await other.goto(edit)
  assert.equal(await other.getByLabel('章节原文', { exact: true }).inputValue(), external)
} finally {
  await cleanup()
}
