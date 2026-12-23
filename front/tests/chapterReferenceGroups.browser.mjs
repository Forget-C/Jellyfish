import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = [
  '处置队集合。', '队员林渡和周宁先行。', '他们两人过桥，其中一人滑倒。', '那一队赶来。林渡守桥，周宁探路。前者点灯，后者折返。',
  '林渡带几名不知名队员出发。', '他们上山。', '林渡把铜钥匙交给周宁。', '周宁收好它，留下铁钥匙。',
  '山猫跳出。', '它逃走了。', '东岸有座雾镇。', '那里下雨。', '西岸也有座雾镇。', '那里天晴。',
]
const raw = lines.join('\n')
const identities = [
  [1, '处置队', 'group'], [2, '林渡', 'person'], [2, '周宁', 'person'],
  [7, '铜钥匙', 'object'], [8, '铁钥匙', 'object'], [9, '山猫', 'creature'],
  [11, '雾镇', 'place'], [13, '雾镇', 'place'],
].map(([unit, name, kind]) => ({ unit, name, attributes: { kind }, excerpt: lines[unit - 1], reason: lines[unit - 1] }))
const references = [
  ['他们两人', [1, 2], 2], ['其中一人', [1, 2], 2, 1, '成员', '多候选'],
  ['那一队', [0], 1, 1, '群体本身'], ['前者', [1], 4], ['后者', [2], 4],
  ['他们', [1], 5, 2, '部分成员未知'],
  ['它', [3], 7], ['它', [5], 9, 2], ['那里', [6], 11], ['那里', [7], 13, 2],
].map(([excerpt, targets, unit, occurrence = 1, scope = '成员', certainty = '已确定']) => ({
  excerpt, targets, occurrence, scope, certainty, evidence: [lines[unit - 1]], role: '指代', reason: lines[unit - 1],
}))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15125, apiPort: 18125,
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('群体与地点')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 8').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  async function verify() {
    const labels = await page.getByRole('region', { name: '指代原文' }).getByRole('button')
      .evaluateAll(items => items.map(item => item.getAttribute('aria-label')))
    assert.deepEqual(labels, ['他们两人【林渡、周宁】', '其中一人【多候选·林渡或周宁】',
      '那一队【群体本身·处置队】', '前者【林渡】', '后者【周宁】', '他们【部分成员未知·林渡】', '它【铜钥匙】', '它【山猫】',
      ...[10, 12].map(index => {
        const start = raw.indexOf(lines[index])
        return `那里【雾镇 · 第 ${start + 1}–${start + lines[index].length} 字】`
      })])
  }
  await verify()
  await button('他们【部分成员未知·林渡】').click()
  await page.getByText(lines[4], { exact: true }).first().waitFor()
  await button('返回注解').click()
  await button('它【山猫】').press('Escape')
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  const roster = saved.understanding.identity_reading.identities
  assert.equal(new Set(roster.map(row => row.id)).size, 8)
  assert.deepEqual(saved.understanding.references.map(({ targets, scope, certainty, excerpt }) =>
    [targets, scope, certainty, excerpt]), references.map(row =>
    [row.targets.map(i => roster[i].id), row.scope, row.certainty, row.excerpt]))
  assert.equal(saved.source_explanations.length, 0)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 2)
  const actual = JSON.parse(controls.analysis_calls[1])
  assert.deepEqual(actual.identities.map(row => row.id), roster.map(row => row.id))
  assert.deepEqual(actual.units.map(row => row.text), lines)
  await page.goto(url)
  await button(/群体与地点 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await verify()
} finally {
  await cleanup()
}
