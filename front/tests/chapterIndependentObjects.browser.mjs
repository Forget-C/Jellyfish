import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = [
  '工程师拉闸。', '次日工程师又来修闸。', '处置队集合。', '红袖队员独自离开，另一人留守。',
  '巨兽沉睡。', '怪手独自爬走。', '钥匙落入井中，门从此无法打开。', '桌边摆着花瓶。',
  '地名为雾镇。', '作者指定追踪蓝光。', '有人谈起缺席的林渡。', '他。',
]
const raw = lines.join('\n')
const candidate = (unit, name, kind, reason, extra = {}) =>
  ({ unit, name, excerpt: lines[unit - 1], attributes: { kind }, reason, ...extra })
const identities = [
  candidate(1, '修闸工程师', 'person', '持续修闸', {
    evidence: [{ unit: 2, excerpt: lines[1], reason: '次日继续修闸' }],
  }),
  candidate(3, '处置队', 'group', '集体行动'),
  candidate(4, '红袖队员', 'person', '红袖区别于留守者'),
  candidate(5, '巨兽', 'creature', '仍在沉睡，与爬走者不同'),
  candidate(6, '怪手', 'other', '独自爬走', { attributes: { kind: 'other', category: '活动部件' } }),
  candidate(7, '钥匙', 'object', '位置改变导致无法开门'),
  candidate(9, '雾镇', 'place', '稳定专名'),
  candidate(10, '蓝光', 'other', '作者指定', { attributes: { kind: 'other', category: '光现象' } }),
  candidate(11, '林渡', 'person', '被提及的缺席者'),
]
const questions = [{ unit: 12, excerpt: '他', reason: '缺少辨识依据' }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-independent-', port: 15111, apiPort: 18111,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities, questions }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('初判短章')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  await button('分析设置').click()
  await button('仅全文身份').click({ timeout: 5000 })
  await button('自动身份 9').click({ timeout: 12000 })
  await page.getByText(/他.*缺少辨识依据/).first().waitFor({ timeout: 3000 })
  await button('关闭清单').click()
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.equal(controls.analysis_calls.length, 1)
  assert.deepEqual(JSON.parse(controls.analysis_calls[0]).units.map(row => row.text), raw.split('\n'))
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = (await (await created).json()).data
  const saved = await send(studio + '/chapters/' + chapter.id)
  assert.equal(saved.understanding.identity_reading.identities[0].source, 'automatic')
  assert.equal(saved.source_identities.length, 0)
  await page.goto(origin + '/projects/canvas-project?tab=chapters')
  await button(/初判短章 · 编辑章节/).click()
  const reading = saved.understanding.identity_reading
  assert.equal(new Set(reading.identities.map(row => row.id)).size, 9)
  assert.deepEqual(reading.identities.map(row => row.name), identities.map(row => row.name))
  const input = page.getByRole('textbox', { name: '章节原文', exact: true })
  for (const row of [...identities, ...identities[0].evidence, ...questions]) {
    await button('自动身份 9').click({ timeout: 5000 })
    await page.getByRole('paragraph').filter({ hasText: row.reason }).getByRole('button', { name: /定位原文/ }).click({ timeout: 3000 })
    await page.waitForFunction(expected => {
      const el = document.activeElement
      return el instanceof HTMLTextAreaElement && el.value.slice(el.selectionStart, el.selectionEnd) === expected
    }, row.excerpt, { timeout: 3000 })
    assert.equal(await input.inputValue(), raw)
  }
} finally {
  await cleanup()
}
