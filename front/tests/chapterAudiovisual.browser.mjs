import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding, analyzeChapter } from './chapter-entry.mjs'

const parts = [
  { excerpt: '黑场。', kind: 'description' },
  { excerpt: '旁白响起：“明天。”', kind: 'sound', source: '旁白', boundary: '独立情境' },
  { excerpt: '传来三声钟响。', kind: 'sound', source: '钟', boundary: '独立情境' },
  { excerpt: '电子屏显示“05:00”。', kind: 'screen_text', carrier: '电子屏', boundary: '独立情境' },
]
const notes = [
  { excerpt: '黑场。', kind: 'description' },
  { excerpt: '风掀开窗帘。', kind: 'action' },
  { excerpt: '故事事实：窗户已破。', kind: 'note', category: '故事事实' },
  { excerpt: '场记：保持左侧破口。', kind: 'note', category: '场记' },
  { excerpt: '拍摄要求：不露窗外。', kind: 'note', category: '拍摄要求' },
  { excerpt: '窗帘落下。', kind: 'action' },
  { excerpt: '章末回顾：窗帘落下。', kind: 'note', category: '章末回顾' },
  { excerpt: '下集提示：玻璃碎裂。', kind: 'note', category: '下集提示' },
]
const intro = [{ excerpt: '人物介绍：代号黑场。', kind: 'note' }]
const invalid = [parts[0], { excerpt: '下集提示：车开了。', kind: 'action' }]
const wrong = [parts[0], { excerpt: '车开了。', kind: 'action', source: '车' }]
const unmatched = [parts[0], { excerpt: '车响。', kind: 'sound', source: '钟' }]
const source = rows => rows.map(p => p.excerpt).join('')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 's07-audiovisual-', port: 16719, apiPort: 17719,
  env: { JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities: [], empty: [{ unit: 1, excerpt: '黑场。', reason: '没有具体人物' }] }),
    CANVAS_BROWSER_NOVEL: JSON.stringify(Object.fromEntries([parts, notes, intro, invalid, wrong, unmatched]
      .map(plan => [source(plan), { parts: plan }]))), },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const url = origin + '/projects/canvas-project?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  for (const [title, rows, error] of [
    ['字幕', '字幕：黑场。'], ['旁白', '旁白：黑场。'], ['场头', '第2场 黑场。', /完整场次/], ['人物介绍', intro, /补写剧情/],
    ['预演', invalid, /穿插说明/], ['错类', wrong, /对应的内容类型/], ['声源错误', unmatched, /属性出处/],
    ['说明', notes], ['纯视听', parts],
  ]) {
    const raw = typeof rows === 'string' ? rows : source(rows)
    const { id, open } = await enterUnderstanding({ page, url, index: 2, title, raw })
    const read = () => send(studio + '/chapters/' + id)
    await button('剧本').click()
    await button('生成剧本').click()
    await analyzeChapter(page, { id, api, send }, '授权补查全文身份')
    const saving = page.waitForResponse(r => r.url().endsWith('/chapters/' + id) && r.request().method() === 'PATCH')
    await button('保存').click()
    assert.ok((await saving).ok())
    await page.waitForFunction(() => !document.body.innerText.includes('理解尚未保存'))
    const before = await read()
    await open()
    if (await button('生成剧本').count() === 0) await button('剧本').click()
    await button('生成剧本').click()
    await page.getByText(/小说分场可能/).waitFor({ timeout: 3000 })
    if (error) {
      const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
      await button('按原稿生成候选').click()
      const task = (await (await receipt).json()).data.task_id
      await button('取消分析').waitFor({ state: 'hidden' })
      const failed = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(failed.status, 'failed')
      assert.match(failed.error, error)
      assert.deepEqual(await read(), before)
      await button('返回原文核对').click()
      assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw)
      console.log(title, task)
      continue
    }
    const result = await analyzeChapter(page, { id, api, send }, '按原稿生成候选')
    const candidate = result.script_candidate
    assert.deepEqual(await read(), before)
    await button('应用到本机稿').click()
    if (title === '旁白') {
      assert.deepEqual(candidate.scenes.map(s => s.items.map(i => [i.kind, i.text])), [[['sound', '旁白：黑场。']]])
    } else if (title === '字幕') {
      assert.deepEqual(candidate.scenes.map(s => s.items.map(i => [i.kind, i.text])), [[['screen_text', '黑场。']]])
    } else if (rows === notes) {
      assert.equal(candidate.scenes.length, 1)
      assert.deepEqual(candidate.scenes[0].items.map(item => item.kind), ['description', 'action', 'note', 'note', 'note', 'action', 'note', 'note'])
      assert.deepEqual(candidate.scenes[0].items.filter(item => item.kind === 'note').map(item => item.attributes.category),
        ['故事事实', '场记', '拍摄要求', '章末回顾', '下集提示'])
    } else assert.deepEqual(candidate.scenes.map(s => [s.participants, s.location, s.items.map(i => [i.kind, i.text, i.attributes])]), [
      [[], '', [['description', '黑场。', {}]]],
      [[], '', [['sound', '旁白响起：“明天。”', { source: '旁白' }]]],
      [[], '', [['sound', '传来三声钟响。', { source: '钟' }]]],
      [[], '', [['screen_text', '电子屏显示“05:00”。', { carrier: '电子屏' }]]],
    ])
    await button('保存').click()
    await page.getByText('当前正式剧本', { exact: true }).waitFor()
    assert.deepEqual((await read()).structured_script.scenes, candidate.scenes)
    await open()
    if (rows === notes) {
      await button('查看说明类别出处').last().click()
      await button('从原处查看剧本').click()
      await page.getByText('第 1 场 · 叙事说明 · 下集提示：玻璃碎裂。', { exact: true }).waitFor({ timeout: 3000 })
      await button('阅读剧本').click()
      await page.getByText('作用范围 · 仅供下集衔接，不在本章演出', { exact: true }).waitFor({ timeout: 3000 })
    } else if (rows === parts) await button('查看文字载体出处').click()
    console.log(id, candidate.conversion.task_id)
  }
} finally {
  await cleanup()
}
