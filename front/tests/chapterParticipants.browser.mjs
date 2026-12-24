import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const raw = '青年林渡把信交给老年林渡，老年人雨天不戴帽，白发，人称老林，曾任船长，能潜水，随身带哨，左手受伤。搜救队三人身着蓝衣抵达。他们身着蓝衣列队，队长和队员共同搬箱子并由前者领路。东站林先生按站长远程命令，提及小陈后，把缺席工程师的左副眼镜与右副眼镜交给西站林先生，左镜腿掉落，传来沙哑的声音。'
const identities = [
  { unit: 1, name: '林渡', excerpt: '青年林渡', attributes: { kind: 'person' }, reason: '跨时相见',
    roles: ['青年', '老年'].map(name => ({ name, scope: name, reason: '原注明示', unit: 1, excerpt: name + '林渡' })) },
  { unit: 1, name: '信', excerpt: '信', attributes: { kind: 'object' }, reason: '直接出现' },
  ...['搜救队', '队长', '队员', '箱子', '东站林先生', '站长', '小陈', '工程师', '左副眼镜', '右副眼镜', '西站林先生', '左镜腿'].map((excerpt, i) => ({
    unit: 1, excerpt, name: ['东站林先生', '西站林先生'].includes(excerpt) ? '林先生'
      : excerpt.includes('眼镜') ? '眼镜' : excerpt,
    attributes: { kind: !i ? 'group' : [3, 8, 9, 11].includes(i) ? 'object' : 'person' }, reason: '原文分别出现',
  })),
]
const mentions = [{ unit: 1, excerpt: '左镜腿', kind: '称谓', candidates: [
  { target: 13, evidence: { unit: 1, excerpt: '左镜腿掉落' }, reason: '独立掉落', uncertainty: '未指明归属' },
] }]
const references = ['青年', '老年'].map((name, role_index) => ({
  excerpt: '林渡', occurrence: role_index + 1, role_index, targets: [0], evidence: [name + '林渡'],
  role: '行动者', certainty: '已确定', reason: '跨时相见',
}))
references.push({ excerpt: '他们', targets: [2], role: '行动者', scope: '群体本身', reason: '承接队伍',
  certainty: '已确定', evidence: ['搜救队三人身着蓝衣抵达'] })
