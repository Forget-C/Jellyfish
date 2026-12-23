import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const simplify = { simplified_script_text: '林渡夜里推门。', simplification_summary: '压缩环境' }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-apply-', port: 16124, apiPort: 17124,
  env: { CANVAS_TEST_CONTEXT: '1', CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({
    simplify,
    check: { has_issues: true, issues: [{ excerpt: '林渡推开门。', issue_type: 'fact', classification: 'contradiction', description: '门锁未开', suggestion: '先开锁' }] },
    repair: { optimized_script_text: '夜里。\n林渡开锁推开门。', change_summary: '先开锁' },
  }) },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const raw = field('章节原文')
  const draft = field('精简内容')
  const source = '夜里。\n林渡推开门。'
  const current = source + '\n风起。'
  const endpoint = studio + '/chapters/night'
  await send(studio + '/chapters', { id: 'night', project_id: 'canvas-project', title: '夜归', index: 1, raw_text: source })
  const query = '?project_id=canvas-project'
  const canvas = await send(endpoint + '/canvases' + query + '&request_id=' + crypto.randomUUID(), undefined, 'POST')
  const readCanvas = () => send(studio + '/generation-canvases/' + canvas.id + query)
  const initial = await send(endpoint)
  const history = await send(endpoint + '/history')
  const existing = await readCanvas()
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/夜归 · 编辑章节/).click()
  assert.equal(await raw.inputValue(), source)
  await raw.focus()
  await raw.evaluate(input => input.setSelectionRange(4, 10))
  await button('选段添加解释').click()
  await field('解释1内容').fill('门未上锁')
  await button('确认此解释').click()
  await button('原文一致性检查').click()
  await button('检查结果').click()
  const report = page.getByRole('dialog', { name: '原文一致性检查结果' })
  await report.getByRole('combobox', { name: '问题1性质' }).click()
  await page.locator('.ant-select-dropdown:visible').getByText('原文异常，需要修复', { exact: true }).click()
  await button('生成修复建议').click()
  assert.equal(await report.getByLabel('修改后').textContent(), '夜里。\n林渡开锁推开门。')
  const closeReport = async () => {
    await report.getByRole('button', { name: '关闭', exact: true }).last().click()
    await report.waitFor({ state: 'hidden' })
  }
  await closeReport()
  await send(controls, { pause_worker: true })
  const receipt = page.waitForResponse(r => r.url().endsWith('/text/simplification/tasks') && r.request().method() === 'POST')
  await button('智能精简').click()
  const response = await receipt
  assert.equal(response.request().postDataJSON().script_text, source)
  const id = (await response.json()).data.task_id
  await raw.fill(current)
  await send(controls, { pause_worker: false })
  await button('精简结果').click()
  assert.deepEqual((await send(api + '/api/v1/film/tasks/' + id + '/result')).result, simplify)
  assert.deepEqual((await send(controls)).source_calls.slice(2), ['## 原文剧本\n' + source + '\n\n## 输出\n'])
  await page.getByText('原文已变更', { exact: true }).waitFor()
  await page.getByText(/查看生成核对/).click({ timeout: 2500 })
  assert.equal(await field('生成时依据').inputValue(), source)
  assert.equal(await field('当前原文').inputValue(), current)
  assert.equal(await draft.inputValue(), simplify.simplified_script_text)
  const replacement = '林渡推门。'
  await draft.fill(replacement)
  const replace = button('用精简稿替换原文')
  await replace.press('Enter')
  await button(/取\s*消/).last().click()
  assert.equal(await raw.inputValue(), current)
  const unchanged = async () => {
    assert.deepEqual(await send(endpoint), initial)
    assert.deepEqual(await send(endpoint + '/history'), history)
    assert.deepEqual(await readCanvas(), existing)
  }
  await unchanged()
  await replace.press('Enter')
  await button('确认替换').click()
  await draft.waitFor({ state: 'hidden' })
  assert.equal(await raw.inputValue(), replacement)
  await button(/待定位.*门未上锁/).waitFor({ timeout: 3000 })
  await unchanged()
  await button('检查结果').click()
  await report.getByText(/检查规则已变化/).waitFor()
  if (await button('查看修复预览').isVisible()) await button('查看修复预览').click()
  assert.ok(await button('应用修复稿').isDisabled())
  await closeReport()
  await raw.press('ControlOrMeta+z')
  assert.equal(await raw.inputValue(), current)
  await raw.fill(source)
  await button('精简结果').click()
  assert.equal(await draft.inputValue(), replacement)
  await replace.press('Enter')
  await draft.waitFor({ state: 'hidden', timeout: 3000 })
  assert.equal(await raw.inputValue(), replacement)
  await raw.press('End')
  await page.keyboard.insertText('天亮。')
  await page.reload()
  assert.equal(await raw.inputValue(), replacement + '天亮。')
  await unchanged()
  await button('保存').click()
  await button('确认保存原文').click()
  await page.getByText('章节已保存').waitFor({ timeout: 3000 })
  const saved = await send(endpoint)
  assert.equal(saved.raw_text, replacement + '天亮。')
  assert.equal(saved.condensed_text, replacement)
  assert.equal(saved.source_explanations[0].text, '门未上锁')
  assert.equal((await send(endpoint + '/history')).length, history.length + 1)
  assert.deepEqual(await readCanvas(), { ...existing, source_changed: true })
  await button('精简结果').click()
  await button('放弃精简结果').click()
  assert.equal(await raw.inputValue(), saved.raw_text)
  assert.deepEqual(await send(endpoint), saved)
  assert.equal((await send(controls)).source_calls.length, 3)
} finally { await cleanup() }
