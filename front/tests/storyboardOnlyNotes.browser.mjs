import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-only-notes-', port: 5504, apiPort: 9504, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'notes', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: '背景设定：雨季。' },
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
  await button('智能划分').click()
  const empty = page.getByText('未识别到可拍摄内容', { exact: true })
  await empty.waitFor({ timeout: 9000 })
  assert.equal(await button('确认划分').count(), 0)
  await button('保存说明').click()
  await button('智能划分').waitFor()
  await page.reload()
  await empty.waitFor()
  const id = new URL(page.url()).searchParams.get('draft')
  const url = studio + '/chapters/notes/storyboard-drafts/' + id + '?project_id=canvas-project'
  const draft = (await (await page.request.get(url)).json()).data
  assert.equal(draft.stage, 'division')
  assert.equal(draft.analysis_task_id ?? null, null)
  assert.equal(draft.scenes.length, 0)
  assert.equal(draft.source_notes[0].category, 'background')
  await button('说明 1 条').click()
  await button('说明 1 操作').click()
  await save(page.getByRole('menuitem', { name: '移除说明' }))
  await select(0, 8)
  await save(button('添加场次'))
  await button('确认划分').click()
  await button('提取对象').waitFor()
} finally {
  await cleanup()
}
