import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '林渡拿着钥匙。蒙面人用钩子从窗台偷取钥匙送往车站。钥匙失踪。十年前仓库爆炸。今天林渡回忆十年前仓库爆炸。周宁也回忆十年前仓库爆炸。今天仓库再次爆炸。林渡打算归还钥匙。林渡正在递出钥匙。周宁拒收。周宁没有接住。林渡伸手递出钥匙，周宁接住。很久以前暴雨持续七天。三天后放晴。雨中打雷。大风与暴雨局部重叠。另有地震，先后不明。梦境中钥匙断裂。平行世界钥匙断裂。假如钥匙断裂。钥匙没有断裂。听说钥匙断裂。现实中钥匙完好。电池过热且保护失效导致首次停机。再次停机源于线路断开。停电之后警报响起。保护停用与电芯发烫共同造成第三次停机。昨天送书。今天回顾昨天送书。今天再次送书。当时林渡正在递出钥匙。林渡递出钩子。'
const identities = ['林渡', '钥匙', '蒙面人', '钩子', '窗台', '车站', '周宁'].map((name, i) => ({
  unit: 1, name, excerpt: ({ 钩子: "用钩子", 林渡: "林渡拿着", 钥匙: "拿着钥匙", 周宁: "周宁也回忆" })[name] ?? name, reason: '直接出现', attributes: { kind: [0, 2, 6].includes(i) ? 'person' : 'object' },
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
  })).slice(name === '钩子' ? 0 : 1))
const events = [
  event('蒙面人用钩子从窗台偷取钥匙送往车站', '偷取', { 蒙面人: '行动者', 钩子: '工具', 窗台: '来源', 钥匙: '被取物', 车站: '目标' }),
  event('钥匙失踪', '失踪', { 钥匙: '失踪物' }),
  { ...event('十年前仓库爆炸', '爆炸'), story_time: '十年前', accounts: [
    { ...quote('今天林渡回忆十年前仓库爆炸'), viewpoint: '林渡', told_at: '今天' },
    { ...quote('周宁也回忆十年前仓库爆炸'), viewpoint: '周宁' },
  ] },
  { ...event('今天仓库再次爆炸', '爆炸'), story_time: '今天' },
  ...[
    ['林渡打算归还钥匙', '归还', '打算归还', '计划'],
    ['林渡正在递出钥匙', '递出', '正在递出', '实际发生'],
    ['周宁拒收', '拒收', '拒收', '实际发生'],
    ['周宁没有接住', '接住', '没有接住', '否定'],
    ['林渡伸手递出钥匙，周宁接住', '递出', '接住', '实际发生'],
  ].map(([excerpt, action, outcome, nature], i) => ({
    ...event(excerpt, action, i < 2 ? { 林渡: '递交者', 钥匙: '被递交物' }
      : i < 4 ? { 周宁: '接收方' } : { 林渡: '递交者', 钥匙: '被递交物', 周宁: '接收方' }),
    nature, outcome: { excerpt: outcome, start: raw.indexOf(excerpt) + excerpt.indexOf(outcome) },
    steps: i === 4 ? ['伸手', '递出'].map(word => ({ excerpt: word, start: raw.indexOf(excerpt) + excerpt.indexOf(word) })) : [],
  })),
  { ...event('很久以前暴雨持续七天', '持续'), story_time: '很久以前' },
  ...[
    ['三天后放晴', '放晴', '三天后', '之后'],
    ['雨中打雷', '打雷', '雨中', '期间'],
    ['大风与暴雨局部重叠', '重叠', '待定', '局部重叠'],
    ['另有地震，先后不明', '地震', '待定', '先后不明'],
  ].map(([excerpt, action, story_time, relation]) => ({
    ...event(excerpt, action), story_time,
    time_links: [{ ...quote('很久以前暴雨持续七天'), action: '持续', relation }],
  })),
  ...[
    ['梦境中钥匙断裂', '梦境'], ['平行世界钥匙断裂', '平行世界'], ['假如钥匙断裂', '现实', '假设'],
    ['钥匙没有断裂', '现实', '否定'], ['听说钥匙断裂', '转述'], ['现实中钥匙完好', '现实'],
  ].map(([excerpt, layer, nature = '实际发生']) => ({
    ...event(excerpt, excerpt.slice(-2), { 钥匙: '物件' }), layer, nature,
  })),
]
const source = action => ({ ...quote(action), action })
const cause = (meaning, basis, ...actions) => ({ meaning, ...quote(basis), sources: actions.map(source) })
events.push(event('电池过热', '电池过热'), event('保护失效', '保护失效'),
  { ...event('首次停机', '停机'), causes: [
    cause('joint', '电池过热且保护失效导致首次停机', '保护失效', '电池过热'),
  ] },
  { ...event('再次停机', '停机'), causes: [
    cause('cause', '再次停机源于线路断开', '线路断开'),
  ] }, event('线路断开', '线路断开'))
