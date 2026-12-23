import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '姐姐和妹妹在车头。她先走。别走。她沉默。别走。另一侧。天黑了。'
const repaired = source.replace('她先走', '姐姐先走').replace('另一侧', '车尾')
const issues = ['她先走。', '她沉默。', '别走。', '姐姐和妹妹在车头。', '另一侧。', '天黑了。'].map(excerpt => ({
  excerpt, issue_type: 'semantics', classification: 'ambiguity', description: '核实' + excerpt, suggestion: '核实原意',
}))
issues[0].candidates = ['姐姐', '妹妹']
issues.push({ target: 'explanation', explanation_id: 'car', issue_type: 'explanation_scope', description: '核实车型', suggestion: '查看解释' })
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'repair-decisions-', port: Number(process.env.SOURCE_REVIEW_PORT || 16126), apiPort: Number(process.env.SOURCE_REVIEW_API_PORT || 17126),
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues }, repair: { optimized_script_text: repaired, change_summary: '明确两处' },
  }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const chapter = await send(studio + '/chapters', {
    id: 'decisions', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source,
    source_explanations: [{ id: 'car', text: '车指客车', policy_version: 2, source_version: createHash('sha256').update(source).digest('hex') }],
  })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true }).last()
  await button(/灯下 · 编辑章节/).click()
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  const receipt = path => page.waitForResponse(r => r.url().endsWith('/text/' + path + '/tasks') && r.request().method() === 'POST')
  const checking = receipt('consistency-check')
  await button('原文一致性检查').click()
  const task = id => send(api + '/api/v1/film/tasks/' + id + '/result')
  const checkId = (await (await checking).json()).data.task_id
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  const choose = async (name, label) => {
    await report.getByRole('combobox', { name }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).last().click()
    await page.locator('.ant-select-dropdown:visible').first().waitFor({ state: 'hidden' })
  }
  const generate = button('生成修复建议')
  assert.ok(await generate.isDisabled())
  await choose('问题1性质', '原文异常，需要修复')
  await choose('问题1候选解释', '姐姐')
  await choose('问题2性质', '正常，无需处理')
  await choose('问题3性质', '暂不确定')
  await choose('问题4性质', '正常表述，需要解释')
  await report.getByLabel('问题4处理意见').fill('她们在车外')
  await choose('问题5性质', '正常表述，需要解释')
  await report.getByLabel('问题5处理意见').fill('保留方向不明')
  await choose('问题5性质', '原文异常，需要修复')
  assert.equal(await report.getByLabel('问题5处理意见').inputValue(), '')
  await generate.click()
  await page.getByText('请先明确所选歧义的处理意见，或将其设为暂不确定').waitFor()
  assert.equal((await send(controls)).source_calls.length, 1)
  await report.getByLabel('问题5处理意见').fill('指车尾，不要改动她沉默')
  assert.ok(await generate.isEnabled())
  const checked = await task(checkId)
  assert.equal(checked.operation_key, 'script_consistency')
  assert.equal(checked.result.issues.length, issues.length)
  await send(controls, { pause_worker: true })
  const pending = receipt('optimization')
  await generate.click()
  const response = await pending
  assert.ok(response.ok())
  const id = (await response.json()).data.task_id
  assert.notEqual(id, checkId)
  const data = response.request().postDataJSON()
  const targets = report => report.issues.map(item => [item.excerpt, item.instruction])
  const expected = [['她先走。', '姐姐'], ['另一侧。', '指车尾，不要改动她沉默']]
  assert.deepEqual(targets(data.consistency), expected)
  assert.equal(data.script_text, source)
  assert.ok(await raw.isDisabled())
  const other = await device()
  const endpoint = studio + '/chapters/decisions'
  const external = source + '另窗更新'
  await storyboardRequests(other, controls).send(endpoint, { raw_text: external }, 'PATCH')
  await send(controls, { pause_worker: false })
  assert.equal(await report.getByLabel('修改前').textContent(), source)
  assert.equal(await report.getByLabel('修改后').textContent(), repaired)
  const repair = await task(id)
  assert.equal(repair.operation_key, 'script_optimize')
  assert.equal(repair.metadata.chapter_id, chapter.id)
  assert.equal(repair.result.source_text, source)
  assert.equal(repair.result.optimized_script_text, repaired)
  const calls = (await send(controls)).source_calls
  assert.equal(calls.length, 2)
  assert.ok(calls.every(text => text.includes(source) && text.includes('车指客车') && !text.includes('另窗更新')))
  const received = JSON.parse(calls[1].split('## 一致性检查结果\n')[1].split('\n\n## 原文剧本')[0])
  assert.deepEqual(targets(received), expected)
  for (const key of ['policy_version', 'review_version', 'explanation_version', 'source_version']) {
    assert.ok(checked.result[key])
    assert.equal(received[key], checked.result[key])
  }
  assert.equal(await raw.inputValue(), source)
  const current = await send(endpoint)
  assert.equal(current.raw_text, external)
  assert.deepEqual(current.source_explanations, chapter.source_explanations)
  await button('应用修复稿').click()
  await report.getByText('正式章节已更新').waitFor({ timeout: 3000 })
  assert.equal(await raw.inputValue(), source)
  assert.ok(await button('应用修复稿').isDisabled())
  await button('返回报告').click()
  assert.equal(await report.getByLabel('问题4处理意见').inputValue(), '她们在车外')
  await choose('问题5性质', '正常表述，需要解释')
  assert.equal(await report.getByLabel('问题5处理意见').inputValue(), '保留方向不明')
  await button('将正常表述确认加入解释').click()
  await report.getByText(/检查规则已变化/).waitFor()
  assert.ok(await generate.isDisabled())
  assert.ok(await button('确认并添加解释').isDisabled())
  assert.ok(await report.getByLabel('问题5处理意见').isDisabled())
  const path = api + '/api/v1/text/optimization/tasks'
  for (const [patch, status] of [
    [{ script_text: external }, 409],
    [{ consistency: { ...data.consistency, issues: [] } }, 422],
    [{ consistency: { ...data.consistency, issues: [{ ...data.consistency.issues[0], instruction: ' ' }] } }, 422],
    [{ consistency: { ...data.consistency, issues: [{ ...data.consistency.issues[0], issue_type: 'explanation_scope' }] } }, 422],
  ]) {
    const invalid = await page.request.post(path, { data: { ...data, ...patch, request_id: crypto.randomUUID() } })
    assert.equal(invalid.status(), status, await invalid.text())
  }
  assert.equal((await send(controls)).source_calls.length, 2)
} finally {
  await cleanup()
}
