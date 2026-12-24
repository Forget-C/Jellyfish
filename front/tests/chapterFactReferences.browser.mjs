import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡扶着周宁。他扶起他，扶人者身穿蓝衣，松了手。他拿走自己的手机，桌上亮着台灯。蒙面人推门。黑衣人是林渡，此时不露脸。黑衣人转身。来者没看清。另一个人是谁故意不说明。有人走过。另一位林先生带来雨伞，林渡还在屋里。屋里人称林渡为林工。'
const identities = ['林渡', '周宁', '手机', '台灯', '蒙面人'].map((name, i) => ({
  unit: 1, name, excerpt: i ? name : '林渡扶着', attributes: { kind: [2, 3].includes(i) ? 'object' : 'person' }, reason: '直接出现',
}))
identities[0].aliases = [{ unit: 1, excerpt: '林工', conditions: { place: '屋里' } }]
identities[0].roles = [{ name: '屋里的人', unit: 1, excerpt: '林渡还在屋里', scope: '屋内', reason: '屋内' }]
const references = [
  ...['他', '他', '松了手'].map((excerpt, i) => ({ excerpt, occurrence: i === 1 ? 2 : 1, targets: [i === 1 ? 1 : 0],
    role: i === 1 ? '客体' : '主体', certainty: '已确定', reason: '扶人动作承接', evidence: ['林渡扶着周宁'] })),
  { excerpt: '他', occurrence: 3, targets: [0, 1], role: '主体', certainty: '多候选', reason: '两人都可能拿手机', evidence: ['林渡扶着周宁'] },
  { excerpt: '黑衣人', occurrence: 2, role: '主体', reason: '身份明确', targets: [0], concealed: true, evidence: ['黑衣人是林渡', '此时不露脸'], certainty: '已确定' },
  { excerpt: '来者', role: '主体', reason: '没看清', targets: [], evidence: ['来者没看清'], certainty: '未知' },
  { excerpt: '另一个人', role: '主体', reason: '原文留白', targets: [], origin: '原文明示', evidence: ['另一个人是谁故意不说明'], certainty: '有意留白' },
]
const event = (excerpt, action, ...people) => ({
  start: raw.indexOf(excerpt), excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: people.map(([identity_id, word, offset], i) => ({
    identity_id, role: i ? '客体' : '主体', start: raw.indexOf(excerpt) + offset, excerpt: word,
  })),
})
const events = [
  event('他扶起他，扶人者身穿蓝衣', '扶起', [0, '他', 0], [1, '他', 3]),
  event('松了手', '松', [0, '松了手', 0]),
  event('他拿走自己的手机', '拿走', [0, '他', 0], [2, '手机', 6]),
  event('桌上亮着台灯', '亮着', [3, '台灯', 4]),
  event('蒙面人推门', '推门', [4, '蒙面人', 0]),
  event('黑衣人转身', '转身', [0, '黑衣人', 0]),
]
events[0].participants[0].features = [{ kind: '外貌', detail: '蓝衣', purpose: '辨认', duration: '阶段性' }]
const watched = event('林渡扶着周宁', '扶着', [0, '林渡扶着', 0], [1, '周宁', 4])
const relations = [0, 1].map(source => ({
  code: 'owns', source, target: 2, start: events[2].start, excerpt: events[2].excerpt, scope: '进门时',
}))
const waits = [
  ['来者没看清', '来者', '状态'], ['另一个人是谁故意不说明', '另一个人', '关系'],
  ['有人走过', '有人', '行动'], ['他扶起他，扶人者身穿蓝衣', '他', '具体阶段'],
].map(([excerpt, anchor, need]) => ({ start: raw.indexOf(excerpt), excerpt, need,
  anchor: { start: raw.indexOf(excerpt), excerpt: anchor } }))
