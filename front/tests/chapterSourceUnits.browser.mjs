import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const { studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-source-units-', port: 16103, apiPort: 17103, env: {},
})
try {
  const page = await device({ permissions: ['clipboard-read', 'clipboard-write'] })
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const quote = '她：“Café🌙!”\r\n\r说明：留白'
  const prefix = '第一章\r\n他推门。\n她：“Café🌙!”\r'
  const source = prefix + quote + '\n后来，雨停了。\n|镜01|近景|'
  const display = value => value.replace(/\r\n?/g, '\n')
  const created = await send(studio + '/chapters', {
    id: 'source-units', project_id: 'canvas-project', index: 0, title: '原句', raw_text: source,
  })
  assert.equal(created.raw_text, source)
  const endpoint = studio + '/chapters/' + created.id
  async function open() {
    await page.goto(url)
    await button(/原句 · 编辑章节/).click()
    assert.equal(await raw.inputValue(), display(source))
  }
  await open()
  await raw.focus()
  await raw.evaluate((field, [start, end]) => field.setSelectionRange(start, end),
    [display(prefix).length, display(prefix + quote).length])
  await page.keyboard.press('ControlOrMeta+c')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), display(quote))
  await button('选段添加解释').click()
  await page.getByRole('textbox', { name: '解释1内容' }).fill('第二句保留。')
  await button('确认此解释').click()
  const saved = page.waitForResponse(r => r.url().includes('/studio/chapters/source-units') && r.request().method() === 'PATCH')
  await button('保存').click()
  const response = await saved
  assert.ok(response.ok(), await response.text())
  const patch = response.request().postDataJSON()
  assert.equal(patch.raw_text, undefined)
  for (const item of [(await response.json()).data, await send(endpoint)]) {
    assert.deepEqual(item.source_explanations, [{ kind: 'explanation', ...patch.source_explanations[0] }])
    const [note] = item.source_explanations
    assert.deepEqual([note.start, note.end, note.excerpt], [[...prefix].length, [...(prefix + quote)].length, quote])
    assert.equal(item.raw_text, source)
  }
  await open()
  await page.getByText('第二句保留。', { exact: true }).waitFor()
  assert.deepEqual((await send(endpoint + '/history')).map(row => row.raw_text), [source, source])
  const edited = display(source) + '\n尾声。'
  await raw.fill(edited)
  const changed = page.waitForResponse(r => r.url().includes('/studio/chapters/source-units') && r.request().method() === 'PATCH')
  await button('保存').click()
  const update = await changed
  assert.equal(update.request().postDataJSON().raw_text, edited)
  assert.equal((await update.json()).data.raw_text, edited)
  assert.equal((await send(endpoint)).raw_text, edited)
} finally {
  await cleanup()
}
