import assert from 'node:assert/strict'
import { chapterDeliveryRuntime } from './browser-runtime.mjs'

const { studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'jellyfish-explanations-', port: 4993, apiPort: 8993, env: {},
})
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } })
  await page.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  page.setDefaultTimeout(5000)
  const button = name => page.getByRole('button', { name, exact: true })
  const raw = page.getByRole('textbox', { name: '章节原文' })
  const text = '🌙他起身，又推门。'
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await page.getByRole('button', { name: /新建章节/ }).click()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('雨夜')
  await raw.fill(text)
  await raw.evaluate(field => field.setSelectionRange(7, 9))
  await button('选段添加解释').click()
  await page.getByRole('textbox', { name: '解释1内容' }).fill('推门的仍是林渡。')
  await button('确认此解释').click()
  const created = page.waitForResponse(r => r.url().endsWith('/studio/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const { data } = await (await created).json()
  assert.equal(data.source_explanations[0].excerpt, '推门')
  assert.equal(data.understanding, null)
  const endpoint = studio + '/chapters/' + data.id
  const draft = await page.request.patch(endpoint, { data: { expected_basis_version: (await (await page.request.get(endpoint)).json()).data.basis_version, condensed_text: '他推门。' } })
  assert.ok(draft.ok(), await draft.text())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(url)
  await page.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  assert.equal(await raw.inputValue(), text)
  await page.getByText('推门的仍是林渡。', { exact: true }).waitFor()
  await raw.selectText()
  await button('选段添加解释').click()
  await page.getByRole('textbox', { name: '解释2内容' }).fill('项目背景为旧城雨季。')
  await button('确认此解释').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = await page.request.get(endpoint)
  const chapter = (await saved.json()).data
  assert.equal(chapter.raw_text, text)
  assert.deepEqual(chapter.source_explanations.map(n => [n.excerpt, n.text]), [
    ['推门', '推门的仍是林渡。'], ['', '项目背景为旧城雨季。'],
  ])
  await page.goto(url)
  await page.getByRole('button', { name: /雨夜 · 编辑章节/ }).click()
  await page.getByText('项目背景为旧城雨季。', { exact: true }).waitFor()
  assert.equal(await raw.inputValue(), text)
  await button('精简结果').click()
  assert.equal(await page.getByRole('textbox', { name: '精简内容' }).inputValue(), '他推门。')
} finally {
  await cleanup()
}
