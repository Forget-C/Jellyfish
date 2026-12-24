import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const classifications = [
  { excerpt: '林渡进门。', category: '剧情正文' },
  { excerpt: '他递出眼镜。', category: '剧情正文' },
  { excerpt: '第1页', category: '文档信息' },
  { excerpt: '镜01', category: '剧本结构', marker: '镜号' },
  { excerpt: '｜建议近景', category: '拍摄要求', marker: '明示拍法' },
  { excerpt: '｜场记：林渡递出的是借来的眼镜。', category: '连续性说明', scope: '镜01' },
  { excerpt: '眼镜是借来的。', category: '背景设定' },
  { excerpt: '镜01', category: '剧本结构', marker: '镜号' },
  { excerpt: '｜固定', category: '拍摄要求', marker: '明示拍法' },
  { excerpt: '上集回顾：林渡递出眼镜。', category: '连续性说明', scope: '上集' },
]
const lines = classifications.map(row => row.excerpt)
const raw = [...lines.slice(0, 3), lines.slice(3, 7).join(''), lines.slice(7, 9).join(''), lines[9]].join('\n')
const note = { start: raw.indexOf('｜场记'), excerpt: lines[5], viewpoint: '场记' }
const recap = { start: raw.indexOf('上集'), excerpt: lines[9], viewpoint: '上集回顾' }
const identities = ['林渡', '眼镜'].map((name, i) => ({
  roles: i ? [] : [{ name: '递送员', scope: '进门时', reason: '承担递送', unit: 1, excerpt: '林渡进门' }],
  unit: i + 1, name, excerpt: name, attributes: { kind: i ? 'object' : 'person' }, reason: '直接出现',
}))
const mentions = [{ unit: 2, excerpt: '眼镜', kind: '称谓', candidates: [
  { target: 1, evidence: { unit: 2, excerpt: '眼镜' }, reason: '原文明示', uncertainty: '未指明归属' },
] }]
const references = [{ excerpt: '他', targets: [0], role: '主体', reason: '承接前句',
  certainty: '已确定', evidence: [lines[0]] }]
const events = [{ start: 6, excerpt: lines[1], action: '递出', accounts: [note, recap], nature: '实际发生', layer: '现实',
  story_time: '进门后', audience: '可见', participants: [
    { identity_id: 0, role: '递交者', start: 6, excerpt: '他' },
    { identity_id: 1, role: '物件', start: 9, excerpt: '眼镜' },
  ] }]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-fact-uses-', port: 15409, apiPort: 18409,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions) },
})
const page = await device()
page.setDefaultTimeout(15000)
const { send } = storyboardRequests(page)
const button = name => page.getByRole('button', { name, exact: true })
const field = name => page.getByRole('textbox', { name, exact: true })
const url = origin + '/projects/canvas-project?tab=chapters'
const controls = async () => (await page.request.get(api + '/test/runtime-controls')).json()
try {
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('混合场记')
  await field('章节原文').fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const id = (await (await created).json()).data.id
  await page.goto(url)
  await button(/混合场记 · 编辑章节/).click()
  await button('故事理解').click()
  const receipts = []
  const analyze = async (name, expected = 'succeeded') => {
    if (name !== '分析剧情事实' && !await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    receipts.push(result.result)
    assert.equal(result.status, expected, result.error)
  }
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 2').waitFor()
  await analyze('逐处指代')
  await button('分析设置').click()
  await page.getByLabel('剧情事实目标').selectOption('first')
  await analyze('分析剧情事实')
  assert.deepEqual(receipts[3].fact_target, { mode: 'first' })
  const event = receipts[3].events[0]
  assert.deepEqual(event.accounts, [{ ...note, end: raw.indexOf(lines[6]) }, { ...recap, end: raw.length }])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const chapter = await send(studio + '/chapters/' + id)
  assert.deepEqual(chapter.understanding.events, [event])
  const calls = (await controls()).analysis_calls.map(JSON.parse)
  assert.deepEqual(calls[0].units.map(([start, end]) => raw.slice(start, end)), raw.split('\n'))
  assert.deepEqual(calls[0].structure.map(row => [row.start, row.marker, row.camera]), [
    [raw.indexOf('镜01'), '镜01', '建议近景'], [raw.lastIndexOf('镜01'), '镜01', '固定'],
  ])
  assert.deepEqual(calls.at(-1).classifications.map(row => row.excerpt), lines.filter(line => line !== '第1页'))
  assert.equal(calls.at(-1).raw_text, raw.replace('第1页', '   '))
  assert.deepEqual(chapter.source_classifications.map(row => row.excerpt), lines)
  for (const row of chapter.source_classifications) assert.equal(raw.slice(row.start, row.end), row.excerpt)
  await page.goto(url)
  await button(/混合场记 · 编辑章节/).click()
  await button('故事理解').click()
  await button('内容分类').click()
  await button('剧情事实').click()
  await field('章节原文').evaluate(el => { el.focus(); el.setSelectionRange(6, 7) })
  await button('待核对').click()
  const sources = page.locator('details').filter({ hasText: '递出 · 发生时间 · 进门后' })
  await sources.locator('summary').click()
  await sources.getByText(/连续性说明 · 上集回顾 · 讲述时间 · 待定/).waitFor()
  await button('剧情事实').click()
  await button('场记 · ' + lines[5]).click()
  assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [note.start, raw.indexOf(lines[6])])
  await button('返回判断').click()
  await button('内容分类').click()
  for (const text of [lines[9], lines[1]]) {
    const card = page.locator('.chapter-classification').filter({ hasText: text }).last()
    await card.getByRole('combobox', { name: '排除用途', exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('剧情事实', { exact: true }).click()
    await card.getByRole('blockquote').click()
    await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' })
  }
  await button('剧情事实').click()
  await button('待核对 · ' + lines[9]).click()
  assert.deepEqual(await field('章节原文').evaluate(el => [el.selectionStart, el.selectionEnd]), [recap.start, raw.length])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const revised = await send(studio + '/chapters/' + id)
  assert.ok(revised.source_classifications.at(-1).exclude.includes('剧情事实'))
  assert.deepEqual(revised.understanding.references, chapter.understanding.references)
  await page.goto(url)
  await button(/混合场记 · 编辑章节/).click()
  await button('故事理解').click()
  await button('分析设置').click()
  await page.getByLabel('剧情事实目标').selectOption('full')
  await analyze('分析剧情事实', 'failed')
  const again = JSON.parse((await controls()).analysis_calls.at(-1))
  assert.ok(again.classifications.at(-1).exclude.includes('剧情事实'))
  assert.equal(again.raw_text.slice(recap.start), recap.excerpt)
  assert.deepEqual((await send(studio + '/chapters/' + id)).understanding.events, revised.understanding.events)
} finally {
  await cleanup()
}
