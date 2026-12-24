import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '工程师和学徒站在一起，桌上有左镜和右镜。林渡把他的左镜递给阿旧。阿旧把那副镜递给林渡。阿旧说：东西已经交了。'
const identities = ['工程师', '学徒', '左镜', '右镜', '林渡', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: ['工程师', '学徒', '有左镜', '右镜', '林渡把', '递给阿旧'][i],
  reason: '直接出现', attributes: { kind: [2, 3].includes(i) ? 'object' : 'person' },
}))
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const event = (excerpt, action, roles = {}) => ({
  ...quote(excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: Object.entries(roles).map(([word, role]) => ({
    identity_id: identities.findIndex(item => item.name === word), role,
    start: raw.indexOf(excerpt) + excerpt.indexOf(word), excerpt: word,
  })),
})
const references = identities.flatMap(({ name, excerpt }, i) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, role: '提及', targets: [i], certainty: '已确定',
    reason: '原称谓重现', evidence: [excerpt],
  })))
const delivery = (excerpt, action, result, giver, recipient, ...items) => ({
  ...event(excerpt, action, { [recipient]: '接收方', ...Object.fromEntries(items.map(name => [name, '被递交物'])), [giver]: '递交者' }),
  outcome: { excerpt: result, start: raw.indexOf(excerpt) + excerpt.indexOf(result) },
})
references.push(
  { excerpt: '他', role: '主体', targets: [0, 1], certainty: '多候选', reason: '两人都可能', evidence: ['工程师和学徒'] },
  { excerpt: '那副镜', role: '客体', targets: [2, 3], certainty: '多候选', reason: '未说明哪一副', evidence: ['左镜和右镜'] },
)
const events = [
  delivery('林渡把他的左镜递给阿旧', '递给', '递给阿旧', '林渡', '阿旧', '左镜'),
  delivery('阿旧把那副镜递给林渡', '递给', '递给林渡', '阿旧', '林渡', '那副镜'),
  { ...event('阿旧说：东西已经交了', '说', { 阿旧: '原说话者' }),
    statement: { ...quote('东西已经交了'), scope: '本章', channel: '对话', stance: '肯定' } },
]
events[1].participants[1].identity_id = 2
for (const row of events.slice(0, 2)) {
  const [recipient, item, giver] = row.participants
  row.transfer = { giver: giver.start, recipient: recipient.start, item: item.start }
}
const relations = [{ code: 'owns', source: 0, target: 2, ...quote(events[0].excerpt), scope: '交接时' }]
const { api, studio, origin, browser, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-partial-', port: 15445, apiPort: 18445,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_FACT_SEARCHES: JSON.stringify([raw.length, raw.length + 1].map(offset => ({ query: '镜', offset }))),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations }) },
})
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(15000)
  await context.addInitScript(() => { window.__ENV = { BACKEND_URL: location.origin } })
  const page = await context.newPage()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('局部采用')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/局部采用 · 编辑章节/).click()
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
  await button('自动身份 6').waitFor()
  await analyze('逐处指代')
  const first = await analyze('分析剧情事实')
  assert.deepEqual(first.events.map(row => row.action), ['递给', '递给', '说'])
  assert.equal(first.goal.complete, false)
  assert.deepEqual(first.stages[0].candidates, { events: 3, transfers: 2, relations: 1 })
  assert.deepEqual(first.stages[0].validated_transfers, [events[0].start])
  assert.equal(first.stages[0].semantic_checked, false)
  assert.equal(first.goal.adopted_events.length, 3)
  assert.equal(first.events[2].statement.excerpt, '东西已经交了')
  assert.deepEqual(first.fact_waits.map(w => w.anchor.excerpt).sort(), ['他', '那副镜'])
  assert.ok(first.fact_waits.every(w => w.status === '多候选' && w.reason))
  assert.deepEqual(first.events[1].participants.map(p => p.name), ['林渡', '阿旧'])
  assert.ok(!first.events[1].transfer)
  assert.ok(!first.relations?.length)
  assert.deepEqual([...first.budget.search_results].sort(), ['无权访问', '查询失败'])
  await button('剧情事实').click()
  assert.equal(await page.getByText('查询失败，请重新查阅', { exact: true }).count(), 1)
  assert.equal(await page.getByText('无权查证，出处状态未变', { exact: true }).count(), 1)
  await button('左镜 · 林渡结束持有 · 阿旧开始持有').waitFor()
  await page.getByRole('button', { name: '待核对 · 关系 · 他', exact: true }).click()
  const detail = page.getByRole('region', { name: '当前疑问' }).locator('details[open]')
  assert.match(await detail.innerText(), /仍可使用.*递给/)
  assert.match(await detail.innerText(), /左镜.*林渡结束持有.*阿旧开始持有/)
  await button('剧情事实').click()
  await button(/待核对 · .* · 那副镜/).click()
  assert.match(await detail.innerText(), /仍可使用.*递给/)
  assert.match(await detail.innerText(), /共同暂缓.*阿旧结束持有.*林渡开始持有/)
  for (const word of ['那副镜', '阿旧', '林渡', '递给林渡']) {
    assert.equal(await detail.getByRole('button', { name: word, exact: true }).count(), 1)
  }
  // 有实际可撤销结果时交接两次，确认原窗口失权后不能撤销。
  const undo = button('撤销分析结果')
  assert.ok(await undo.isEnabled())
  const next = await context.newPage()
  await next.goto(page.url())
  await next.getByRole('button', { name: '接管编辑' }).click()
  await button('接管编辑').waitFor()
  assert.ok(!await undo.isVisible() || await undo.isDisabled())
  assert.ok(await button('保存').isDisabled())
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  await button('接管编辑').click()
  await next.getByRole('button', { name: '接管编辑' }).waitFor()
  await next.close()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  const controls = api + '/test/runtime-controls'
  const received = async () => (await (await page.request.get(controls)).json()).analysis_calls.length
  assert.equal(await received(), 5)
  await send(controls, { pause_worker: true })
  if (!await button('分析剧情事实').isVisible()) await button('分析设置').click()
  const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
  await button('分析剧情事实').click()
  const task = (await (await receipt).json()).data.task_id
  await button('取消分析').click()
  await button('取消分析').waitFor({ state: 'hidden' })
  assert.equal((await send(api + '/api/v1/film/tasks/' + task + '/result')).status, 'cancelled')
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  await send(controls, { pause_worker: false })
  assert.equal(await received(), 5)
  const beforeRetry = await send(chapter)
  const history = await send(chapter + '/history')
  const retry = await analyze('分析剧情事实')
  assert.equal(await received(), 7)
  assert.deepEqual(retry.goal.adopted_events, [])
  assert.equal(retry.applied, false)
  assert.equal(retry.unchanged, true)
  await button('剧情事实').click()
  await page.getByText('本次未改变剧情事实', { exact: true }).waitFor()
  const progress = page.getByText('正文核对进度', { exact: true })
  await progress.click()
  assert.ok(retry.coverage.body.outcomes.checked.length)
  assert.match(await progress.locator('..').innerText(), /已核对原句/)
  await progress.click()
  assert.ok(await button('保存').isDisabled())
  const { understanding, basis_version, understanding_unsaved } = await send(chapter)
  assert.equal(basis_version, beforeRetry.basis_version)
  assert.equal(understanding_unsaved, false)
  assert.deepEqual(await send(chapter + '/history'), history)
  assert.deepEqual(understanding.events, first.events)
  assert.deepEqual(understanding.fact_waits, first.fact_waits)
  assert.ok(!understanding.relations?.length)
  const form = page.getByText('处理交接', { exact: true }).locator('..')
  await form.locator('summary').click()
  await form.getByLabel('处理方式').selectOption('暂缓')
  const reason = '需再查接收结果'
  await form.getByLabel('决定理由').fill(reason)
  assert.match(await form.innerText(), /林渡结束持有.*阿旧开始持有/)
  const statement = page.getByText('处理陈述', { exact: true }).locator('..')
  await statement.locator('summary').click()
  await statement.getByLabel('决定理由').fill('原话明确')
  const action = page.getByText('处理事件', { exact: true }).last().locator('..')
  await action.locator('summary').click()
  await action.getByLabel('处理方式').selectOption('纠正理解')
  await action.getByLabel('决定理由').fill('  ')
  const batch = page.getByRole('region', { name: '批量核对' })
  await batch.locator('summary').click({ timeout: 3000 })
  await batch.getByText('本次纳入 0').waitFor()
  assert.match(await batch.innerText(), /只读.*递给阿旧/)
  assert.match(await batch.innerText(), /单独决定/)
  assert.match(await batch.innerText(), /请填写决定理由/)
  assert.ok(await batch.getByRole('checkbox', { name: /请填写决定理由/ }).isDisabled())
  await action.getByLabel('决定理由').fill('说话对象尚未明确')
  const custom = batch.getByRole('checkbox', { name: /纠正理解/ })
  await custom.check()
  await batch.getByText('本次纳入 1').waitFor()
  await custom.uncheck()
  await batch.getByRole('checkbox', { name: /处理交接/ }).check()
  await batch.getByRole('checkbox', { name: /处理陈述/ }).check()
  await page.getByRole('combobox', { name: '按参与者查看行动' }).click()
  await page.locator('.ant-select-item-option-content').filter({ hasText: '左镜' }).click()
  assert.match(await batch.innerText(), /筛选隐藏.*原话明确/)
  assert.match(await batch.innerText(), /林渡结束持有.*阿旧开始持有/)
  assert.match(await batch.innerText(), /本次纳入 2/)
  assert.match(await batch.innerText(), /未纳入.*纠正理解.*说话对象尚未明确/)
  await batch.getByText('逐项核对').click({ timeout: 4000 })
  assert.match(await batch.innerText(), /1 \/ 2/)
  assert.match(await batch.locator('strong:focus').innerText(), /1 \/ 2/)
  await batch.getByText('下一项').click()
  assert.match(await batch.innerText(), /2 \/ 2/)
  assert.match(await batch.locator('strong:focus').innerText(), /2 \/ 2/)
  await batch.getByText('上一项').click()
  await batch.getByText('返回总览').click()
  assert.equal(await batch.locator('button:focus').innerText(), '逐项核对')
  await batch.getByText('应用所选决定到编辑稿').click()
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  const access = async denied_actions => {
    const result = await page.request.post(api + '/test/runtime-controls', {
      data: { subject: ['default', 'admin'], denied_actions },
    })
    assert.ok(result.ok())
  }
  const saving = () => page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith(new URL(chapter).pathname))
  await access(['update'])
  const denied = saving()
  await button('保存').click()
  assert.equal((await denied).status(), 403)
  assert.deepEqual(await send(chapter + '/history'), history)
  assert.deepEqual((await send(chapter)).understanding, understanding)
  await access([])
  await button('核实保存结果').click()
  const retried = saving()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const decisions = response => response.request().postDataJSON().relation_decisions
  assert.equal(decisions(await denied).length, 2)
  assert.deepEqual(decisions(await retried), decisions(await denied))
  assert.deepEqual((await send(chapter + '/history')).slice(1), history)
  const saved = await send(chapter)
  const paused = saved.understanding
  // 一条仍有效，另一条沿用决定前的旧依据。即使带上最新章节版本也不能覆盖已保存决定。
  for (const version of [basis_version, saved.basis_version]) {
    const rejected = await page.request.patch(chapter, { data: {
      expected_basis_version: version, request_id: crypto.randomUUID(),
      relation_decisions: [
        { subject: 'event', action: '暂缓', reason: '另待核对', evidence: [paused.events[1]] },
        { subject: 'transfer', action: '确认当前判断', reason: '沿用旧依据', evidence: [first.events[0]] },
      ],
    } })
    assert.equal(rejected.status(), 409)
    assert.deepEqual(await send(chapter), saved)
  }
  assert.deepEqual(paused.events[0].judgments, { transfer: { action: '暂缓', reason, pending_review: true } })
  assert.deepEqual(paused.events[1], first.events[1])
  assert.deepEqual(paused.events[2].judgments, { statement: { action: '确认当前判断', reason: '原话明确', pending_review: false } })
  await page.getByText('未采用的决定理由', { exact: true }).click()
  await page.getByText('说话对象尚未明确', { exact: true }).first().waitFor()
  await button('清除此理由').click()
  assert.deepEqual(paused.fact_waits, first.fact_waits)
  await open()
  await button('剧情事实').click()
  assert.equal(await button('暂缓 · 左镜 · 林渡结束持有 · 阿旧开始持有').count(), 1)
  await button('待核对 · 关系 · 他').click()
  assert.match(await detail.innerText(), /仍可使用.*递给/)
  assert.doesNotMatch(await detail.innerText(), /开始持有/)
  assert.equal(await received(), 7)
} finally {
  await cleanup()
}
