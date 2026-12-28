import { scriptPlan, verifyScript } from './script-facts.mjs'
import { deliver } from './script-handoff.mjs'
import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { analyzeChapter, createChapter, enterUnderstanding } from './chapter-entry.mjs'
import { singleEnv, lines, raw as source, events, claim, quote, outline } from './chapter-single-fixture.mjs'

const large = process.argv.includes('--large')
const lights = []
if (large) {
  for (let i = 0; i < 60; i++) {
    const action = String(i).padStart(3, '0') + '号灯亮起'
    lights.push(action)
    const excerpt = action + '。'
    events.push({ ...events[0], start: lines.join('').length, excerpt, action, participants: [] })
    lines.push(excerpt)
  }
  singleEnv.CANVAS_BROWSER_EXPECT_SOURCE = lines.join('')
  singleEnv.CANVAS_BROWSER_CLASSIFICATIONS = JSON.stringify({
    classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })),
  })
}
const raw = lines.join('')
assert.ok(raw.startsWith(source))
const resume = process.argv.includes('--resume')
const compare = resume || process.argv.includes('--continuous')
const layouts = process.argv.includes('--layouts')
const review = layouts || process.argv.includes('--review')
const wrongOwner = process.argv.includes('--wrong-owner')
const checkOwner = wrongOwner || process.argv.includes('--owner-control')
const retryOwner = wrongOwner && !process.argv.includes('--with-handler')
const factCalls = 2 + Number(review) + Number(retryOwner)
const expectedCalls = 4 + factCalls
const submission = { events, relations: [claim] }
if (checkOwner) {
  const reading = JSON.parse(singleEnv.CANVAS_BROWSER_OWNER_REVIEW)
  const handler = { kind: '转交', reason: '林渡只负责递交', counter: [],
    claim: { ...claim, source: 0, event_links: [{ ...claim.event_links[0], source_start: 15 }] } }
  if (retryOwner) singleEnv.CANVAS_BROWSER_OWNER_SUPPLEMENT = JSON.stringify({ findings: [handler] })
  else reading.findings.push(handler)
  singleEnv.CANVAS_BROWSER_OWNER_REVIEW = JSON.stringify(reading)
}
if (wrongOwner) {
  submission.relations = [{ ...claim, source: 0,
    event_links: [{ ...claim.event_links[0], source_start: quote(1, '林渡').start }] }]
}
if (review) {
  // 已读末句却漏交听闻结果，澄清未关联前文眼镜。
  events.pop()
  events[4].participants = events[4].participants.filter(p => p.excerpt !== '眼镜')
  submission.readings = [{ ...quote(4), state: 'checked' }]
  // 补问返回同一批内容，不能让重复的已读记录吞掉有效事实或填平末句缺口。
}

