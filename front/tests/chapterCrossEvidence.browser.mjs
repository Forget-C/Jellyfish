import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const job = '林渡任甲厂顾问'
const space = '林渡位于东站右侧'
const scene = '老年林渡挥手，这次戴红帽，这几年戴蓝帽，一生常戴白帽'
const excluded = process.argv.includes('--exclude')
const cause = ['电池过热', ...(excluded ? ['拍摄要求：推近'] : []), '保护失效', '这两项共同导致停机'].join('。\n')
const repeat = '旁白重述先前的钟响'
const list = '在任顾问名单列明林渡属甲厂'
const raw = [job, space, scene, '钟响', repeat, cause, list].join('。\n') + '。'
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const identities = [
  { name: '林渡', unit: 1, attributes: { kind: 'person' },
    roles: [{ name: '老年', scope: '老年', reason: '原文明示', unit: 3, excerpt: '老年林渡' }] },
  { name: '甲厂', unit: 1, attributes: { kind: 'group' } },
  { name: '东站', unit: 2, attributes: { kind: 'place' } },
].map(row => ({ ...row, excerpt: row.name, reason: '具名' }))
const references = identities.flatMap(({ name }, i) => Array.from({ length: raw.split(name).length - 1 }, (_, j) => ({
  excerpt: name, occurrence: j + 1, role: '提及', targets: [i], certainty: '已确定',
  reason: '具名', evidence: [i === 2 ? space : (i === 0 && j === 2 ? '老年林渡' : job)], ...(i === 0 && j === 2 && { role_index: 0 }),
})))
const relation = { ...quote(job), source: 0, target: 1, code: 'employed', qualifiers: { position: '顾问' }, scope: '开场' }
const relations = [relation, { ...relation, reverse: true, source: 1, target: 0 },
  { ...relation, ...quote(list) },
  { ...quote(space), source: 0, target: 2, code: 'located', qualifiers: { condition: '右侧' }, scope: '开场' }]
