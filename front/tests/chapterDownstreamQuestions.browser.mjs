import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林先生扶住另一位林先生。'
const identities = [{ unit: 1, name: '林先生', excerpt: '林先生扶住', attributes: { kind: 'person' }, reason: '扶人者' }]
const mentions = [{
  unit: 1, excerpt: '另一位林先生', kind: '称谓',
  candidates: [{ target: 0, evidence: { unit: 1, excerpt: '林先生扶住' }, reason: '同姓', uncertainty: '两人同场' }],
  question: { kind: '漏人', counterevidence: [{ unit: 1, excerpt: '扶住另一位' }],
    impact: '被扶者未定', suggestion: '补充第二人或重新分析' },
}]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-questions-', port: 15129, apiPort: 18129,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: '[]', CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('遗漏疑问')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 1').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('原文提及 1').click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByText(/被扶者未定/).waitFor()
  await dialog.getByText(/补充第二人或重新分析/).waitFor()
  await button(/暂 *缓/).click()
  await button('原文提及 1').click()
  await dialog.getByRole('button', { name: '另一位林先生' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.selectionStart === 5 && el.value.slice(el.selectionStart, el.selectionEnd) === '另一位林先生'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.equal(saved.understanding.source_mentions[0].question.kind, '漏人')
  assert.equal(saved.understanding.identity_reading.identities.length, 1)
  assert.equal(saved.understanding.identity_reading.rounds_used, 0)
  assert.deepEqual(saved.understanding.references, [])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  await page.goto(url)
  await button(/遗漏疑问 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('自动身份 1').click()
  await dialog.getByText(/被扶者未定/).waitFor()
  await dialog.getByRole('button', { name: '扶住另一位' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.value.slice(el.selectionStart, el.selectionEnd) === '扶住另一位'))
  assert.deepEqual((await send(studio + '/chapters/' + chapter.id)).understanding, saved.understanding)
} finally {
  await cleanup()
}