const scriptDelivery = process.argv.includes('--delivery')
const third = process.argv.includes('--third')
const verifySource = process.argv.includes('--source')
const items = process.argv.includes('--items')
const question = '谁接住了眼镜？阿旧当时知道物主吗？'
if (items) singleEnv.CANVAS_BROWSER_REVISION = JSON.stringify({ text: question, edited: {
  IDENTITY_CLUES: [
    { name: '眼镜', project: true, chapter_indices: [1], item_evidence: true },
    { name: '眼镜', project: true, chapter_indices: [1], event: 3 },
    { name: '眼镜', project: true, chapter_indices: [1], event: 5 },
    { name: '阿旧', project: true, chapter_indices: [1], event: 6 },
  ],
  ANALYSIS: { identities: [{ name: '眼镜', unit: 1, excerpt: '眼镜', reason: '交接物件', attributes: { kind: 'object' } }] },
} })
const handoff = items || third || verifySource || process.argv.includes('--handoff')
const identityOutline = process.argv.includes('--identity-outline')
const projectOutline = process.argv.includes('--project-outline')
const suffix = process.argv.includes('--actor-photo') ? 2043 : process.argv.includes('--direction') ? (review ? -18773 : -18774) : scriptDelivery ? -18844 : process.argv.includes('--replay') ? 454 : process.argv.includes('--collab-layouts') ? (process.argv.includes('--counter') ? 662 : 660) : process.argv.includes('--resolve') ? 436 : process.argv.includes('--counter') ? 435 : process.argv.includes('--receipts') ? 430 : process.argv.includes('--group') ? 428 : process.argv.includes('--relations') ? 426 : identityOutline ? 417 : items ? 407 : projectOutline ? 404 : third ? 401 : verifySource ? 202 : handoff ? (review ? 132 : 32) : large ? 30 : layouts ? 31 : checkOwner ? 12 : compare ? 23 : review ? 16 : 1
const joint = process.argv.includes('--joint-delivery')
const { api, studio, origin, device, cleanup, output } = await chapterDeliveryRuntime({
  prefix: 'chapter-single-', port: process.argv.includes('--publication') ? 36258 : 35600 + suffix,
  apiPort: process.argv.includes('--publication') ? 39258 : 38600 + suffix,
  ...(joint ? { prefix: 's09b70-workshop-', port: 39770, apiPort: 39870 } : {}),
  env: { ...singleEnv,
    ...(process.argv.includes('--direction') && { PORTRAIT_BROWSER_FIXTURE: '1', ...(process.argv.includes('--undelivered') && { CANVAS_TEST_CONTEXT: '0' }) }),
    ...(scriptDelivery && { CANVAS_BROWSER_NOVEL: JSON.stringify({ [raw]: scriptPlan(raw) }) }),
    CANVAS_BROWSER_FACTS: JSON.stringify(submission),
    CANVAS_BROWSER_OUTLINE: JSON.stringify(review ? { summary: '工程师在车间外。', events: [1] } : outline) },
})
try {
  if (joint) console.log(output)
  const started = performance.now()
  const page = await device()
  if (joint) page.setDefaultNavigationTimeout(90000)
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
  if (third) {
    const number = page.getByLabel('章节序号', { exact: true })
    await number.fill('0')
    await page.getByRole('button', { name: '创建并继续' }).click()
    await page.getByText(/章节序号请输入/).first().waitFor()
    await number.fill('3')
    assert.deepEqual((await send(studio + '/projects/canvas-project/story-identities')).items, [])
  }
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
  if (wrongOwner) {
    assert.deepEqual(facts.stages[0].withdrawn_ownership?.map(row => [row.source, row.target]), [[ids.林渡, ids.眼镜]])
  } else if (checkOwner) assert.equal(facts.stages[0].withdrawn_ownership, undefined)
  assert.deepEqual(facts.coverage.body.checked, [[0, raw.length]])
  const gap = { start: 71, excerpt: '阿旧没有听见。', need: '核实有无新增' }
  assert.deepEqual(facts.coverage.questions, review ? [gap] : [])
  assert.equal(facts.coverage.chapter_complete, !review)
  assert.deepEqual(facts.coverage.findings.map(row => [row.kind, row.restricted, row.target]), [
    ['误认', '拥有', ids.眼镜], ...(checkOwner ? [['转交', '拥有', ids.眼镜]] : []),
  ])
  assert.deepEqual(facts.stages[0].validated_transfers, [11])
  assert.equal(facts.stages[0].ownership_reviews[0].adopted, true)
  assert.deepEqual(facts.events.map(row => row.action), ['站在车间外', '递给', '误以为', '离开', '澄清', '没有听见'].slice(0, review ? 5 : 6).concat(lights))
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
    assert.equal(facts.budget.task.used.requests, factCalls)
    assert.equal(facts.budget.task.limits.requests, 8)
    assert.equal((await send(controls)).analysis_calls.length, expectedCalls - 1)
    const interrupted = performance.now()
    await page.reload()
    await button(/新建章节/).click()
    await button('续写 · 车间').click()
    assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true }).inputValue(), raw)
    await button('故事理解').click()
    await button('剧情事实').click()
    await button('眼镜 · 林渡结束持有 · 阿旧开始持有').waitFor()
    assert.deepEqual((await send(studio + '/chapters?project_id=canvas-project')).items, [])
    assert.equal((await send(controls)).analysis_calls.length, expectedCalls - 1)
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
    assert.deepEqual(generated.events, facts.events.slice(0, 6))
    assert.deepEqual(generated.relations, facts.relations)
    assert.equal(generated.summary, '工程师在车间外，林渡把工程师的眼镜交给阿旧，阿旧接住了。阿旧误以为眼镜属于林渡，随即离开。林渡澄清眼镜属于工程师，阿旧没有听见。')
  }
  const calls = (await send(controls)).analysis_calls.map(text => JSON.parse(text))
  assert.equal(calls.length, expectedCalls)
  assert.equal(facts.budget.task.used.requests, factCalls)
  if (review) {
    const [supplement] = calls.splice(4, 1)
    const { coverage_gaps, ownership_gaps, ...original } = supplement
    assert.deepEqual(original, calls[3])
    assert.deepEqual(coverage_gaps.map(row => row.span), [[71, 78]])
    assert.equal(coverage_gaps[0].reserved_reviews, 1)
    assert.ok(ownership_gaps.some(row => row.excerpt === '这副眼镜属于林渡'))
  }
  if (retryOwner) {
    const [extra] = calls.splice(5, 1)
    assert.deepEqual(extra, { ...calls[4], review_gap: '补查交接经手者' })
    assert.deepEqual(extra.review_spans, [[11, 35]])
  }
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
  if (layouts) {
    const { checkJudgmentLayouts } = await import('./chapterOutlineLayouts.mjs')
    await checkJudgmentLayouts(device, url)
  }
  assert.equal((await read(tasks)).items.length, 5)
  assert.deepEqual(writes, [...Array(5).fill('/api/v1/studio/chapters/drafts/analysis/tasks'), '/api/v1/studio/chapters'])
  assert.equal((await read(controls)).analysis_calls.length, expectedCalls)
  if (process.argv.includes('--group') || process.argv.includes('--publication')) {
    const { checkGroup } = await import('./chapterGroup.browser.mjs')
    await checkGroup({ device, origin, studio, read, chapter, ids })
  }
  if (process.argv.includes('--publication')) {
    const { checkPublication } = await import('./chapterPublication.browser.mjs')
    await checkPublication({ device, origin, studio, read, chapter })
    assert.equal((await read(controls)).analysis_calls.length, expectedCalls)
  }
  if (process.argv.includes('--relations')) {
    const { checkRelations } = await import('./chapterRelationSuggestions.browser.mjs')
    await checkRelations({ device, origin, studio, read, chapter })
  }
  if (identityOutline) {
    const { checkIdentityOutline } = await import('./identityOutline.browser.mjs')
    await checkIdentityOutline({ device, origin, studio, read, chapter, analyze, page, url })
  }
  if (projectOutline) {
    const { checkProjectOutline } = await import('./projectOutline.browser.mjs')
    await checkProjectOutline({ device, origin, studio, read, chapter })
    assert.equal((await read(tasks)).items.length, 5)
    assert.equal((await read(controls)).analysis_calls.length, expectedCalls)
  }
  if (handoff) {
    const path = studio + '/chapters/' + id
    const history = () => read(path + '/history')
    const original = await history()
    assert.equal(original.length, 1)
    assert.deepEqual(original[0].understanding, chapter.understanding)
    const click = name => fresh.getByRole('button', { name, exact: true }).click()
    await click('故事身份')
    const dialog = fresh.getByRole('dialog', { name: '确认本章' })
    for (const [index, name] of ['工程师', '林渡'].entries()) {
      await click('确认本章')
      await dialog.getByRole('checkbox', { name: new RegExp('身份.*' + name + '.*章内生效') }).check()
      assert.ok(await dialog.getByRole('radio', { name: '仅确认本章' }).isChecked())
      if (!index) await dialog.getByRole('radio', { name: '仅保留本章' }).check()
      await click('确认所选到草稿')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal((await history()).length, index + 1)
      const saved = fresh.waitForResponse(r => r.url() === origin + new URL(path).pathname && r.request().method() === 'PATCH')
      await click('保存')
      assert.ok((await saved).ok())
      await fresh.getByText('章节已保存').waitFor()
    }
    const reopened = await device()
    reopened.on('request', record)
    await reopened.goto(url)
    await reopened.getByRole('button', { name: /车间 · 编辑章节/ }).click()
    await reopened.getByRole('button', { name: '故事理解', exact: true }).click()
    const get = storyboardRequests(reopened, controls).send
    const latest = await get(path)

    const records = await get(path + '/history')
    assert.equal(records.length, 3)
    assert.deepEqual(records[2], original[0])
    assert.deepEqual(records[0].understanding, latest.understanding)
    const { confirmations, retained } = latest.understanding
    assert.deepEqual(confirmations.map(row => row.name), ['工程师', '林渡'])
    assert.deepEqual(retained.map(row => row.key), [confirmations[0].key])
    for (const key of ['events', 'relations', 'outline']) {
      assert.deepEqual(latest.understanding[key], chapter.understanding[key])
    }
    assert.equal(latest.summary, chapter.summary)
    assert.equal(latest.raw_text, raw)
    assert.equal((await get(controls)).analysis_calls.length, expectedCalls)
    const chapterPath = new URL(path).pathname
    const savedRoutes = writes.slice(6).filter(route => route !== chapterPath + '/identity-preview')
    assert.deepEqual(savedRoutes, [
      chapterPath + '/source-preview', chapterPath,
      chapterPath + '/source-preview', chapterPath,
    ])
    if (third) {
      assert.equal(latest.index, 3)
      assert.equal(latest.project_id, 'canvas-project')
      assert.equal((await get(studio + '/chapters?project_id=canvas-project')).items.length, 1)
      assert.deepEqual((await get(studio + '/projects/canvas-project/story-identities')).items, [])
      const project_id = crypto.randomUUID()
      await get(studio + '/projects', { id: project_id, name: '旧项目', style: '真人都市' })
      await assert.rejects(get(path, { project_id, title: '无效移动' }, 'PATCH'), /422.*章节不能更换项目/)
      assert.deepEqual(await get(path), latest)
      const restored = await get(path, { restore_record_id: records[2].id }, 'PATCH')
      assert.equal(restored.project_id, 'canvas-project')
      assert.equal(restored.index, 3)
      assert.deepEqual(restored.understanding, records[2].understanding)

      const old = await get(studio + '/chapters', { id: crypto.randomUUID(), project_id, index: 1,
        title: '灯下', raw_text: '灯下站着工程师。', condensed_text: '工程师站着。', summary: '旧摘要' })
      await get(studio + '/entities/character', { id: crypto.randomUUID(), project_id, name: '工程师' })
      const snapshot = async () => Promise.all([
        '/chapters/' + old.id, '/chapters/' + old.id + '/history', '/entities/character?project_id=' + project_id,
        '/projects/' + project_id + '/story-identities',
      ].map(route => get(studio + route)))
      const before = await snapshot()
      assert.equal(before[0].summary, '旧摘要')
      assert.ok(!before[0].understanding?.outline)
      assert.equal(before[2].items.length, 1)
      assert.deepEqual(before[3].items, [])
      const legacy = await device()
      await legacy.goto(origin + '/projects/' + project_id + '?tab=chapters')
      await legacy.getByRole('button', { name: /灯下 · 编辑章节/ }).click()
      await legacy.getByRole('button', { name: '故事理解', exact: true }).click()
      assert.equal(await legacy.getByLabel('章节原文', { exact: true }).inputValue(), old.raw_text)
      assert.equal(await legacy.getByLabel('章节序号', { exact: true }).count(), 0)
      assert.equal(await legacy.getByRole('button', { name: /更换项目|移动到项目/ }).count(), 0)
      assert.deepEqual(await snapshot(), before)
      assert.equal((await get(tasks)).items.length, 5)
      assert.equal((await get(controls)).analysis_calls.length, expectedCalls)
    }
    const other = (items || verifySource) && await device()
    const next = other && await enterUnderstanding({ page: other, url, index: 2, title: '次日', raw: question })
    if (items) {
      await reopened.getByLabel('章节原文', { exact: true }).fill(raw.replace(lines[4], '阿旧听清了。'))
      await other.getByRole('button', { name: '故事身份', exact: true }).click()
      await analyzeChapter(other, { id: next.id, api, send: get }, '仅全文身份')
      const { analysis_calls, identity_feedback } = await get(controls)
      assert.ok(!/工程师|误以为|没有听见/.test(analysis_calls.at(-2)))
      const [delivery, owner] = identity_feedback.results[0].project.items
      assert.equal(delivery.revision, records[0].id)
      assert.deepEqual(delivery.transfer, { ended: ids.林渡, started: ids.阿旧, item: ids.眼镜 })
      assert.equal(delivery.outcome.excerpt, '阿旧接住了')
      assert.deepEqual([owner.code, owner.source, owner.target, owner.excerpt], ['owns', ids.工程师, ids.眼镜, lines[1]])
      assert.equal(identity_feedback.results[0].project.items.length, 2)
      const [, mistake, speech, hearing] = identity_feedback.results.map(row => row.project)
      assert.equal(mistake.revision, records[0].id)
      assert.equal(mistake.source.cognition.stance, '误认')
      assert.equal(mistake.source.cognition.excerpt, '这副眼镜属于林渡')
      assert.equal(mistake.source.cognition.truth, false)
      assert.equal(speech.source.statement.excerpt, '眼镜属于工程师')
      assert.ok(!JSON.stringify(identity_feedback).includes('听清了'))
      assert.ok(!speech.source.reception && !speech.source.cognition)
      if (review) {
        assert.ok(!speech.source.participants.some(row => row.name === '眼镜'))
        assert.equal(hearing.status, '范围内无匹配')
        assert.ok(!hearing.source)
      } else {
        assert.equal(hearing.source.action, '没有听见')
        assert.ok(!hearing.source.reception && !hearing.source.cognition)
      }
      assert.deepEqual(await history(), records)
      assert.deepEqual((await get(studio + '/projects/canvas-project/story-identities')).items, [])
    }
    if (verifySource) {
      const lookup = studio + '/chapters/saved-source?project_id=canvas-project&chapter_index=1&event='
      const fact = await get(lookup + '2')
      assert.equal(fact.revision, records[0].id)
      assert.equal(fact.action, '递给')
      assert.equal(fact.story_time, '待定')
      assert.equal(fact.layer, '现实')
      assert.equal(fact.sources[0].excerpt, lines[1])
      assert.ok(fact.participants.some(p => p.name === '阿旧' && p.role === '接收方'))
      assert.ok(!JSON.stringify(fact).includes(lines[0]))
      assert.equal((await get(lookup + '6')).status, review ? '无匹配' : '可用')
      assert.equal((await get(lookup + '99')).status, '无匹配')
      console.log('正式事件', fact.revision, fact.action)
      const project = await device()
      await project.goto(url.replace('tab=chapters', 'tab=story'))
      for (const view of [other, project]) {
        await view.getByRole('button', { name: '查证章节出处' }).click({ timeout: 8000 })
        const dialog = view.getByRole('dialog', { name: '查证章节出处' })
        await dialog.getByLabel('章节序号').fill('1')
        await dialog.getByLabel('事件序号').fill('2')
        await dialog.getByRole('button', { name: '读取正式依据' }).click()
        await dialog.getByText(lines[1], { exact: true }).waitFor()
        await dialog.getByText(/阿旧.*接收方/).waitFor()
      }
      const edit = { raw_text: raw.replace(lines[4], '阿旧听清了。') }
      assert.deepEqual((await get(path + '/source-preview', edit)).items, [])
      await get(path, edit, 'PATCH')
      const retired = await get(lookup + '6')
      assert.notEqual(retired.status, '可用')
      assert.ok(!JSON.stringify(retired).includes(lines[4]))
      assert.equal((await get(lookup + '2')).action, '递给')
      await get(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
      const denied = await project.request.get(lookup + '2')
      assert.equal(denied.status(), 403)
      assert.ok(!(await denied.text()).includes(lines[1]))
    }
    if (scriptDelivery || process.argv.includes('--script')) {
      const choose = name => reopened.getByRole('button', { name, exact: true })
      await choose('剧本').click()
      await choose('生成剧本').click()
      const preparation = reopened.getByRole('region', { name: '剧本生成准备' })
      await preparation.getByText('有效剧情事实 ' + latest.understanding.events.filter(
        row => !row.needs_review && !row.reference_issue && !row.pending_review).length, { exact: true }).waitFor()
      await choose('按原稿生成候选').waitFor()
      assert.equal(await choose('授权补查全文身份').count(), 0)
      assert.equal(await choose('授权补查指代').count(), 0)
      assert.deepEqual(await get(path), latest)
      assert.equal((await get(controls)).analysis_calls.length, expectedCalls)
      console.log('剧本依据', await preparation.innerText())
      if (scriptDelivery) {
        await verifyScript(reopened, api, path, latest, get)
        await deliver({ device, url, api, studio, path, expected: latest, limited: review })
      }
    }
    console.log('交接', id, latest.basis_version, records.map(row => [row.id, row.saved_at]))
  }
  if (compare) {
    assert.equal((await read(studio + '/chapters/' + id + '/history')).length, 1)
    console.log('入口到重读毫秒', Math.round(performance.now() - started))
    console.log('正式理解', JSON.stringify(chapter.understanding))
  }
  console.log('正式重读', id, chapter.basis_version)
} finally {
  await cleanup()
}
