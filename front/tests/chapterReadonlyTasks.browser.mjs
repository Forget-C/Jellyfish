import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { api, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-readonly-', port: 16142, apiPort: 17142,
  env: { CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ check: { has_issues: false, issues: [] },
      simplify: { simplified_script_text: '林渡坐下。', simplification_summary: '省略动作' } }),
  },
})
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文', exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('停稿')
  await raw.fill('林渡走来，他坐下。？')
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  for (const [start, cancel, result] of [
    ['原文一致性检查', '取消检查', '检查结果'],
    ['智能精简', '取消精简', '精简结果'],
  ]) {
    await send(controls, { pause_worker: true })
    await button(start).click()
    await button(cancel).waitFor()
    const observer = await context.newPage()
    await observer.goto(origin + '/projects/canvas-project?tab=chapters')
    await observer.getByRole('button', { name: /新建章节/ }).click()
    await observer.getByRole('button', { name: '续写 · 停稿' }).click()
    await observer.getByRole('button', { name: '接管编辑' }).waitFor()
    assert.ok(await observer.getByRole('button', { name: cancel }).isDisabled(), '只读窗口不得停止原稿任务')
    await observer.close()
    await send(controls, { pause_worker: false })
    await button(result).waitFor()
  }
  const { source_calls: calls } = await send(controls)
  assert.equal(calls.length, 2)
  for (const prompt of calls) assert.ok(prompt.includes('林渡走来'))
} finally {
  await cleanup()
}
