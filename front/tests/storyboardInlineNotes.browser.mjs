import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-inline-notes-', port: 5503, apiPort: 9503, env: { CANVAS_TEST_CONTEXT: '1' },
})
try {
  const page = await device({ viewport: { width: 1440, height: 900 } })
  const response = await page.request.post(studio + '/chapters', {
    data: { id: 'notes', project_id: 'canvas-project', title: '清晨', index: 1, raw_text: '甲组。开门。导演备注阿旧。关门。' },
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
  const raw = '甲组。开门。导演备注阿旧。关门。'
  await select(0, raw.length)
  const input = page.getByLabel('键盘或触屏选择原文')
  assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), raw)
  await save(button('添加场次'))
  await select(6, 7)
  await button('标记为说明').click()
  await save(page.getByRole('menuitem', { name: '拍摄要求' }))
  await page.reload()
  await button('说明 1 · 拍摄要求').click()
  await button('定位说明 1 原文').click()
  assert.equal(await button('说明 1 · 拍摄要求').getAttribute('aria-pressed'), 'true')
  const id = new URL(page.url()).searchParams.get('draft')
  const read = async () => (await (await page.request.get(studio + '/chapters/notes/storyboard-drafts/' + id +
    '?project_id=canvas-project')).json()).data
  const before = await read()
  assert.equal(before.raw_text, raw)
  assert.deepEqual(before.scenes.map(row => row.span), [{ start: 0, end: raw.length }])
  assert.deepEqual(before.source_notes[0].span, { start: 6, end: 13 })
  await button('确认划分').click()
  await button('提取对象').click()
  await page.getByRole('article', { name: '开门 · 待确认' }).waitFor({ timeout: 10000 })
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.inline_text.indexOf('关门'), raw.indexOf('关门'))
  assert.doesNotMatch(controls.inline_text, /阿旧/)
  assert.equal(await page.getByRole('article', { name: /阿旧/ }).count(), 0)
} finally {
  await cleanup()
}