const event = (excerpt, action, ...people) => ({
  start: raw.indexOf(excerpt), excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: people.map(([identity_id, word, role, offset = excerpt.indexOf(word), extra]) => ({
    identity_id, role, start: raw.indexOf(excerpt) + offset, excerpt: word, ...extra,
  })),
})
const events = [
  event('青年林渡把信交给老年林渡，老年人雨天不戴帽，白发，人称老林，曾任船长，能潜水，随身带哨，左手受伤', '交给', [0, '林渡', '接收方', 10], [1, '信', '被递交物'], [0, '林渡', '递交者', 2]),
  event('搜救队三人身着蓝衣抵达', '抵达', [2, '搜救队', '行动者']),
  event('他们身着蓝衣列队，队长和队员共同搬箱子并由前者领路', '搬', [3, '队长', '搬运者', 9, { additional_roles: ['领路者'] }],
    [4, '队员', '搬运者'], [5, '箱子', '搬运物'], [2, '他们', '列队者']),
  event(raw.slice(raw.indexOf('东站')), '交给', [6, '东站林先生', '递交者'], [7, '站长', '远程下令者'],
    [8, '小陈', '仅被谈论'], [9, '工程师', '仅关联'], [10, '左副眼镜', '被递交物'],
    [11, '右副眼镜', '被递交物'], [12, '西站林先生', '接收方'], [13, '左镜腿', '脱落部件']),
]
events[0].participants[0].features = [
  { kind: '外貌', detail: '白发', duration: '阶段性', purpose: '辨认' },
  { kind: '习惯', detail: '不戴帽', change: '否定', duration: '阶段性', condition: '雨天', purpose: '连续性' },
]
for (const [kind, detail, purpose] of [
  ['称谓', '老林', '辨认'], ['经历', '曾任船长', '剧情'], ['职业', '船长', '剧情'],
  ['能力', '能潜水', '制作'], ['随身物', '随身带哨', '连续性'],
]) events[0].participants[0].features.push({ kind, detail, purpose, duration: '阶段性' })
events[0].participants[0].states = [{ start: raw.indexOf('左手受伤'), excerpt: '左手受伤', value: '左手受伤', change: 'observed' }]
events[0].participants[2].features = [{ kind: '外貌', detail: '左手受伤', purpose: '连续性', duration: '阶段性' }]
events[2].participants[3].states = [{ start: raw.indexOf('蓝衣列队'), excerpt: '蓝衣', change: 'observed', value: '蓝衣' }]
events[2].participants[0].features = [{ kind: '外貌', detail: '蓝衣', purpose: '连续性', duration: '长期' }]
events[2].participants[0].states = [{ start: raw.indexOf('领路'), excerpt: '领路', change: 'observed', value: '领路' }]
events[2].participants[0].features.push({ kind: '习惯', detail: '领路', purpose: '剧情', duration: '长期' })
events[3].features = [{ kind: '声音', detail: '沙哑', duration: '未知', purpose: '剧情' }]
const { start, excerpt, action } = events[3]
const relations = [{
  start, excerpt, code: 'owns', source: 9, target: 10, scope: '交接',
  event_links: [{ start, excerpt, action, source_start: raw.indexOf('工程师'), target_start: raw.indexOf('左副眼镜') }],
}]
const partial = structuredClone(events)
partial[0].participants[0].features = partial[0].participants[0].features.filter(f => f.kind !== '称谓')
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-participants-', port: 15312, apiPort: 18312,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions),
    CANVAS_BROWSER_RECHECK_FACTS: JSON.stringify({ events, relations }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events: partial }),
  },
})
try {
  const page = await device()
  const { send } = storyboardRequests(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  await page.goto(url)
  await button(/新建章节/).click()
  await page.getByRole('radio', { name: '已有章节内容' }).check()
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('事件参与者')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/事件参与者 · 编辑章节/).click()
    await button('故事理解').click()
  }
  const analyze = async name => {
    if (!await button(name).isVisible()) await button('分析设置').click()
    if (name === '分析剧情事实') await page.getByRole('textbox', { name: '本次生成建议' }).fill('追踪老年林渡雨天不戴帽的细节')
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
  const roster = (await analyze('仅全文身份')).identity_reading.identities
  await button('自动身份 14').waitFor()
  const refs = (await analyze('逐处指代')).references
  assert.equal(refs.length, 3, JSON.stringify(refs))
  const first = await analyze('分析剧情事实')
  assert.equal(first.goal.complete, false)
  assert.ok(first.stages[0].questions.some(q => q.start === raw.indexOf('人称') && q.need === '角色称谓'))
  assert.deepEqual(first.relations ?? [], [])
  const second = await analyze('分析剧情事实')
  assert.ok(!second.stages[0].questions.some(q => q.need === '角色称谓'))
  const [older, letter, younger] = second.events[0].participants
  assert.deepEqual(older.features.map(f => f.detail), ['白发', '不戴帽', '老林', '曾任船长', '船长', '能潜水', '随身带哨'])
  assert.equal(younger.features?.[0].detail, '左手受伤')
  assert.ok(first.events[3].participants.every(p => !p.features))
  assert.equal(first.events[3].features[0].detail, '沙哑')
  assert.equal(older.identity_id, younger.identity_id)
  assert.notEqual(letter.identity_id, older.identity_id)
  assert.equal(older.role_id, refs.find(r => r.start === 10).role_id)
  assert.equal(younger.role_id, refs.find(r => r.start === 2).role_id)
  assert.notEqual(younger.role_id, older.role_id)
  const controls = await (await page.request.get(api + '/test/runtime-controls')).json()
  const payload = controls.analysis_calls.map(JSON.parse).findLast(call => 'resolved_waits' in call)
  assert.equal(payload.suggestion, '追踪老年林渡雨天不戴帽的细节')
  assert.equal(payload.source_mentions[0].excerpt, '左镜腿')
  assert.equal(payload.source_mentions[0].candidates[0].target, roster[13].id)
  const [, group, team, delivery] = first.events
  assert.deepEqual(group.participants.map(p => p.identity_id), [roster[2].id])
  assert.deepEqual(team.participants.filter(p => p.role === '搬运者').map(p => p.name), ['队长', '队员'])
  assert.deepEqual(team.participants[0].additional_roles, ['领路者'])
  assert.deepEqual(delivery.participants.map(p => [p.name, p.role]), [
    ['林先生', '递交者'], ['站长', '远程下令者'], ['小陈', '仅被谈论'], ['工程师', '仅关联'],
    ['眼镜', '被递交物'], ['眼镜', '被递交物'], ['林先生', '接收方'], ['左镜腿', '脱落部件'],
  ])
  assert.deepEqual(delivery.participants.map(p => p.identity_id), roster.slice(6).map(p => p.id))
  assert.equal(second.relations.length, 1)
  const [link] = second.relations
  assert.equal(link.source, roster[9].id)
  assert.equal(link.target, roster[10].id)
  assert.equal(link.pending_review, true)
  assert.deepEqual(link.event_links, relations[0].event_links)
  await button('剧情事实').click()
  await page.getByText('待语义复核 · 工程师 · 拥有 · 左副眼镜', { exact: true }).waitFor({ timeout: 5000 })
  await page.getByText(/林渡（老年 · 接收方）/).first().waitFor()
  await page.getByText(/队长（搬运者 · 领路者）/).first().waitFor()
  await button('内容分类').click()
  await button('核对疑问').click()
  await page.locator('summary').filter({ hasText: '群体观察不能证明个人特征' }).waitFor({ timeout: 3500 })
  const observation = page.locator('summary').filter({ hasText: '一次观察不能证明长期特征' })
  await observation.waitFor({ timeout: 3500 })
  assert.match(await observation.innerText(), /队长.*领路/)
  const unresolved = page.locator('details').filter({ has: page.locator('summary', { hasText: '特征所指未定' }) })
  await unresolved.locator('summary').click({ timeout: 3500 })
  assert.match(await unresolved.innerText(), /声音.*沙哑/)
  await unresolved.getByRole('button', { name: '沙哑', exact: true }).click()
  await button('返回判断').click()
  const mismatch = page.locator('details').filter({ has: page.locator('summary', { hasText: '特征与状态所属阶段不一致' }) })
  await mismatch.locator('summary').click({ timeout: 3000 })
  assert.match(await mismatch.innerText(), /青年.*递交者[\s\S]*老年.*接收方/)
  await mismatch.getByRole('button', { name: '左手受伤', exact: true }).click()
  assert.equal(await page.getByRole('textbox', { name: '章节原文', exact: true })
    .evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '左手受伤')
  await button('返回判断').click()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  const saved = (await send(chapter)).understanding
  assert.deepEqual(saved.events, second.events)
  assert.deepEqual(saved.relations, second.relations)
  await open()
  await button('剧情事实').click()
  await button('待核对 · 声音 · 沙哑 · 未知 · 剧情').waitFor({ timeout: 5000 })
  const choose = async label => {
    const filter = page.getByRole('combobox', { name: '按参与者查看行动' })
    await filter.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await filter.click()
    await page.locator('.ant-select-item-option-content').filter({ hasText: label }).click({ timeout: 5000 })
  }
  await choose('林渡 · 青年')
  assert.equal(await button(/^老年 ·/).count(), 0)
  await choose('林渡 · 老年')
  assert.equal(await button(/^老年 ·/).count(), 7)
  await button('老年 · 习惯 · 不戴帽 · 阶段性 · 否定 · 雨天 · 连续性').click({ timeout: 5000 })
  const rawBox = page.getByRole('textbox', { name: '章节原文', exact: true })
  assert.equal(await rawBox.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), events[0].excerpt)
  const [record] = await send(chapter + '/history')
  const adjust = async (change) => {
    const preview = await send(chapter + '/identity-preview', { identity_changes: [change] })
    assert.ok(preview.confirmation, JSON.stringify(preview.conflicts))
    await send(chapter, { identity_changes: [{ ...change, confirmation: preview.confirmation }] }, 'PATCH')
    return (await send(chapter)).understanding
  }
  const merged = await adjust({ source: roster[9].id, target: roster[8].id, reason: '工程师就是小陈' })
  assert.equal(merged.events[3].participants[3].identity_id, roster[8].id)
  assert.equal(merged.relations[0].source, roster[8].id)
  assert.deepEqual(merged.events.slice(0, 3), saved.events.slice(0, 3))
  const engineer = { start: raw.indexOf('工程师'), end: raw.indexOf('工程师') + 3, excerpt: '工程师' }
  const split = await adjust({ source: roster[8].id, target: 'engineer', move: [engineer], reason: '两人分别出现' })
  assert.deepEqual(split.events[3].participants.slice(2, 4).map(p => [p.identity_id, p.name]),
    [[roster[8].id, '小陈'], ['engineer', '工程师']])
  assert.equal(split.relations[0].source, 'engineer')
  assert.equal(split.relations[0].target, roster[10].id)
  assert.deepEqual(split.events.slice(0, 3), saved.events.slice(0, 3))
  const { id, name, scope, reason, start: at, end, excerpt: words } = roster[0].roles.find(r => r.id === older.role_id)
  const role = { id, name, scope, reason, start: at, end, excerpt: words }
  const change = { reassignment: id, edits: { [roster[6].id]: [role] } }
  const preview = await send(chapter + '/identity-preview', { role_changes: change })
  assert.ok(preview.understanding.events[0].participants[0].needs_review)
  await send(chapter, { role_changes: { ...change, confirmation: preview.confirmation } }, 'PATCH')
  const moved = (await send(chapter)).understanding
  assert.deepEqual(moved.events, preview.understanding.events)
  assert.deepEqual(moved.events.slice(1), split.events.slice(1))
  const [pending, , stillYoung] = moved.events[0].participants
  assert.equal(pending.identity_id, roster[0].id)
  assert.equal(pending.excerpt, '林渡')
  assert.match(pending.reference_issue, /阶段/)
  assert.deepEqual(pending.features, older.features)
  assert.deepEqual(stillYoung, younger)
  assert.equal(moved.references.find(r => r.start === at + 2).role_id, null)
  assert.equal((await (await page.request.get(api + '/test/runtime-controls')).json()).analysis_calls.length,
    controls.analysis_calls.length)
  // 前一次原文选区可能已暂存。外部 PATCH 后须先切换到最新理解。
  const openLatest = async () => {
    await open()
    const latest = button('放弃本地修改并使用最新内容')
    if (await latest.isVisible()) {
      await latest.click()
      await latest.waitFor({ state: 'hidden' })
    }
    await button('剧情事实').click()
  }
  await openLatest()
  const reading = page.getByRole('complementary', { name: '理解结果' })
  await reading.getByText(/^阶段待核对 · 林渡/).waitFor()
  const uncertain = reading.getByRole('button', { name: /^待核对 ·/ })
  for (const feature of older.features) {
    await uncertain.filter({ hasText: ' · ' + feature.kind + ' · ' + feature.detail + ' · ' }).waitFor()
  }
  assert.equal(await button(/^老年 ·/).count(), 0)
  await send(chapter, { restore_record_id: record.id }, 'PATCH')
  const decision = { action: '暂缓', reason: '交接不能证明拥有' }
  await send(chapter, { relation_decisions: [{ ...decision, evidence: saved.relations }] }, 'PATCH')
  const protectedState = await adjust({ source: roster[9].id, target: roster[8].id, reason: '工程师就是小陈' })
  assert.equal(protectedState.relations[0].source, roster[9].id)
  assert.equal(protectedState.relations[0].needs_review, true)
  assert.deepEqual(protectedState.relations[0].decision, decision)
  await openLatest()
  await reading.getByRole('button', { name: /关系两端待核对.*工程师.*眼镜/ }).waitFor({ timeout: 5000 })
} finally {
  await cleanup()
}