events.push(event('停电', '停电'), {
  ...event('警报响起', '警报响起'), time_links: [{ ...source('停电'), relation: '之后' }],
}, event('保护停用', '保护停用'), event('电芯发烫', '电芯发烫'), {
  ...event('第三次停机', '停机'),
  causes: [cause('joint', '保护停用与电芯发烫共同造成第三次停机', '电芯发烫', '保护停用')],
})
events.push({ ...event('昨天送书', '送书'), story_time: '昨天',
  accounts: [{ ...quote('今天回顾昨天送书'), viewpoint: '回顾', told_at: '今天' }] },
{ ...event('今天回顾昨天送书', '送书'), story_time: '昨天' },
{ ...event('今天再次送书', '送书'), story_time: '今天' })
const partial = structuredClone(events)
events.push(event('当时林渡正在递出钥匙', '递出', { 林渡: '递交者', 钥匙: '被递交物' }),
  event('林渡递出钩子', '递出', { 林渡: '递交者', 钩子: '被递交物' }))
partial.find(e => e.excerpt === '首次停机').causes = [
  cause('cause', '电池过热且保护失效导致首次停机', '电池过热'),
]
partial.find(e => e.excerpt === '再次停机').causes = [
  cause('cause', '电池过热且保护失效导致首次停机。再次停机源于线路断开', '保护失效'),
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-occurrences-', port: 15311, apiPort: 18311,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: partial }),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events }) },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('事件次数')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/事件次数 · 编辑章节/).click()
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
  await button('自动身份 7').waitFor()
  await analyze('逐处指代')
  const missing = await analyze('分析剧情事实')
  assert.equal(missing.goal.complete, false)
  assert.ok(missing.stages[0].questions.some(q => q.start === raw.indexOf('且保护失效') && q.need === '共同条件'))
  await button('待核对').click()
  const crossed = page.locator('details').filter({ hasText: '因果依据涉及多次同类事件' })
  assert.equal(await crossed.count(), 1)
  assert.match(await crossed.locator('summary').textContent(), /再次停机/)
  const incomplete = page.locator('details').filter({ hasText: '请核对是否遗漏共同条件' })
  assert.equal(await incomplete.count(), 1)
  assert.match(await incomplete.locator('summary').textContent(), /首次停机/)
  await incomplete.locator('summary').click()
  await incomplete.getByRole('button', { name: '保护失效', exact: true }).waitFor()
  await button('故事身份').click()
  const { events: rows, stages } = await analyze('分析剧情事实')
  assert.ok(!stages[0].questions.some(q => q.need === '共同条件'))
  assert.deepEqual(rows[0].participants.map(p => [p.name, p.role]), Object.entries({
    蒙面人: '行动者', 钩子: '工具', 窗台: '来源', 钥匙: '被取物', 车站: '目标',
  }))
  assert.deepEqual(rows[1].participants.map(p => p.name), ['钥匙'])
  assert.deepEqual(rows.filter(row => row.action === '爆炸').map(row => [row.story_time, row.participants]),
    [['十年前', []], ['今天', []]])
  await button('剧情事实').click()
  await button('偷取').waitFor()
  assert.deepEqual(rows[2].accounts.map(a => a.viewpoint), ['林渡', '周宁'])
  assert.deepEqual(rows.slice(4, 9).map(row => [row.outcome.excerpt, row.is_fact]), [
    ['打算归还', false], ['正在递出', true], ['拒收', true], ['没有接住', false], ['接住', true],
  ])
  assert.deepEqual(rows[8].steps.map(s => raw.slice(s.start, s.end)), ['伸手', '递出'])
  assert.equal(rows[2].accounts[0].told_at, '今天')
  await button('林渡 · 今天 · 今天林渡回忆十年前仓库爆炸').waitFor()
  await button('周宁 · 周宁也回忆十年前仓库爆炸').waitFor()
  assert.deepEqual(rows.slice(14, 20).map(row => row.is_fact), [false, false, false, false, false, true])
  assert.equal(rows[9].story_time, '很久以前')
  assert.equal(rows[10].story_time, '三天后')
  const select = async text => {
    await page.getByRole('textbox', { name: '章节原文', exact: true }).evaluate((el, start) => {
      el.focus()
      el.setSelectionRange(start, start + 1)
    }, raw.indexOf(text))
    await page.getByText('所选原文的行动').waitFor()
  }
  for (const text of ['今天林渡回忆', '十年前仓库爆炸']) {
    await select(text)
    await button('林渡 · 今天 · 今天林渡回忆十年前仓库爆炸').waitFor()
    assert.equal(await button('爆炸').count(), 1)
  }
  await button('待核对').click()
  // 补交不会撤销已经采用的错误联系，原疑问仍应可见。
  assert.equal(await crossed.count(), 1)
  assert.equal(rows.filter(row => row.action === '停机').length, 3)
  assert.deepEqual(rows[23].causes.map(link => link.sources[0].excerpt), ['线路断开'])
  const account = page.locator('details').filter({ hasText: '爆炸 · 发生时间 · 十年前' })
  await account.locator('summary').click({ timeout: 3000 })
  await account.getByText(/剧情正文 · 林渡 · 讲述时间 · 今天/).waitFor()
  const duplicate = page.locator('details').filter({ hasText: '可能重复计算行动' })
  assert.equal(await duplicate.count(), 1)
  assert.match(await duplicate.textContent(), /今天回顾昨天送书/)
  assert.doesNotMatch(await duplicate.textContent(), /今天再次送书/)
  const unresolved = page.locator('details').filter({ hasText: '是复述还是另一次行动' })
  assert.equal(await unresolved.count(), 1)
  assert.match(await unresolved.textContent(), /当时林渡正在递出钥匙/)
  assert.doesNotMatch(await unresolved.textContent(), /递出钩子|周宁接住/)
  await button('剧情事实').click()
  await select('很久以前')
  for (const relation of ['之后', '期间', '局部重叠', '先后不明']) {
    await button(relation + ' · 很久以前暴雨持续七天').waitFor()
  }
  await select('伸手')
  await button('结果 · 接住').click()
  const selected = await page.getByRole('textbox', { name: '章节原文', exact: true })
    .evaluate(el => [el.selectionStart, el.selectionEnd])
  assert.deepEqual(selected, [raw.lastIndexOf('接住'), raw.lastIndexOf('接住') + 2])
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = (await send(chapter)).understanding.events
  assert.deepEqual(saved[23].causes.map(link => link.sources[0].excerpt), ['保护失效', '线路断开'])
  const expected = structuredClone(rows)
  for (const i of [22, 23]) expected[i].causes.unshift(missing.events[i].causes[0])
  assert.deepEqual(saved, expected)
  await open()
  await button('剧情事实').click()
  await select('首次停机')
  assert.equal(await button('明示原因 · 电池过热').count(), 0)
  await button('共同必要条件 · 保护失效').waitFor()
  await button('共同必要条件 · 电池过热').click()
  await select('再次停机')
  await button('明示原因 · 线路断开').waitFor()
  assert.equal(await button('共同必要条件 · 电池过热').count(), 0)
  await select('第三次停机')
  await button('共同必要条件 · 电芯发烫').waitFor()
  await button('共同必要条件 · 保护停用').waitFor()
  assert.equal(rows[26].causes, undefined)
  assert.deepEqual(rows[22].causes[0].sources.map(q => raw.slice(q.start, q.end)), ['保护失效', '电池过热'])
  await send(chapter, { raw_text: '序。' + raw }, 'PATCH')
  const shifted = (await send(chapter)).understanding.events
  assert.equal(shifted[22].causes[1].sources[0].start, raw.indexOf('保护失效') + 2)
  assert.equal(shifted[10].time_links[0].start, raw.indexOf('很久以前') + 2)
  assert.equal(shifted[8].participants[2].start, raw.lastIndexOf('周宁') + 2)
  assert.equal(shifted[8].steps[0].start, raw.lastIndexOf('伸手') + 2)
  assert.equal(shifted[8].outcome.start, raw.lastIndexOf('接住') + 2)
  assert.equal(shifted[2].accounts[0].start, raw.indexOf('今天林渡回忆') + 2)
  await send(chapter, { raw_text: '序。' + raw.replace('林渡回忆', '林渡否认').replace('七天', '五天') }, 'PATCH')
  const edited = (await send(chapter)).understanding.events
  assert.equal(edited[2].needs_review, true)
  assert.equal(edited[10].needs_review, true)
} finally {
  await cleanup()
}
