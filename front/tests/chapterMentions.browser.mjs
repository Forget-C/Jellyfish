import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '张明和张宁。\n老张。刚才说话的人。\n老张。刚才说话的人。他自己。张明和张宁。'
const identities = ['张明', '张宁'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
  aliases: [{ unit: 2, excerpt: '老张', conditions: { place: '门外' } }],
}))
const candidates = identities.map(({ name }, target) => ({
  target, evidence: { unit: 1, excerpt: name }, reason: '同姓' + name, uncertainty: '地点未明',
}))
const mentions = [
  ...identities.map(({ name }) => ({ unit: 1, excerpt: name, kind: '姓名' })),
  ...[2, 3].flatMap(unit => [{ unit, excerpt: '老张', kind: '称谓', candidates },
    { unit, excerpt: '刚才说话的人', kind: '描述' }]),
  ...identities.map(({ name }) => ({ unit: 3, excerpt: name, kind: '姓名' })),
  { unit: 3, excerpt: '他', kind: '姓名' }, { unit: 3, excerpt: '自己', kind: '称谓' },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-mentions-', port: 15122, apiPort: 18122,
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('重复提及')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 2').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('原文提及 8').click()
  const dialog = page.getByRole('dialog').last()
  assert.equal(await dialog.getByText(/地点未明/).count(), 4)
  await dialog.getByRole('button', { name: '刚才说话的人' }).last().click()
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(el =>
    el.selectionStart === el.value.lastIndexOf('刚才说话的人') && el.value.slice(el.selectionStart, el.selectionEnd) === '刚才说话的人'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.understanding.source_mentions.map(row => raw.slice(row.start, row.end)), mentions.slice(0, 8).map(m => m.excerpt))
  assert.deepEqual(saved.understanding.source_mentions.map(row => row.start),
    [0, 3, raw.indexOf('老张'), raw.indexOf('刚才'), raw.lastIndexOf('老张'), raw.lastIndexOf('刚才'),
      raw.lastIndexOf('张明'), raw.lastIndexOf('张宁')])
  assert.deepEqual(saved.understanding.identity_reading.identities.map(person => person.aliases.map(a => a.excerpt)),
    [['老张'], ['老张']])
  assert.equal(saved.source_explanations.length, 0)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  await page.goto(url)
  await button(/重复提及 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('自动身份 2').click()
  await dialog.getByText(/同姓张宁/).first().waitFor()
  assert.equal(await dialog.getByRole('button', { name: '老张' }).count(), 4)
} finally {
  await cleanup()
}
