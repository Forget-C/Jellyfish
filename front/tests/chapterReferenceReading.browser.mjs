import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡看向周宁。\n他看着他，扶住桌子。'
const identities = ['林渡', '周宁'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
}))
const references = [['他', 1, 0], ['他', 2, 1], ['扶住桌子', 1, 0]].map(([excerpt, occurrence, person]) => ({
  excerpt, occurrence, role: excerpt === '他' ? '代词' : '省略主语', reason: '承接前句',
  targets: [person], evidence: ['林渡看向周宁'], certainty: '已确定',
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15123, apiPort: 18123,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  page.setDefaultTimeout(12000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('两次代词')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const region = page.getByRole('region', { name: '指代原文' })
  assert.equal(await region.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  }), raw)
  await button('他【林渡】').waitFor()
  await button('他【周宁】').click()
  await page.getByText(/判断来源.*模型推断/).waitFor()
  await button('返回注解').click()
  await button('扶住桌子【林渡】').press('Escape')
  await region.waitFor({ state: 'hidden' })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.understanding.references.map(row => row.start), [8, 11, 13])
  assert.equal(saved.source_explanations.length, 0)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  await page.goto(url)
  await button(/两次代词 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await button('扶住桌子【林渡】').waitFor()
} finally {
  await cleanup()
}