const clue = '另一位林先生带来雨伞，林渡还在屋里'
for (const word of ['另一位林先生', '雨伞']) {
  waits.push({ start: raw.indexOf(clue), excerpt: clue, need: '行动',
    anchor: { start: raw.indexOf(word), excerpt: word },
    clue: word === '雨伞' ? { reason: '遗漏物件', impact: '带来什么' }
      : { reason: '同姓另有人', impact: '谁带来雨伞', candidates: [0], counter: '林渡还在屋里' } })
}
references[3].explanation_ids = ['camera']
const corrected = references.map((row, i) => i === 3
  ? { ...row, certainty: '已确定', targets: [0], evidence: ['林渡扶着周宁'], reason: '承接林渡松手' } : row)
corrected[0] = { ...references[0], targets: [0, 1], certainty: '多候选', reason: '首个他不能确定' }
corrected[2] = { ...references[2], targets: [1], reason: '松手的是被扶者' }
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-fact-refs-', port: 15308, apiPort: 18308,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: [...events, { ...watched, participants: watched.participants.slice(0, 1) }], waits, relations }),
    CANVAS_BROWSER_RECHECK_REFERENCES: JSON.stringify(corrected),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events: [events[2], watched] }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('逐处等待')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  await send(chapter, { source_explanations: ['两个人都在屋里', '窗外下雨'].map((text, i) => ({
    id: i ? 'rain' : 'camera', text, source_version: createHash('sha256').update(raw).digest('hex'), policy_version: 2,
  })) }, 'PATCH')
  const open = async () => {
    await page.goto(url)
    await button(/逐处等待 · 编辑章节/).click()
    await button('故事理解').click()
  }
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
  await open()
  await button('内容分类').click()
  await analyze('仅内容分类')
  await button('故事身份').click()
  await analyze('仅全文身份')
  await button('自动身份 5').waitFor()
  const refs = (await analyze('逐处指代')).references
  assert.equal(refs.length, 7, JSON.stringify(refs))
  const before = await send(chapter)
  assert.equal(before.understanding.identity_reading.identities[0].aliases[0].excerpt, '林工')
  assert.equal(before.understanding.identity_reading.identities[0].roles[0].name, '屋里的人')
  const calls = async () => (await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls
  const count = (await calls()).length
  const first = await analyze('分析剧情事实')
  assert.equal((await calls()).length, count + 1)
  const after = await send(chapter)
  assert.deepEqual(after.source_identities, before.source_identities)
  for (const key of ['identity_reading', 'story_roles', 'source_mentions', 'references']) {
    assert.deepEqual(after.understanding[key], before.understanding[key])
  }
  assert.deepEqual(first.events.map(row => row.action), ['扶着', '扶起', '松', '亮着', '推门', '转身'])
  assert.deepEqual(first.events[1].participants.map(p => p.name), ['林渡', '周宁'])
  assert.equal(first.events[2].participants[0].name, '林渡')
  assert.equal(first.events[5].participants[0].name, '黑衣人')
  assert.equal(first.fact_waits[0].excerpt, '他拿走自己的手机')
  assert.match(first.fact_waits[0].reason, /两人都可能拿手机/)
  assert.deepEqual(first.relations ?? [], [])
  assert.deepEqual(first.fact_waits.map(row => row.status), ['多候选', '待核对', '无法判断', '有意留白', '未处理', '身份线索', '身份线索', '多候选'])
  assert.equal(first.fact_waits[7].need, '关系')
  assert.deepEqual((await send(chapter)).understanding.fact_waits, first.fact_waits)
  await button('剧情事实').click()
  await page.getByText(/两人都可能拿手机/).first().waitFor()
  await button('故事身份').click()
  await page.getByRole('complementary', { name: '理解结果' }).getByRole('button', { name: '待核对', exact: true }).first().click()
  const questions = page.getByRole('region', { name: '当前疑问' })
  const review = questions.locator('details').filter({ hasText: '他拿走自己的手机 · 行动' })
  assert.equal(await review.count(), 1)
  await review.locator('summary').click()
  assert.match(await review.innerText(), /林渡.*周宁/)
  assert.match(await review.innerText(), /依据不足/)
  assert.match(await review.innerText(), /补充解释.*两个人都在屋里/)
  assert.doesNotMatch(await review.innerText(), /窗外下雨/)
  await review.getByRole('button', { name: /林渡扶着周宁/ }).click()
  await button('返回判断').click()
  assert.equal(await review.locator('summary').isVisible(), true)
  assert.match(await questions.innerText(), /另一个人是谁故意不说明 · 关系.*有意留白/)
  assert.equal((await calls()).length, count + 1)
  const problem = page.locator('details').filter({ hasText: '谁带来雨伞' }).last()
  await problem.locator('summary').click()
  assert.match(await problem.innerText(), /另一位林先生带来雨伞/)
  assert.match(await problem.innerText(), /候选.*林渡/)
  assert.match(await problem.innerText(), /反证.*林渡还在屋里/)
  await page.getByText(/遗漏物件.*带来什么/).first().waitFor()
  await problem.getByRole('button', { name: '暂缓', exact: true }).click()
  assert.match(await problem.locator('summary').innerText(), /暂缓/)
  await problem.getByRole('button', { name: '继续核对' }).click()
  await problem.getByRole('button', { name: '返回故事身份' }).click()
  assert.equal(await button('故事身份').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).evaluate(node =>
    node.value.slice(node.selectionStart, node.selectionEnd)), '另一位林先生')
  await button('返回判断').click()
  await problem.locator('summary').waitFor()
  assert.equal(await problem.getAttribute('open'), '')
  assert.equal((await calls()).length, count + 1)
  const missing = questions.locator('details').filter({ hasText: '行动是否漏列参与者？' })
  await missing.locator('summary').click({ timeout: 3000 })
  assert.match(await missing.innerText(), /扶着.*周宁/)
  assert.equal(await missing.getByRole('button', { name: '返回故事身份' }).count(), 0)
  await missing.getByRole('button', { name: '核对剧情事实' }).click()
  assert.equal(await button('剧情事实').getAttribute('aria-pressed'), 'true')
  await button('返回判断').click()
  await missing.locator('summary').waitFor()
  assert.deepEqual((await send(chapter)).understanding, after.understanding)
  const updated = (await analyze('逐处指代')).references
  assert.equal(updated.find(row => row.start === events[2].start).certainty, '已确定')
  const revised = (await send(chapter)).understanding
  assert.equal(revised.events[2].participants[0].name, '周宁')
  assert.equal(revised.events[2].participants[0].identity_id, first.events[1].participants[1].identity_id)
  // 较弱的多候选不能冲掉已确定的指代。
  assert.deepEqual(revised.events[1], first.events[1])
  assert.deepEqual(revised.events.slice(3), first.events.slice(3))
  await page.getByRole('textbox', { name: '章节原文', exact: true }).evaluate((node, start) => {
    node.focus()
    node.setSelectionRange(0, start + 8)
  }, events[2].start)
  if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
  await page.getByLabel('剧情事实目标').selectOption('update')
  const next = await analyze('分析剧情事实')
  assert.deepEqual(next.adopted_events, [[0, 6], [events[2].start, events[2].start + 8]])
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  assert.deepEqual(JSON.parse(controls.analysis_calls.at(-1)).resolved_waits, [first.fact_waits[0], first.fact_waits[7]])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = await send(chapter)
  assert.equal(saved.raw_text, raw)
  assert.deepEqual(saved.understanding.relations ?? [], [])
  assert.deepEqual(saved.understanding.events, [next.events[0], ...revised.events.slice(1), next.events[1]])
  assert.deepEqual(next.events[0].participants.map(p => p.name), ['林渡', '周宁'])
  assert.deepEqual(saved.understanding.identity_reading, before.understanding.identity_reading)
  assert.deepEqual(saved.understanding.fact_waits.slice(0, 6), first.fact_waits.slice(1, 7))
  assert.equal(saved.understanding.fact_waits.length, 7)
  assert.match(saved.understanding.fact_waits.at(-1).reason, /仍需独立关系依据/)
  await open()
  await button('剧情事实').click()
  const result = page.getByRole('complementary', { name: '理解结果' })
  await result.getByText('补充解释 · 两个人都在屋里', { exact: true }).waitFor()
  assert.doesNotMatch(await result.innerText(), /窗外下雨/)
  const revisedReading = async raw_text => (await send(chapter + '/identity-preview', { raw_text })).understanding
  const spaced = await revisedReading(raw.replace('。他扶起', '。\n\n他扶起'))
  assert.equal(spaced.references[0].start, 9)
  assert.ok(!spaced.references[0].needs_review, JSON.stringify(spaced.references[0]))
  const lifted = spaced.events.find(row => row.action === '扶起')
  assert.ok(!lifted.needs_review)
  assert.deepEqual(lifted.participants.map(p => p.start), [9, 12])
  const switched = await revisedReading(raw.replace('林渡扶着周宁', '周宁扶着林渡'))
  assert.equal(switched.references[0].needs_review, true)
  assert.equal(switched.events.find(row => row.action === '扶起').needs_review, true)
  assert.deepEqual(switched.events.find(row => row.action === '亮着'), first.events[3])
  const repeated = await revisedReading(raw.slice(0, raw.indexOf('蒙面人推门')) + raw)
  assert.equal(repeated.references[0].needs_review, true, JSON.stringify(repeated.references[0]))
  assert.deepEqual((await send(chapter)).understanding, saved.understanding)
  const change = { source: first.events[2].participants[0].identity_id, target: 'other',
    move: [{ start: raw.indexOf('林工'), end: raw.indexOf('林工') + 2, excerpt: '林工' }], reason: '林工另有其人' }
  const preview = await send(chapter + '/identity-preview', { identity_changes: [change] })
  const concealed = preview.understanding.events.find(row => row.action === '转身')
  assert.equal(concealed.participants.length, 1)
  assert.equal(concealed.participants[0].needs_review, true)
  assert.equal(concealed.participants[0].reference_issue, '归属待核对')
  assert.equal(concealed.participants[0].excerpt, '黑衣人')
  assert.deepEqual(preview.understanding.events[2], revised.events[2])
  await button('核对疑问').click()
  assert.equal(await missing.count(), 0)
  const stage = questions.locator('details').filter({ hasText: '他扶起他，扶人者身穿蓝衣 · 具体阶段' })
  await stage.locator('summary').click()
  const initialCalls = (await calls()).length
  await stage.getByRole('button', { name: '核对此处指代' }).click({ timeout: 3000 })
  assert.equal(await result.locator('section.chapter-classification').count(), 1)
  await result.getByLabel('仅此处指向').selectOption({ label: '周宁' })
  await button('返回判断').click()
  await stage.getByText(/原判.*周宁/).first().waitFor()
  assert.match(await stage.innerText(), /具体阶段.*待核对/)
  const other = result.locator('section.chapter-classification').filter({ hasText: '第 11–11 字' })
  await other.getByText('查看依据与反证').click()
  await other.getByLabel('确定程度').selectOption('有意留白')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const manual = await send(chapter)
  const decisions = manual.source_identities.flatMap(item => item.references ?? []).sort((a, b) => a.start - b.start)
  assert.deepEqual(decisions.map(ref => [ref.start, ref.certainty ?? '已确定', ref.targets]), [
    [7, '已确定', [first.events[1].participants[1].identity_id]], [10, '有意留白', []],
  ])
  const [actor, patient] = manual.understanding.events.find(row => row.action === '扶起').participants
  assert.equal(actor.name, '周宁')
  assert.equal(actor.features[0].detail, '蓝衣')
  assert.equal(patient.reference_issue, '归属待核对')
  assert.deepEqual(manual.understanding.events.find(row => row.action === '亮着'), first.events[3])
  assert.equal((await calls()).length, initialCalls)
} finally {
  await cleanup()
}
