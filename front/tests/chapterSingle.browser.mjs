import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter, enterUnderstanding } from './chapter-entry.mjs'

const lines = ['工程师一直站在车间外。', '车间里，林渡把工程师的眼镜递给阿旧，阿旧接住了。',
  '阿旧误以为这副眼镜属于林渡，随即离开。', '林渡在车间里澄清，眼镜属于工程师。', '阿旧没有听见。']
const raw = lines.join('')
const identities = ['林渡', '工程师', '眼镜', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡把', '工程师一直', '的眼镜', '给阿旧'][i],
  reason: '原文具名', attributes: { kind: i === 2 ? 'object' : 'person' },
}))
const references = identities.flatMap(({ name, excerpt }, i) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [excerpt],
  })))
const quote = (i, excerpt = lines[i]) => ({ start: raw.indexOf(excerpt, raw.indexOf(lines[i])), excerpt })
const event = (i, action, roles, excerpt) => ({
  ...quote(i, excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: roles.map(([identity_id, role]) => ({ identity_id, role, ...quote(i, identities[identity_id].name) })),
})
const events = [
  event(0, '站在车间外', [[1, '主体']]),
  { ...event(1, '递给', [[0, '递交者'], [2, '被递交物'], [3, '接收方'], [1, '仅关联']]),
    transfer: { giver: quote(1, '林渡').start, item: quote(1, '眼镜').start, recipient: quote(1, '阿旧').start },
    outcome: quote(1, '阿旧接住了') },
  { ...event(2, '误以为', [[3, '认知者'], [2, '认知中的物件'], [0, '认知中的物主']], '阿旧误以为这副眼镜属于林渡'),
    cognition: { ...quote(2, '这副眼镜属于林渡'), scope: '现实', stance: '误认', basis: quote(2, '误以为') } },
  event(2, '离开', [[3, '主体']]),
  { ...event(3, '澄清', [[0, '原说话者'], [2, '仅被谈论'], [1, '仅被谈论']]),
    statement: { ...quote(3, '眼镜属于工程师'), scope: '现实', channel: '对话', stance: '肯定' } },
  event(4, '没有听见', [[3, '主体']]),
]
const claim = { ...quote(1), source: 1, target: 2, code: 'owns', scope: '现实',
  event_links: [{ ...quote(1), action: '递给', source_start: quote(1, '工程师').start, target_start: quote(1, '眼镜').start }] }
const outline = { summary: '工程师在车间外，林渡把工程师的眼镜交给阿旧，阿旧接住了。阿旧误以为眼镜属于林渡，随即离开。林渡澄清眼镜属于工程师，阿旧没有听见。',
  events: [1, 2, 3, 4, 5, 6], relations: [1],
  support: [{ field: 'events', index: 2, wording: '阿旧接住了' }],
  views: [{ event: 3, field: 'cognition', value: '误认', when: '待定', wording: '阿旧误以为' },
    { event: 5, field: 'statement', value: '对话', when: '待定', wording: '林渡澄清' }],
  items: [{ kind: '关键行动', text: '林渡把工程师的眼镜交给阿旧，阿旧接住了。', events: [2] }] }

const resume = process.argv.includes('--resume')
const compare = resume || process.argv.includes('--continuous')
const review = process.argv.includes('--review')
const submission = { events, relations: [claim] }
if (review) {
  // 已读末句却漏交听闻结果，澄清未关联前文眼镜。
  events.pop()
  events[4].participants = events[4].participants.filter(p => p.excerpt !== '眼镜')
  submission.readings = [{ ...quote(4), state: 'checked' }]
}

const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-single-', port: compare ? 35623 : review ? 35616 : 35601, apiPort: compare ? 38623 : review ? 38616 : 38601,
  env: { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_FACTS: JSON.stringify(submission),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
      { claim: { ...quote(2, '阿旧误以为这副眼镜属于林渡'), source: 0, target: 2, code: 'owns', scope: '现实' },
        kind: '误认', reason: '原文明示误认', counter: [quote(1)] },
      { claim, kind: '客观归属', reason: '工程师的眼镜', counter: [], owner_anchor: quote(1, '工程师') },
    ] }), CANVAS_BROWSER_OUTLINE: JSON.stringify(review ? { summary: '工程师在车间外。', events: [1] } : outline) },
})
try {
  const started = performance.now()
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  for (const path of ['/chapters', '/entities/character']) {
    assert.deepEqual((await send(studio + path + '?project_id=canvas-project')).items, [])
  }
  const tasks = api + '/api/v1/film/tasks'
  assert.deepEqual((await send(tasks)).items, [])
  const writes = []
  const record = request => {
    if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(new URL(request.url()).pathname)
  }
  page.on('request', record)
  const url = origin + '/projects/canvas-project?tab=chapters'
  await enterUnderstanding({ page, url, index: 1, title: '车间', raw })
  const button = name => page.getByRole('button', { name, exact: true })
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
    if (expected === 'failed') return result.error
    const { used, limits } = result.result.budget.task
    console.log(name, task, used.requests, '/', limits.requests, '工具', used.tools, '修正', used.corrections)
    return result.result
  }
  const classified = await analyze('仅内容分类')
  assert.deepEqual(classified.classifications.map(row => row.excerpt), lines)
  await button('故事身份').click()
  const people = (await analyze('仅全文身份')).identity_reading
  await button('自动身份 4').waitFor()
  const ids = Object.fromEntries(people.identities.map(row => [row.name, row.id]))
  assert.deepEqual(Object.keys(ids).sort(), ['工程师', '林渡', '眼镜', '阿旧'].sort())
  const refs = (await analyze('逐处指代')).references
  assert.deepEqual(refs.map(row => row.start), [0, 15, 18, 22, 26, 29, 35, 42, 46, 54, 63, 67, 71])
  for (const ref of refs) {
    assert.equal(ref.certainty, '已确定')
    assert.deepEqual(ref.targets, [ids[raw.slice(ref.start, ref.end)]])
  }
  const facts = await analyze('分析剧情事实')
  assert.deepEqual(facts.coverage.body.checked, [[0, 78]])
  const gap = { start: 71, excerpt: '阿旧没有听见。', need: '核实有无新增' }
  assert.deepEqual(facts.coverage.questions, review ? [gap] : [])
  assert.equal(facts.coverage.chapter_complete, !review)
  assert.deepEqual(facts.coverage.findings.map(row => [row.kind, row.restricted, row.target]), [['误认', '拥有', ids.眼镜]])
  assert.deepEqual(facts.stages[0].validated_transfers, [11])
  assert.equal(facts.stages[0].ownership_reviews[0].adopted, true)
  assert.deepEqual(facts.events.map(row => row.action), ['站在车间外', '递给', '误以为', '离开', '澄清', '没有听见'].slice(0, review ? 5 : 6))
  const [outside, delivery, belief, leaving, speech, unheard] = facts.events
  assert.equal(outside.participants[0].identity_id, ids.工程师)
  assert.deepEqual(delivery.participants.map(p => [p.identity_id, p.role]),
    [[ids.林渡, '递交者'], [ids.眼镜, '被递交物'], [ids.阿旧, '接收方'], [ids.工程师, '仅关联']])
  assert.deepEqual(delivery.transfer, { ended: ids.林渡, started: ids.阿旧, item: ids.眼镜 })
  assert.equal(delivery.outcome.excerpt, '阿旧接住了')
  assert.deepEqual(facts.relations.map(row => [row.code, row.source, row.target, !!row.pending_review]),
    [['owns', ids.工程师, ids.眼镜, false]])
  assert.equal(belief.cognition.truth, false)
  assert.equal(belief.cognition.excerpt, '这副眼镜属于林渡')
  assert.equal(speech.statement.excerpt, '眼镜属于工程师')
  assert.equal(speech.participants[0].identity_id, ids.林渡)
  for (const row of [belief, leaving, unheard].filter(Boolean)) assert.equal(row.participants[0].identity_id, ids.阿旧)
  assert.ok(facts.events.every(row => !row.reception))
  if (resume) {
    assert.equal(facts.budget.task.used.requests, 2)
    assert.equal(facts.budget.task.limits.requests, 8)
    assert.equal((await send(controls)).analysis_calls.length, 5)
    const interrupted = performance.now()
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · 车间').click()
    assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw)
    await button('故事理解').click()
    await button('剧情事实').click()
    await button('眼镜 · 林渡结束持有 · 阿旧开始持有').waitFor()
    assert.deepEqual((await send(studio + '/chapters?project_id=canvas-project')).items, [])
    assert.equal((await send(controls)).analysis_calls.length, 5)
    console.log('恢复等待毫秒', Math.round(performance.now() - interrupted))
  }
  let generated
  if (review) {
    assert.deepEqual(speech.participants.map(p => p.identity_id), [ids.林渡, ids.工程师])
    assert.deepEqual(facts.stages[0].questions, [gap])
    await button('剧情事实').click()
    await button('待核实的事实 · 核实有无新增 · 阿旧没有听见。').click()
    const editor = page.getByRole('textbox', { name: '章节原文', exact: true })
    assert.deepEqual(await editor.evaluate(el => [el.selectionStart, el.selectionEnd]), [71, 78])
    await button('核对疑问').click()
    const queue = page.getByRole('region', { name: '当前疑问' })
    await queue.waitFor()
    assert.equal(await queue.locator('summary').count(), 1)
    assert.match(await queue.innerText(), /眼镜属于工程师 · 陈述缺少前文物件的联系/)
    assert.match(await analyze('生成大纲', 'failed'), /阿旧没有听见/)
  } else {
    await button('待核对').click()
    assert.match(await page.locator('body').innerText(), /待核对 0/)
    generated = (await analyze('生成大纲')).outline
    assert.deepEqual(generated.events, facts.events)
    assert.deepEqual(generated.relations, facts.relations)
    assert.equal(generated.summary, '工程师在车间外，林渡把工程师的眼镜交给阿旧，阿旧接住了。阿旧误以为眼镜属于林渡，随即离开。林渡澄清眼镜属于工程师，阿旧没有听见。')
  }
  const calls = (await send(controls)).analysis_calls.map(text => JSON.parse(text))
  assert.equal(calls.length, 6)
  const [classification, roster, pointers, story, blind, synopsis] = calls
  assert.deepEqual(classification.classifications, [])
  assert.deepEqual(roster.identities, [])
  assert.deepEqual(pointers.references, [])
  for (const prompt of calls.slice(0, 5)) {
    assert.equal(prompt.raw_text ?? prompt.units[0].text, raw)
    assert.deepEqual(prompt.explanations, [])
  }
  assert.deepEqual(story.references, refs)
  assert.deepEqual(story.classifications, classified.classifications)
  assert.deepEqual(blind.review_objects, [ids.眼镜])
  assert.equal(blind.relations, undefined)
  assert.deepEqual(synopsis.events, facts.events)
  assert.deepEqual(synopsis.relations, facts.relations)
  assert.deepEqual(synopsis.questions, review ? [{ start: 71, excerpt: '阿旧没有听见。', waits: [] }] : [])
  const id = await createChapter(page, false)
  const fresh = await device()
  fresh.on('request', record)
  await fresh.goto(url)
  await fresh.getByRole('button', { name: /车间 · 编辑章节/ }).click()
  await fresh.getByRole('button', { name: '故事理解', exact: true }).click()
  if (generated) await fresh.getByText(generated.summary, { exact: true }).first().waitFor()
  await fresh.getByRole('button', { name: '剧情事实', exact: true }).click()
  await fresh.getByRole('button', { name: '眼镜 · 林渡结束持有 · 阿旧开始持有' }).waitFor()
  const read = storyboardRequests(fresh, controls).send
  const chapter = await read(studio + '/chapters/' + id)
  assert.equal(chapter.raw_text, raw)
  if (review) assert.ok(!chapter.summary && !chapter.understanding.outline)
  else assert.equal(chapter.summary, generated.summary)
  assert.deepEqual(chapter.manual_decisions, [])
  assert.deepEqual(chapter.source_explanations, [])
  for (const [key, value] of Object.entries({ identity_reading: people, classifications: classified.classifications,
    references: refs, events: facts.events, relations: facts.relations, ...(generated && { outline: generated }) })) {
    assert.deepEqual(chapter.understanding[key], value)
  }
  if (generated) for (const row of [...chapter.understanding.outline.events, ...chapter.understanding.outline.relations]) {
    assert.equal(chapter.raw_text.slice(row.start, row.end), row.excerpt)
  }
  assert.equal((await read(tasks)).items.length, 5)
  assert.deepEqual(writes, [...Array(5).fill('/api/v1/studio/chapters/drafts/analysis/tasks'), '/api/v1/studio/chapters'])
  assert.equal((await read(controls)).analysis_calls.length, 6)
  if (compare) {
    assert.equal((await read(studio + '/chapters/' + id + '/history')).length, 1)
    console.log('入口到重读毫秒', Math.round(performance.now() - started))
    console.log('正式理解', JSON.stringify(chapter.understanding))
  }
  console.log('正式重读', id, chapter.basis_version)
} finally {
  await cleanup()
}
