import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-manual-notes-', port: 4891, apiPort: 8891,
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'notes', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: '🌧雨。晴。场记。' },
  })
  assert.ok(response.ok(), await response.text())
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('画布').click()
  await button('新建画布').click()
  await page.getByRole('menuitem', { name: '生成分镜' }).click()
  const select = async (start, count) => {
    await page.getByLabel('键盘／触屏选择').locator('xpath=ancestor::label').click()
    const input = page.getByLabel('键盘或触屏选择原文')
    await input.press('Meta+Home')
    for (let i = 0; i < start; i++) await input.press('ArrowRight')
    for (let i = 0; i < count; i++) await input.press('Shift+ArrowRight')
  }
  const save = async action => {
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/storyboard-drafts/'))
    await action.click()
    assert.ok((await saved).ok())
    await page.getByText('已保存', { exact: true }).waitFor()
  }
  await select(0, 3)
  await save(button('添加场次'))
  await page.getByText(/已覆盖 3 字.*未覆盖 5 字/).waitFor()
  await select(5, 3)
  await button('标记为说明').click()
  await save(page.getByRole('menuitem', { name: '连续性说明' }))
  await page.getByText(/1 场.*已覆盖 6 字.*未覆盖 2 字/).waitFor()
  await select(0, 2)
  await button('标记为说明').click()
  await save(page.getByRole('menuitem', { name: '其他说明' }))
  await button('说明 2 条').waitFor()
  await page.reload()
  await page.getByText(/1 场.*已覆盖 6 字.*未覆盖 2 字/).waitFor()
  const toggle = button('说明 2 条')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await button('说明 2 · 连续性说明').click()
  await button('定位说明 2 原文').click()
  assert.equal(await button('说明 2 · 连续性说明').getAttribute('aria-pressed'), 'true')
  await button('说明 1 · 其他说明').waitFor()
  await button('确认划分').click()
  await page.getByRole('dialog', { name: '离开划分' }).getByText(/未覆盖原文.*晴。$/).waitFor()
} finally {
  await cleanup()
}
