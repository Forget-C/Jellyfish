import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const identities = ['林渡', '江涛'].map(name => ({
  name, unit: 1, excerpt: name === '林渡' ? '车间里林渡' : '码头上江涛', attributes: { kind: 'person' }, reason: '原文点名',
}))
const references = identities.flatMap(({ name, excerpt }, index) => [1, 2].map(occurrence => ({
  occurrence, excerpt: name, targets: [index], certainty: '已确定', role: '提及', reason: '同一人', evidence: [excerpt],
})))
const parts = [
  { excerpt: '车间里林渡拿到钥匙。', kind: 'action' },
  { excerpt: '码头上江涛右手受伤。', kind: 'action', boundary: '主要地点变化' },
  { excerpt: '林渡握着钥匙遇见右手带伤的江涛。', kind: 'action', boundary: '独立情境', continuity: [
    { source: 1, subject: '钥匙', excerpt: '林渡拿到钥匙', kind: '持有' },
    { source: 2, subject: '江涛', excerpt: '江涛右手受伤', kind: '伤势' },
  ] },
]
const source = rows => rows.map(row => row.excerpt).join('')
const flashback = [
  { excerpt: '现实中清晨，车间里林渡穿白衣，知道暗号，正伸手。', kind: 'action', layer: '现实' },
  { excerpt: '闪回，十年前码头上江涛右手受伤。', kind: 'action', layer: '闪回', boundary: '时间变化' },
  { excerpt: '回到现实，林渡继续伸手，江涛走来。', kind: 'action', layer: '现实', boundary: '时间变化', continuity: [
    { source: 1, subject: '车间', excerpt: '车间里林渡', kind: '空间位置' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣', kind: '外观' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣，知道暗号', kind: '认知' },
    { source: 1, subject: '林渡', excerpt: '林渡穿白衣，知道暗号，正伸手', kind: '未完动作' },
    { source: 1, subject: '清晨', excerpt: '清晨', kind: '时间' },
  ] },
]
const cause = [
  { excerpt: '车间里林渡看见大门开启。', kind: 'action', event: 1, event_excerpt: '大门开启', continuity: [
    { source: 2, subject: '按钮', excerpt: '按住按钮', kind: '必要条件' },
    { source: 3, subject: '钥匙', excerpt: '转动钥匙', kind: '必要条件' },
  ] },
  { excerpt: '原来只有码头上江涛按住按钮，', kind: 'action', boundary: '独立情境' },
  { excerpt: '同时林渡转动钥匙，', kind: 'action' },
  { excerpt: '才会让大门开启。', kind: 'note' },
  { excerpt: '江涛也看见同一次开门。', kind: 'action', event: 1, viewpoint: '江涛', boundary: '独立情境' },
]
const invalid = [...parts.slice(0, 2), { ...parts[2], excerpt: '随后林渡遇见江涛。', continuity: [
  { ...parts[2].continuity[0], kind: '前因' },
] }]
const misplaced = cause.map((part, i) => i === 3 ? { ...part, excerpt: '才会让警报响起。' } : part)
const cases = { 错误结果: misplaced, 错误因果: invalid, 共同条件: cause, 插叙: flashback, 状态: parts }
const plans = Object.fromEntries(Object.values(cases).map(rows => [source(rows), { parts: rows }]))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-continuity-', port: 16725, apiPort: 17725,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_SEMANTIC: JSON.stringify({ targeted: [{ index: 0, finding: '否定或条件变化' }] }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(plans),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, rows] of Object.entries(cases)) {
    const raw = source(rows)
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    for (const label of ['授权补查全文身份', '授权补查指代']) {
      await analyzeChapter(page, { id, api, send }, label)
    }
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    if (rows === invalid || rows === misplaced) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, /因果/)
      assert.deepEqual(await read(), before)
      console.log('rejected', task)
      continue
    }
    const { script_candidate: candidate } = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    const saved = (await read()).structured_script
    const [first, second, third] = saved.scenes.map(s => s.items[0].id)
    console.log(title, id, candidate.conversion.task_id)
    const { continuity, links } = saved.conversion
    if (rows === flashback) {
      assert.deepEqual(continuity.map(c => c.kind), ['空间位置', '外观', '认知', '未完动作', '时间'])
      assert.ok(continuity.every(c => c.source === first && c.target === third && raw.slice(c.start, c.end) === c.excerpt))
      continue
    }
    if (rows === cause) {
      assert.deepEqual(continuity.map(c => [c.kind, c.subject, c.source, c.target]), [
        ['必要条件', '按钮', second, first], ['必要条件', '钥匙', saved.scenes[1].items[1].id, first],
      ])
      assert.deepEqual(links.filter(l => l.field === 'event').map(l => [l.target, l.start]), [[first, 7], [third, 7]])
      await open()
      await page.getByRole('textbox', { name: '动作', exact: true }).first().fill('林渡不用转动钥匙也能开门。')
      await button(/核对清单/).click()
      await button(/^语义待查/).click()
      const { semantic_report: report } = await analyzeChapter(page, { id, api, send }, '授权定向核对')
      assert.ok(report.items[0].sources.some(s => s.excerpt === '按住按钮'))
      assert.ok(report.items[0].sources.some(s => s.excerpt === '转动钥匙'))
      await page.getByText(/否定或条件变化.*不用转动钥匙/).waitFor({ timeout: 3000 })
      assert.deepEqual((await read()).structured_script, saved)
      continue
    }
    assert.deepEqual(continuity, [
      { source: first, target: third, subject: '钥匙', excerpt: '林渡拿到钥匙', kind: '持有', start: 3, end: 9 },
      { source: second, target: third, subject: '江涛', excerpt: '江涛右手受伤', kind: '伤势', start: 13, end: 19 },
    ])
    await open()
    await button('查看动作出处').last().click()
    for (const label of ['第 1 场 · 持有 · 钥匙 · 林渡拿到钥匙', '第 2 场 · 伤势 · 江涛 · 江涛右手受伤']) {
      await page.getByText(label, { exact: true }).click({ timeout: 3000 })
      await button('查看动作出处').last().click()
    }
  }
} finally {
  await cleanup()
}
