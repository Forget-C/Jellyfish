import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-source-locations-', port: 16110, apiPort: 17110, env: {},
})
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const line = '林：“他🌙”林：“他🌙”'
  const source = line + '\r\n跳过\n' + line + '\n尾声'
  const display = source.replace('\r\n', '\n')
  const chapter = await send(studio + '/chapters', {
    id: 'source-locations', project_id: 'canvas-project', index: 0, title: '出处', raw_text: source,
  })
  const open = async () => {
    await page.goto(origin + '/projects/canvas-project?tab=chapters')
    await button(/出处 · 编辑章节/).click()
    assert.equal(await raw.inputValue(), display)
  }
  const samples = [
    ['第二句', 6, '林：“他🌙”'],
    ['第二段', 17, line],
    ['同名', 23, '林'],
    ['代词', 26, '他'],
    ['跨行', 27, '🌙”\n尾声'],
  ]
  await open()
  for (const [index, [name, start, quote]] of samples.entries()) {
    await raw.focus()
    const left = [...source].slice(0, start).join('').replace('\r\n', '\n').length
    await raw.evaluate((field, [a, b]) => field.setSelectionRange(a, b), [left, left + quote.length])
    await button('选段添加解释').click()
    await page.getByRole('textbox', { name: '解释' + (index + 1) + '内容' }).fill(name)
    await button('确认此解释').click()
  }
  const saved = page.waitForResponse(r => r.url().includes('/studio/chapters/source-locations') && r.request().method() === 'PATCH')
  await button('保存').click()
  const response = await saved
  assert.ok(response.ok(), await response.text())
  for (const item of [response.request().postDataJSON(), (await response.json()).data, await send(studio + '/chapters/' + chapter.id)]) {
    assert.deepEqual(item.source_explanations.map(n => [n.text, n.start, n.excerpt]), samples)
  }
  await open()
  for (const [name, start, quote] of samples) {
    const summary = button(new RegExp(name))
    await summary.press('Enter')
    const locate = button('定位原文')
    await locate.press('Enter')
    const left = [...source].slice(0, start).join('').replace('\r\n', '\n').length
    assert.deepEqual(await raw.evaluate(f => [f.selectionStart, f.selectionEnd]), [left, left + quote.length])
    await page.keyboard.press('ControlOrMeta+c')
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), quote)
    await page.keyboard.press('Tab')
    assert.ok(await button('返回解释').evaluate(b => document.activeElement === b))
    await page.keyboard.press('Enter')
    assert.ok(await locate.evaluate(b => document.activeElement === b))
  }
  // Remove one repeated line and the ending. Short quotes remain ambiguous.
  await raw.fill('跳过\n' + line)
  await button(/待定位.*代词/).waitFor()
  await button(/待定位.*跨行/).waitFor()
  await button(/第 2 行.*第二段/).press('Enter')
  await button('定位原文').press('Enter')
  assert.deepEqual(await raw.evaluate(f => [f.selectionStart, f.selectionEnd]), [3, 3 + line.length])
} finally {
  await cleanup()
}