const event = (excerpt, action = excerpt) => ({
  ...quote(excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [],
})
const events = [
  { ...event(scene, '挥手'), story_time: '老年', participants: [
    { start: raw.indexOf('老年林渡') + 2, excerpt: '林渡', identity_id: 0, role: '主体', features: [
      { kind: '外貌', detail: '红帽', duration: '瞬时', purpose: '辨认' },
      { kind: '外貌', detail: '蓝帽', duration: '阶段性', purpose: '辨认' },
      { kind: '外貌', detail: '白帽', duration: '长期', purpose: '辨认' },
    ] },
  ] },
  { ...event('钟响'), accounts: [{ ...quote(repeat), viewpoint: '旁白' }] }, event('电池过热'), event('保护失效'),
  { ...event('停机'), causes: [{ ...quote(cause), meaning: 'joint',
    sources: ['电池过热', '保护失效'].map(action => ({ ...quote(action), action })) }] },
]
const summary = '电池过热与保护失效共同导致停机。'
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-cross-', port: 31614, apiPort: 32614,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: raw.split('\n').map(excerpt =>
      excerpt.startsWith('拍摄要求') ? { excerpt, category: '拍摄要求', marker: '拍摄约束' } : { excerpt, category: '剧情正文' }) }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify({ summary, events: [3, 4, 5], assessments: [{ start: raw.indexOf(repeat), impact: '无新增', reason: '旁白只复述同一次钟响' }],
      views: [{ event: 5, field: 'causes', value: 'joint', when: '待定', wording: '共同导致停机' }] }) },
})
async function verify() {
  let page = await device()
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const project = await send(studio + '/projects', { id: 'cross', name: '跨段证据', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const { id } = await enterUnderstanding({ page, url, index: 2, title: '停机记录', raw })
  const chapter = studio + '/chapters/' + id
  const button = name => page.getByRole('button', { name, exact: true })
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
    await button(name).click()
    const task = (await (await receipt).json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    if (excluded && name === '分析剧情事实') {
      assert.equal(result.status, 'failed')
      assert.match(result.error, /剧情事实的分类、出处和逐处所指/)
      assert.equal((await send(chapter)).understanding.events?.length ?? 0, 0)
      return null
    }
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading.identities
  assert.equal((await analyze('逐处指代')).reference_progress.verified.length, 7)
  const facts = await analyze('分析剧情事实')
  if (excluded) return
  assert.deepEqual(facts.relations.map(r => [r.excerpt, r.source, r.target, r.qualifiers]), [
    [job, people[0].id, people[1].id, { position: '顾问' }],
    [space, people[0].id, people[2].id, { condition: '右侧' }],
    [list, people[0].id, people[1].id, { position: '顾问' }],
  ])
  assert.deepEqual(facts.events.map(e => e.action), ['挥手', '钟响', '电池过热', '保护失效', '停机'])
  assert.deepEqual(facts.events.flatMap(e => e.causes ?? []).map(c => [c.meaning, ...c.sources.map(s => s.action)]),
    [['joint', '电池过热', '保护失效']])
  const [actor] = facts.events[0].participants
  assert.equal(actor.role_id, people[0].roles[0].id)
  assert.deepEqual(actor.features.map(f => [f.detail, f.duration]), [['红帽', '瞬时'], ['蓝帽', '阶段性'], ['白帽', '长期']])
  const outline = (await analyze('生成大纲')).outline
  assert.equal(outline.summary, summary)
  assert.deepEqual(outline.events.map(r => r.excerpt), ['电池过热', '保护失效', '停机'])
  assert.equal(outline.events[2].causes[0].excerpt, cause)
  const calls = (await send(controls)).analysis_calls.map(value => JSON.parse(value))
  assert.equal(calls.length, 5)
  assert.equal(calls[0].raw_text, raw)
  assert.deepEqual(calls[1].units.map(row => row.text), raw.split('\n'))
  assert.deepEqual(calls[4].questions.map(q => q.excerpt), [repeat + '。'])
  await button('剧情事实').click()
  const field = page.getByRole('textbox', { name: '章节原文', exact: true })
  await field.evaluate((el, start) => { el.focus(); el.setSelectionRange(start, start + 1) }, raw.indexOf('挥手'))
  await page.getByText('所选原文的行动').waitFor()
  for (const label of ['红帽 · 瞬时', '蓝帽 · 阶段性', '白帽 · 长期']) {
    await button('老年 · 外貌 · ' + label + ' · 辨认').click()
    assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), scene)
  }
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const decision = { action: '补充适用限制', reason: '仅在开场介绍职务' }
  await send(chapter, { relation_decisions: [{ ...decision, evidence: facts.relations.filter(r => r.code === 'employed') }] }, 'PATCH')
  let edited = raw
  for (const withdrawn of [repeat, list, '保护失效']) {
    edited = edited.replace(withdrawn + '。', '')
    await send(chapter, { raw_text: edited }, 'PATCH')
    await page.context().close()
    page = await device()
    track(page)
    await page.goto(url)
    await button(/停机记录 · 编辑章节/).click()
    await button('故事理解').click()
    const saved = await send(chapter)
    assert.equal(saved.raw_text, edited)
    const state = saved.understanding
    assert.deepEqual(state, (await send(chapter + '/history'))[0].understanding)
    assert.equal(state.references.filter(r => r.start === raw.indexOf('甲厂')).length, 1)
    assert.deepEqual(state.relations[0].decision, decision)
    assert.ok(!state.relations[0].needs_review)
    assert.equal(Boolean(state.relations[2].needs_review), withdrawn !== repeat, withdrawn)
    assert.deepEqual(state.relations[1], facts.relations[1])
    assert.deepEqual(state.events[0], facts.events[0])
    assert.ok(!state.events[2].needs_review)
    assert.equal(Boolean(state.events[3].needs_review), withdrawn === '保护失效')
    assert.ok(!state.events[4].needs_review)
    assert.equal(Boolean(state.events[4].causes[0].needs_review), withdrawn === '保护失效')
    assert.equal(state.events[1].accounts[0].needs_review, true)
    assert.ok(!state.events[1].needs_review)
    assert.equal(state.outline.summary, summary)
    assert.equal(Boolean(state.outline.needs_review), withdrawn === '保护失效', withdrawn + ' 大纲')
  }
  assert.equal((await send(controls)).analysis_calls.length, 5)
}

try {
  await verify()
} finally {
  await cleanup()
}
