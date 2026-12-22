import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'generation-review-', port: 4916, apiPort: 8916, env: { CANVAS_TEST_CONTEXT: '1' },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  await page.goto(origin + '/tests/generationComparison.html')
  const editor = page.getByLabel('编辑')
  const draft = '红灯\n'.repeat(60)
  await editor.fill(draft)
  await editor.evaluate(el => { el.setSelectionRange(80, 82); el.scrollTop = 320 })
  const position = () => editor.evaluate(el =>
    [document.activeElement === el, el.selectionStart, el.selectionEnd, el.scrollTop, el.value])
  const saved = await position()
  await editor.press('F2')
  await page.getByText('查看生成核对').waitFor()
  assert.deepEqual(await position(), saved)
  await page.getByText('查看生成核对').click()
  const review = page.getByRole('region', { name: '甲 · 生成核对' })
  assert.equal(await review.getByLabel('生成时依据').inputValue(), '黄灯')
  assert.equal(await review.getByLabel('当前手改').inputValue(), draft)
  assert.equal(await review.getByLabel('新结果').inputValue(), '蓝灯')
  await review.getByText('生成依据已过期，仅供查阅').waitFor()
  assert.equal(await review.getByRole('button').count(), 0)
  for (const field of await review.getByRole('textbox').all()) assert.equal(await field.isEditable(), false)
  await page.getByText('查看生成核对').press('Enter')
  await editor.focus()
  assert.deepEqual(await position(), saved)
  await editor.press('ArrowRight')
  await editor.press('a')
  assert.ok((await editor.inputValue()).includes('a'))
  await page.getByText('查看生成核对').click()
  await page.getByText('换目标').click()
  const other = page.getByRole('region', { name: '乙 · 生成核对' })
  assert.equal(await other.isVisible(), false)
  await page.getByText('查看生成核对').click()
  await other.getByText(/缺少生成时依据/).waitFor()
  assert.equal(await other.getByRole('textbox').count(), 2)
} finally { await cleanup() }
