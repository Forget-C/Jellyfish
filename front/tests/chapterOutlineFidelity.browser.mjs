import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const scenes = Array.from({ length: 40 }, (_, i) => '内景 仓库 镜头' + (i + 1) + '：特写，缓慢推近。').join('\n')
const dialogue = Array.from({ length: 30 }, (_, i) => '值班员说：“第' + (i + 1) + '组继续观察！”').join('')
const story = '昨天林渡离职。今天重新入职。电池过热且保护失效导致停机。停电之后警报响起，红灯亮。回忆里大门敞开。现在没有开门。假如复电。' + dialogue
const raw = story + scenes
const identities = [{ unit: 1, name: '林渡', excerpt: '林渡', reason: '具名', attributes: { kind: 'person' } }]
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const source = action => ({ ...quote(action), action })
const event = (excerpt, action = excerpt, story_time = '待定') => ({
  ...quote(excerpt), action, story_time, nature: '实际发生', layer: '现实', audience: '可见', participants: [],
})
const events = [event('昨天林渡离职', '离职', '昨天'), event('今天重新入职', '入职', '今天'),
  event('电池过热'), event('保护失效'), { ...event('停机'), causes: [
    { ...quote('电池过热且保护失效导致停机'), meaning: 'joint', sources: [source('电池过热'), source('保护失效')] },
  ] }, event('停电'), { ...event('警报响起'), time_links: [{ ...source('停电'), relation: '之后' }] },
  { ...event('回忆里大门敞开', '敞开'), layer: '回忆' },
  { ...event('现在没有开门', '开门'), nature: '否定' },
  { ...event('假如复电', '复电'), nature: '假设' },
  event(dialogue, '说')]
const valid = { summary: '林渡昨天离职，今天重新入职。电池过热与保护失效共同导致停机。', events: [1, 2, 3, 4, 5],
  views: [
    { event: 1, field: 'nature', value: '实际发生', when: '昨天', wording: '昨天离职' },
    { event: 2, field: 'nature', value: '实际发生', when: '今天', wording: '今天重新入职' },
    { event: 5, field: 'causes', value: 'joint', when: '待定', wording: '电池过热与保护失效共同导致停机' },
  ],
}
const revised = { ...valid, summary: '昨天离职的林渡今天重新入职。电池过热与保护失效共同导致停机。' }
const item = { kind: '剧情推进', text: '停电后警报响起。', events: [6, 7], views: [
  { event: 7, field: 'time_links', value: '之后', when: '待定', wording: '停电后警报响起' },
] }
const memory = { kind: '新信息', text: '回忆中大门敞开，现在没有开门，复电仍是假设。', events: [8, 9, 10], views: [
  { event: 8, field: 'layer', value: '回忆', when: '待定', wording: '回忆中大门敞开' },
  { event: 9, field: 'nature', value: '否定', when: '待定', wording: '现在没有开门' },
  { event: 10, field: 'nature', value: '假设', when: '待定', wording: '复电仍是假设' },
] }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-outline-fidelity-', port: 25668, apiPort: 28668,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [
      { excerpt: story, category: '剧情正文' }, { excerpt: scenes, category: '拍摄要求' },
    ] }),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events: [...events, event('红灯亮')] }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify(valid),
    CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify([
      { summary: '电池过热导致停机。', events: [3, 5] },
      { ...valid, items: [{ kind: '重要变化', text: '林渡一直在职', events: [1, 2] }] },
      { summary: '停电导致警报响起。', events: [6, 7], views: [
        { event: 7, field: 'causes', value: 'cause', when: '待定', wording: '停电导致警报响起' },
      ] },
      { gap: { start: raw.indexOf('停机'), reason: '缺少改变结局的依据' } },
      revised,
      { ...revised, items: [item, memory] },
    ]) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '转折', raw })
  const analyze = async (name, expected = 'succeeded') => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, expected, JSON.stringify(result))
    return result.error || result.result
  }
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  const facts = await analyze('分析剧情事实')
  assert.equal(facts.events.length, events.length, JSON.stringify(facts))
  const generated = await analyze('生成大纲')
  assert.equal(generated.outline.summary, valid.summary)
  assert.deepEqual(JSON.parse((await send(controls)).analysis_calls.at(-1)).events, facts.events)
  assert.match(await analyze('生成大纲', 'failed'), /共同条件/)
  assert.match(await analyze('生成大纲', 'failed'), /时段/)
  assert.match(await analyze('生成大纲', 'failed'), /因果/)
  assert.match(await analyze('生成大纲', 'failed'), /停机.*改变结局/)
  const after = (await send(studio + '/chapters/' + id)).understanding
  assert.deepEqual(after.events, facts.events)
  assert.deepEqual(after.outline, generated.outline)
  const update = await analyze('生成大纲')
  assert.equal(update.outline.summary, valid.summary)
  assert.equal(update.outline.proposal.summary, revised.summary)
  await page.getByRole('button', { name: '核对大纲更新' }).waitFor()
  assert.deepEqual(update.outline.events, generated.outline.events)
  assert.deepEqual((await send(studio + '/chapters/' + id)).understanding.outline, update.outline)
  const expanded = (await analyze('生成大纲')).outline
  assert.equal(expanded.summary, valid.summary)
  assert.equal(expanded.proposal.summary, revised.summary)
  assert.deepEqual(expanded.events, generated.outline.events)
  assert.deepEqual(expanded.proposal.items[0].events, facts.events.slice(5, 7))
  assert.deepEqual(expanded.proposal.items[1].events, facts.events.slice(7, 10))
  await analyze('分析剧情事实')
  const rechecked = (await send(studio + '/chapters/' + id)).understanding
  assert.equal(rechecked.events.length, events.length + 1)
  assert.equal(rechecked.events.at(-1).excerpt, '红灯亮')
  assert.deepEqual(rechecked.outline, expanded)
  console.log('大纲与条目保留各自依据，独立补交不改动原有概括')
} finally {
  await cleanup()
}
