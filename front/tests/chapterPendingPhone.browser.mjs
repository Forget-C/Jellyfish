import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter } from './chapter-entry.mjs'

import { raw as original, classifications as base, identities, mentions, references as known, events as actions } from './chapter-reference-manuscript.mjs'
const challenge = process.argv.includes('--challenge')
const raw = original.replace('西侧的他拿走', '他拿走')
const lines = raw.split('\n').filter(Boolean)
const classifications = base.map((row, i) => ({ ...row, excerpt: lines[i] }))
const references = [...known.slice(0, -1), {
  excerpt: '他', occurrence: 4, targets: [0, 1], role: '主体', certainty: '多候选',
  reason: '两人各有一部手机，未说明谁拿走', evidence: ['东侧的林先生和西侧的林先生各有一部手机'],
}]
const excerpt = '他拿走了自己的手机'
const start = raw.indexOf(excerpt)
const events = structuredClone(actions)
events[4].excerpt = excerpt
events[5].start -= 3
for (const row of events.slice(4)) for (const p of row.participants) p.start -= 3
const relations = [{ start, excerpt, code: 'owns', source: 1, target: 3, scope: '拿走时' }]
const waits = ['行动', '关系'].map(need => ({ start, excerpt, need, anchor: { start, excerpt: '他' } }))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-phone-', port: challenge ? 31617 : 31607, apiPort: challenge ? 32617 : 32607,
  env: { CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities, comparisons: [{ unit: 13, left: 1, right: 2, excerpt: '东侧黑衣林渡和西侧白衣林舟都在场', basis: '明确不同', reason: '同时分处东西' }] }),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions), CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: events.filter(row => row.action !== '拿走'), waits }),
    CANVAS_BROWSER_RECHECK_REFERENCES: JSON.stringify([...references.slice(0, -1), {
      ...references.at(-1), targets: [0], certainty: '已确定', reason: '承接前句挥手者', evidence: ['东侧的他挥手'],
    }]),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
      { claim: relations[0], kind: '客观归属', reason: '自己的手机，所指已明确', counter: [] },
    ] }),
    CANVAS_BROWSER_UPDATED_FACTS: JSON.stringify({ events: [events[4]], relations }) },
})
try {
  let page = await device()
  page.setDefaultTimeout(10000)
  const controls = api + '/test/runtime-controls'
  const { send, track } = storyboardRequests(page, controls)
  const calls = async () => ((await send(controls)).analysis_calls ?? []).map(value => JSON.parse(value))
  const project = await send(studio + '/projects', { id: 'mixed', name: '补稿测试', style: '真人都市' })
  const url = origin + '/projects/' + project.id + '?tab=chapters'
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => page.getByRole('textbox', { name, exact: true })
  const editor = () => field('章节原文')
  const selection = () => editor().evaluate(el => [el.selectionStart, el.selectionEnd])
  const open = async (tab = page) => {
    await tab.goto(url)
    await tab.getByRole('button', { name: /江边 · 编辑章节/ }).click()
  }
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await field('章节名称').fill('江边')
  const id = await createChapter(page, false)
  const path = studio + '/chapters/' + id
  await open()
  await editor().fill(raw)
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.equal((await send(path)).raw_text, raw)
  assert.deepEqual(await calls(), [])
  await button('故事理解').click()
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    const receipt = page.waitForResponse(r => r.url().endsWith('/' + id + '/analysis/tasks'))
    await button(name).click()
    const response = await receipt
    assert.ok(response.ok(), await response.text())
    const task = (await response.json()).data.task_id
    await button('取消分析').waitFor({ state: 'hidden' })
    const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
    assert.equal(result.status, 'succeeded', JSON.stringify(result))
    return result.result
  }
  await analyze('仅内容分类')
  const [first] = await calls()
  assert.equal(first.raw_text, raw)
  assert.deepEqual(first.structure.map(row => row.marker), ['镜01', '镜07', '镜01'])
  await button('故事身份').click()
  const identity = await analyze('仅全文身份')
  await button('自动身份 5').waitFor()
  const refs = await analyze('逐处指代')
  const facts = await analyze('分析剧情事实')
  const received = await calls()
  assert.equal(received.length, 4)
  assert.deepEqual(received[1].units.map(row => row.text), lines)
  assert.equal(received[3].raw_text, raw)
  assert.deepEqual(received[3].classifications.map(row => row.excerpt), lines)

  assert.deepEqual(facts.events.map(e => e.action), ['敲门', '扶住', '摆着', '挥手', '点头'])
  assert.deepEqual(facts.relations ?? [], [])
  assert.equal(facts.events[3].participants[0].name, '林渡')
  assert.equal(facts.events[2].participants[0].name, '木桌')
  assert.deepEqual(facts.fact_waits.map(w => [w.excerpt, w.need, w.status]), [[excerpt, '行动', '多候选'], [excerpt, '关系', '多候选']])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await page.context().close()
  page = await device()
  page.setDefaultTimeout(18000)
  track(page)
  await open()
  assert.equal(await editor().inputValue(), raw)
  const saved = (await send(path)).understanding
  assert.deepEqual(saved.events, facts.events)
  assert.deepEqual(saved.fact_waits, facts.fact_waits)
  assert.deepEqual(saved.references, refs.references)
  const inspectReference = async tab => {
    await tab.getByRole('button', { name: '故事理解', exact: true }).click()
    await tab.getByRole('button', { name: '核对疑问', exact: true }).click()
    const review = tab.getByRole('region', { name: '当前疑问' }).locator('details').filter({ hasText: excerpt + ' · 行动' })
    await review.locator('summary').click()
    assert.match(await review.innerText(), /林渡或林舟/)
    assert.match(await review.innerText(), /依据不足，请补充解释或核对所指/)
    await review.getByRole('button', { name: '核对此处指代' }).click()
    const result = tab.getByRole('complementary', { name: '理解结果' })
    return { review, result }
  }
  const rival = challenge && process.env.CANVAS_BROWSER_DATABASE_URL ? await device() : null
  const note = '先核对东侧挥手者'
  if (rival) {
    await open(rival)
    assert.equal(await rival.getByRole('textbox', { name: '章节原文' }).inputValue(), raw)
    const { result: panel } = await inspectReference(rival)
    await panel.getByLabel('仅此处指向').selectOption({ label: '林渡' })
    await panel.getByText(/指向与排除/).click()
    await panel.getByLabel('补充解释').fill(note)
  }
  const { review, result } = await inspectReference(page)
  await result.getByLabel('仅此处指向').selectOption({ label: '林舟' })
  if (challenge) {
    await result.getByText(/指向与排除/).click()
    await result.getByLabel('排除林渡').check()
    await result.getByLabel('补充解释').fill('挥手和拿手机分别由两人完成')
    await result.getByText('重新开放').click()
    await page.locator('.ant-popconfirm').getByRole('button', { name: /取.*消/ }).click()
    assert.deepEqual((await send(path)).understanding, saved)
  }
  assert.match(await result.innerText(), /影响当前选段/)
  assert.match(await result.innerText(), /核对选段 · 173 · 关系/)
  await button('返回判断').click()
  assert.match(await review.innerText(), /原判 · 林舟/)
  const saveDecision = async tab => {
    const receipt = tab.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/chapters/' + id))
    await tab.getByRole('button', { name: '保存', exact: true }).click()
    return receipt
  }
  const accepted = await saveDecision(page)
  assert.equal(accepted.status(), 200)
  await page.getByText('章节已保存').waitFor()
  if (rival) {
    const rejected = await saveDecision(rival)
    assert.equal(rejected.status(), 409)
    await rival.getByText('正式章节已更新', { exact: true }).first().waitFor()
    assert.equal(await rival.getByLabel('补充解释').inputValue(), note)
    await rival.getByRole('button', { name: '返回判断', exact: true }).click()
    assert.match(await rival.getByRole('region', { name: '当前疑问' }).innerText(), /原判 · 林渡/)
    const fresh = await device()
    const official = (await (await fresh.request.get(path)).json()).data
    assert.equal(official.raw_text, raw)
    const winner = (await accepted.json()).data
    assert.deepEqual(official.understanding, winner.understanding)
    assert.deepEqual(official.source_identities, winner.source_identities)
    const decisions = official.source_identities.flatMap(row => row.references ?? [])
    assert.deepEqual(decisions.map(row => [row.start, row.reason]), [[172, '挥手和拿手机分别由两人完成']])
    await fresh.context().close()
    await rival.context().close()
  }
  assert.deepEqual((await send(path)).understanding.fact_waits, saved.fact_waits)
  assert.deepEqual(await calls(), received)
  await open()
  await button('故事理解').click()
  await editor().evaluate((node, span) => { node.focus(); node.setSelectionRange(...span) }, [start, start + excerpt.length])
  assert.deepEqual(await selection(), [start, start + excerpt.length])
  if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
  await page.getByLabel('剧情事实目标').selectOption('update')
  const scope = await page.getByRole('region', { name: '本次更新范围' }).innerText()
  assert.match(scope, /范围外保留 · 摆着 · 房内摆着木桌/)
  const next = await analyze('分析剧情事实')
  const deliveries = await calls()
  assert.equal(deliveries.length, 6)
  const [last, owner] = deliveries.slice(4)
  const roster = identity.identity_reading.identities
  assert.deepEqual(last.resolved_waits, saved.fact_waits)
  assert.equal(last.fact_target.mode, 'update')
  assert.deepEqual([last.fact_target.span.start, last.fact_target.span.end], [172, 181])
  assert.deepEqual(owner.review_objects, [roster[3].id])
  assert.deepEqual(owner.review_spans, [[172, 181]])
  assert.deepEqual(next.events.map(row => row.action), ['拿走'])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const final = (await send(path)).understanding
  assert.deepEqual(final.fact_waits, [])
  assert.deepEqual(final.source_mentions, saved.source_mentions)
  assert.deepEqual(final.relations.map(row => [row.code, row.source, row.target, row.excerpt]),
    [['owns', roster[1].id, roster[3].id, excerpt]])
  assert.equal(final.relations.length, 1)
  assert.ok(!final.relations[0].pending_review)
  assert.deepEqual(final.events.slice(0, 5), saved.events)
  assert.deepEqual(final.events[5].participants.map(p => p.name), ['林舟', '手机'])
  assert.deepEqual(final.identity_reading, { ...identity.identity_reading, complete: false })
  const manual = (await send(path)).source_identities.flatMap(i => i.references ?? [])
  assert.deepEqual(manual.map(row => [row.start, row.targets]), [[172, [roster[1].id]]])
  const latest = (await send(path + '/history'))[0].understanding
  assert.deepEqual(latest.events, final.events)
  assert.deepEqual(latest.relations, final.relations)
  if (challenge) {
    assert.deepEqual(manual[0].excluded, [roster[0].id])
    assert.equal(manual[0].reason, '挥手和拿手机分别由两人完成')
    await open()
    await button('故事理解').click()
    await button('故事身份').click()
    const challengeResult = await analyze('逐处指代')
    const audit = await calls()
    assert.equal(audit.length, 7)
    assert.deepEqual(audit.at(-1).units.map(row => row.text), lines)
    assert.equal(audit.at(-1).identities[0].name, '林渡')
    assert.deepEqual(challengeResult.references.map(row => row.start), refs.references.filter(row => row.start !== start).map(row => row.start))
    await page.context().close()
    page = await device()
    track(page)
    await open()
    assert.equal(await editor().inputValue(), raw)
    await button('故事理解').click()
    await button('故事身份').click()
    await button('展开指代注解').click()
    await button('他【林舟】').waitFor({ timeout: 5000 })
    assert.deepEqual(await calls(), audit)
    const after = await send(path)
    assert.deepEqual(after.source_identities.flatMap(i => i.references ?? []), manual)
    assert.deepEqual(after.understanding.source_mentions, final.source_mentions)
    assert.deepEqual(after.understanding.events, final.events)
    assert.deepEqual(after.understanding.relations, final.relations)
  }
  console.log('Chapter', id)
} finally {
  await cleanup()
}
