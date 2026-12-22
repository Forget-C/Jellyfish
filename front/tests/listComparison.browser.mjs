import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'list-review-', port: 4917, apiPort: 8917, env: { CANVAS_TEST_CONTEXT: '1' },
})
console.log(output)
try {
  const page = await device({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  await page.goto(origin + '/tests/listComparison.html')
  const group = page.getByRole('region', { name: '甲 · 移动 · 修改' })
  assert.equal(await group.getByLabel('原项').inputValue(), '第一幕 1 · 小李\n等待')
  assert.equal(await group.getByLabel('新项').inputValue(), '第二幕 2 · 小李\n离开')
  await page.getByText('只读，整幕处理').waitFor()
  await group.getByLabel('新项').focus()
  for (const [name, before, after] of [
    ['乙 · 移动', '第一幕 2 · 小李\n回家', '第二幕 1 · 小李\n回家'],
    ['丙 · 新增', '', '3\n进门'],
    ['丁 · 移除', '4\n关门', ''],
    ['戊 · 拆分', '5\n甲乙', '5a\n甲\n\n5b\n乙'],
    ['己 · 合并', '6a\n东\n\n6b\n西', '6\n东西'],
    ['庚 · 对应未确定，不能删除', '7\n旧', '8\n新'],
  ]) {
    const region = page.getByRole('region', { name })
    for (const [label, expected] of [['原项', before], ['新项', after]]) {
      await page.keyboard.press('Tab')
      const field = region.getByLabel(label)
      assert.equal(await field.inputValue(), expected)
      assert.ok(await field.evaluate(el => el === document.activeElement))
      assert.equal(await field.isEditable(), false)
    }
  }
  assert.equal(await page.getByRole('button').count(), 0)
} finally { await cleanup() }
