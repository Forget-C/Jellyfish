import assert from 'node:assert/strict'
import { enterUnderstanding } from './chapter-entry.mjs'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const early = '小夏取出怀表。'
const late = '店员解释这件东西是赝品。'
const empty = '片刻留白。'
const omitted = '店门突然落锁。'
const opening = early + empty + omitted
const raw = opening + '\n' + late
const identities = ['小夏', '怀表', '店员'].map((name, i) => ({
  name, unit: i === 2 ? 2 : 1, excerpt: name, attributes: { kind: i === 1 ? 'object' : 'person' }, reason: '原文具名',
}))
const references = [{ excerpt: '这件东西', targets: [1], role: '对象', reason: '承接取出的物件',
  certainty: '已确定', evidence: [early] }]
const event = { nature: '实际发生', layer: '现实', story_time: '当日', audience: '可见' }
const first = { ...event, start: 0, excerpt: early, action: '取出', participants: [
  { identity_id: 0, role: '行动者', start: 0, excerpt: '小夏' },
  { identity_id: 1, role: '物件', start: 4, excerpt: '怀表' },
] }
const second = { ...event, start: opening.length + 1, excerpt: late, action: '解释',
  participants: [{ identity_id: 2, role: '原说话者', start: opening.length + 1, excerpt: '店员' }],
  statement: { start: opening.length + 1 + 4, excerpt: '这件东西是赝品', scope: '当日', channel: '对话', stance: '肯定' } }
const { api, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-batch-gaps-', port: 15369, apiPort: 18369,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [opening, late].map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events: [second] }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events: [first],
      no_additions: [{ start: early.length, excerpt: empty, reason: '有意留白' }] }) },
})
try {
  const page = await device()
  page.setDefaultTimeout(15000)
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', result.error)
    return result.result
  }
  const url = origin + '/projects/canvas-project?tab=chapters'
  await enterUnderstanding({ page, url, index: 1, title: '跨段联系', raw })
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 3').waitFor()
  await analyze('逐处指代')
  const field = page.getByRole('textbox', { name: '章节原文', exact: true })
  for (const item of [second, first]) {
    const end = item === first ? opening.length : raw.length
    await field.evaluate((node, span) => { node.focus(); node.setSelectionRange(...span) }, [item.start, end])
    if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
    await page.getByLabel('剧情事实目标').selectOption('selection')
    const result = await analyze('分析剧情事实')
    assert.deepEqual(result.adopted_events, [[item.start, item.start + item.excerpt.length]])
  }
  await button('内容分类').click()
  await button('剧情事实').click()
  await button('核实为空 · 有意留白 · ' + empty).waitFor()
  await button('待核实的事实 · 核实有无新增 · ' + omitted).click()
  assert.deepEqual(await field.evaluate(el => [el.selectionStart, el.selectionEnd]), [early.length + empty.length, opening.length])
  await page.getByText('仅核对所选正文，其他范围未进入本次查漏', { exact: true }).waitFor()
  await button('内容分类').click()
  await button('核对疑问').click()
  const issue = page.locator('details').filter({ has: page.locator('summary', { hasText: '陈述缺少前文物件的联系' }) })
  await issue.locator('summary').click()
  await issue.getByRole('button', { name: early, exact: true }).click()
  assert.deepEqual(await field.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, early.length])
} finally {
  await cleanup()
}
