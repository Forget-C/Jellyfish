import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = [
  '车间内有林渡和周宁，工程师在外。',
  '林渡对周宁说：“我等你。说起工程师，别忘了他。”',
  '林渡对周宁转述：“我记得你说过‘我等你’。”',
  '林渡回忆周宁对自己说：“我等你。”',
  '旁白（周宁致林渡）：“我等你。”',
  '林渡起身，扶住桌子；周宁转身，打开门。',
  '纸条没有署名：“我等你。”',
]
const raw = lines.join('\n')
const identities = ['林渡', '周宁', '工程师'].map(name => ({
  unit: 1, name, excerpt: name, attributes: { kind: 'person' }, reason: '人物',
}))
const references = []
function annotate(line, excerpt, occurrence, role, target, condition) {
  references.push({ excerpt, occurrence, role, reason: condition, targets: target == null ? [] : [target],
    evidence: [{ excerpt: lines[line], occurrence: 1, condition }], certainty: target == null ? '未知' : '已确定' })
}
for (const [index, [line, speaker, condition]] of [
  [1, 0, '直接对白'], [2, 0, '转述外层'], [2, 1, '转述内层'], [3, 1, '回忆中的对白'], [4, 1, '旁白'], [6, null, '纸条未说明说听双方'],
].entries()) {
  annotate(line, '我', index + 1, '说话人', speaker, condition)
  annotate(line, '你', index + 1, '听者', speaker == null ? null : 1 - speaker, condition)
  if (!index) annotate(line, '他', 1, '被谈论者', 2, '工程师在车间外')
  if (line === 4) {
    annotate(5, '扶住桌子', 1, '动作主体', 0, '承接林渡起身')
    annotate(5, '打开门', 1, '动作主体', 1, '改为周宁转身')
  }
}
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-reference-reading-', port: 15124, apiPort: 18124,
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('叙述视角')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('故事理解').click()
  await button('故事身份').click()
  await button('分析设置').click()
  await button('仅全文身份').click()
  await button('自动身份 3').waitFor()
  if (!await button('逐处指代').isVisible()) await button('分析设置').click()
  await button('逐处指代').click()
  await button('展开指代注解').click()
  const region = page.getByRole('region', { name: '指代原文' })
  await region.waitFor()
  await button('我【周宁】').first().click()
  await button(/依据 1 .*转述内层/).click()
  assert.equal(await page.locator('mark').innerText(), lines[2])
  await button('返回注解').click()
  await button('我【未知】').waitFor()
  await button('他【工程师】').waitFor()
  await button('扶住桌子【林渡】').waitFor()
  await button('打开门【周宁】').press('Escape')
  await region.waitFor({ state: 'hidden' })
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.raw_text, raw)
  assert.ok(!saved.understanding.events?.length)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  const payload = JSON.parse(controls.analysis_calls[1])
  assert.deepEqual(payload.units.map(row => row.text), lines)
  const names = new Map(payload.identities.map(row => [row.id, row.name]))
  const rows = saved.understanding.references
  assert.deepEqual(rows.map(row => row.targets.map(id => names.get(id)).join()), [
    '林渡', '周宁', '工程师', '林渡', '周宁', '周宁', '林渡', '周宁', '林渡', '周宁', '林渡', '林渡', '周宁', '', '',
  ])
  for (const [i, row] of rows.entries()) {
    assert.equal(raw.slice(row.start, row.end), references[i].excerpt)
    assert.equal(row.role, references[i].role)
    assert.equal(row.certainty, references[i].certainty)
    assert.equal(row.evidence[0].condition, references[i].reason)
    assert.equal(row.evidence[0].excerpt, references[i].evidence[0].excerpt)
  }
  await page.goto(url)
  await button(/叙述视角 · 编辑章节/).click()
  await button('故事理解').click()
  await button('故事身份').click()
  await button('展开指代注解').click()
  await button('你【林渡】').last().click()
  await button(/依据 1 .*旁白/).click()
  assert.equal(await page.locator('mark').innerText(), lines[4])
} finally {
  await cleanup()
}
