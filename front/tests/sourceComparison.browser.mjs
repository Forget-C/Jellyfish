import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const source = '李哥好。\n\n灯已坏却发光。他走到另一侧。\n别走。\n别走。\n她沉默。'
const repaired = source.replace('却发光', '不再发光').replace('另一侧', '车尾')
const issues = ['灯已坏却发光。', '他走到另一侧。', '李哥好。', '她沉默。'].map((excerpt, i) => ({
  excerpt, issue_type: 'fact', classification: ['contradiction', 'ambiguity', 'optional', 'optional'][i],
  description: '核实' + excerpt, suggestion: '核实原意',
}))
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'source-review-', port: 4911, apiPort: 8911,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    check: { has_issues: true, issues }, repair: { optimized_script_text: repaired, change_summary: '修正两处' },
  }) },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  await send(studio + '/chapters', { id: 'review', project_id: 'canvas-project', index: 0, title: '灯下', raw_text: source })
  await page.goto(origin + '/projects/canvas-project?tab=chapters&edit=review')
  const button = (name) => page.getByRole('button', { name, exact: true }).last()
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  for (const [i, label] of ['原文异常，需要修复', '原文异常，需要修复', '正常表述，需要解释', '暂不确定'].entries()) {
    await report.getByRole('combobox', { name: '问题' + (i + 1) + '性质' }).click()
    await page.locator('.ant-select-dropdown:visible').getByText(label, { exact: true }).last().click()
  }
  const intent = report.getByLabel('问题2处理意见')
  await intent.fill('指车尾')
  await report.getByLabel('问题3处理意见').fill('沿用称呼')
  await button('生成修复建议').click()
  const preview = report.getByRole('region', { name: '灯下 · 原文异常修复预览' })
  await preview.waitFor({ timeout: 8000 })
  const verify = async () => {
    assert.equal(await preview.getByLabel('修改前').inputValue(), source)
    assert.equal(await preview.getByLabel('修改后').inputValue(), repaired)
    assert.equal(await page.getByLabel('章节原文', { exact: true }).inputValue(), source)
  }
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
  assert.deepEqual(received.issues.map(i => [i.excerpt, i.instruction]), [['灯已坏却发光。', ''], ['他走到另一侧。', '指车尾']])
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    const left = await preview.getByLabel('修改前').boundingBox()
    const right = await preview.getByLabel('修改后').boundingBox()
    assert.equal(right.y > left.y + 20, width === 375)
    assert.ok(right.x + right.width <= width)
  }
  await page.goto(origin + '/tests/sourceComparison.html')
  for (const label of ['无可比较内容', '加载中', '加载失败', '两侧内容相同']) {
    await page.getByText(label, { exact: true }).waitFor()
  }
  const draft = page.getByLabel('新稿').last()
  assert.equal(await draft.isEditable(), false)
  await draft.press('Control+End')
  assert.equal(await draft.inputValue(), '甲\n\n丙')
  assert.equal(await page.getByRole('button').count(), 0)
} finally {
  await cleanup()
}
