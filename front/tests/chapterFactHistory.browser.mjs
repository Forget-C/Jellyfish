import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

for (const revised of [false, true]) {
  const job = revised ? '东站林先生受聘于甲厂，职务为顾问' : '东站林先生任甲厂顾问'
  const list = '甲厂顾问名录列有东站林先生'
  const rule = '名录仅列在任者'
  const scene = '老年林渡白发，戴着眼镜'
  const cause = revised ? '保护失效。\n电池过热。\n首次停机是二者共同作用的结果' : '电池过热。\n保护失效。\n这两项共同导致首次停机'
  const other = '再次停机源于线路断开'
  const lines = [job, '西站林先生到访', list, rule, scene, cause, other]
  const raw = lines.join('。') + '。'
  const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
  const identities = [
    { name: '林先生', excerpt: revised ? '东站林先生受聘' : '东站林先生任', attributes: { kind: 'person' } },
    { name: '甲厂', excerpt: revised ? '受聘于甲厂' : '任甲厂顾问', attributes: { kind: 'group' } },
    { name: '林先生', excerpt: '西站林先生', attributes: { kind: 'person' } },
    { name: '林渡', excerpt: '老年林渡', attributes: { kind: 'person' },
      roles: [{ name: '老年', scope: '老年', reason: '原文明示', unit: 1, excerpt: '老年林渡' }] },
  ].map(item => ({ ...item, unit: 1, reason: '原文明示' }))
  const references = [
    { excerpt: '东站林先生', occurrence: 2, targets: [0], evidence: [job] },
    { excerpt: '甲厂', occurrence: 2, targets: [1], evidence: [job] },
    { excerpt: '林渡', targets: [3], role_index: 0, evidence: ['老年林渡'] },
  ].map(item => ({ ...item, role: '提及', certainty: '已确定', reason: '原文明示' }))
  const relation = { ...quote(job), source: 0, target: 1, code: 'employed', qualifiers: { position: '顾问' }, scope: '开场' }
  const relations = [relation, { ...relation, reverse: true, source: 1, target: 0 },
    { ...relation, ...quote(list), joint_sources: [quote(rule)] }]
  const event = (excerpt, action = excerpt) => ({
    ...quote(excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [],
  })
  const link = (meaning, basis, ...actions) => ({
    ...quote(basis), meaning, sources: actions.map(action => ({ ...quote(action), action })),
  })
  const events = [
    { ...event(scene, '戴着眼镜'), story_time: '老年', participants: [
      { ...quote('林渡'), identity_id: 3, role: '主体',
        states: [{ ...quote('戴着眼镜'), value: '佩戴眼镜', change: 'observed' }],
        features: [{ kind: '外貌', detail: '白发', duration: '阶段性', purpose: '辨认' }] },
    ] },
    event('电池过热'), event('保护失效'),
    { ...event('首次停机', '停机'), causes: [link('joint', cause, '电池过热', '保护失效')] },
    { ...event('再次停机', '停机'), causes: [link('cause', other, '线路断开')] }, event('线路断开'),
  ]
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-fact-history-', port: 26555, apiPort: 27555,
    env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(line => ({ excerpt: line + '。', category: '剧情正文' })) }),
      CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations }) },
  })
  try {
    const page = await device()
    const { send } = storyboardRequests(page)
    const button = name => page.getByRole('button', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    await page.goto(url)
    await button(/新建章节/).click()
    await page.getByRole('radio', { name: '已有章节内容' }).check()
    await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('停机记录')
    await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
    const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
    await button('创建并继续').click()
    const chapter = studio + '/chapters/' + (await (await created).json()).data.id
    const open = async () => {
      await page.goto(url)
      await button(/停机记录 · 编辑章节/).click()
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
    const people = (await analyze('仅全文身份')).identity_reading.identities
    await button('自动身份 4').waitFor()
    await analyze('逐处指代')
    const facts = await analyze('分析剧情事实')
    assert.equal(facts.relations?.length, 2, JSON.stringify(facts.stages))
    assert.equal(facts.events?.length, events.length, JSON.stringify(facts.stages))
    assert.notEqual(people[0].id, people[2].id)
    for (const row of facts.relations) {
      assert.deepEqual([row.code, row.source, row.target, row.qualifiers.position, row.scope],
        ['employed', people[0].id, people[1].id, '顾问', '开场'])
    }
    assert.deepEqual(facts.relations.map(row => row.excerpt), [job, list])
    assert.equal(facts.relations[1].joint_sources[0].excerpt, rule)
    const [actor] = facts.events[0].participants
    assert.equal(actor.role_id, people[3].roles[0].id)
    assert.equal(facts.events[0].story_time, '老年')
    assert.equal(actor.features[0].detail, '白发')
    assert.equal(actor.states[0].value, '佩戴眼镜')
    assert.equal(facts.events[3].causes[0].excerpt, cause)
    assert.deepEqual(facts.events.filter(row => row.action === '停机').map(row =>
      [row.excerpt, row.causes[0].meaning]), [['首次停机', 'joint'], ['再次停机', 'cause']])
    for (const row of [facts.events[3], facts.events[4]]) {
      for (const point of [row, row.causes[0], ...row.causes[0].sources]) {
        assert.equal(raw.slice(point.start, point.end), point.excerpt)
      }
    }
    assert.equal(facts.events[4].causes[0].sources[0].excerpt, '线路断开')
    assert.deepEqual(facts.events[3].causes[0].sources.map(item => item.action), ['电池过热', '保护失效'])
    const current = async () => (await send(chapter)).understanding
    const history = () => send(chapter + '/history')
    const check = state => {
      assert.deepEqual(state.relations, facts.relations)
      assert.deepEqual(state.events, facts.events)
    }
    check(await current())
    await button('剧情事实').click()
    const field = page.getByRole('textbox', { name: '章节原文', exact: true })
    const locate = async excerpt => {
      await field.evaluate((el, start) => {
        el.focus()
        el.setSelectionRange(start, start + 1)
      }, raw.indexOf(excerpt))
      await page.getByText('所选原文的行动').waitFor()
    }
    await locate('电池过热')
    await button('共同必要条件 · 保护失效').click({ timeout: 3000 })
    assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '保护失效')
    const save = async () => {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    await save()
    const [record] = await history()
    check(record.understanding)
    await open()
    check(await current())
    await button('剧情事实').click()
    await button('老年 · 外貌 · 白发 · 阶段性 · 辨认').waitFor()
    const decision = { action: '补充适用限制', reason: '仅在开场介绍职务' }
    await send(chapter, { relation_decisions: [{ ...decision, evidence: facts.relations }] }, 'PATCH')
    const limited = await current()
    assert.deepEqual(limited.relations, facts.relations.map(row => ({ ...row, decision })))
    assert.deepEqual(limited.events, facts.events)
    const [restricted] = await history()
    assert.deepEqual(restricted.understanding.relations, limited.relations)
    const edited = raw.replace('保护失效。\n', '')
    await send(chapter, { raw_text: edited }, 'PATCH')
    const changed = await current()
    assert.equal(changed.events[3].causes[0].needs_review, true)
    assert.ok(!changed.events[3].needs_review)
    assert.ok(!changed.events[4].causes[0].needs_review)
    assert.equal(changed.events[4].causes[0].sources[0].start, edited.indexOf('线路断开'))
    assert.deepEqual(changed.relations, limited.relations)
    await send(chapter, { raw_text: edited.replace(rule + '。', '') }, 'PATCH')
    const [kept, lost] = (await current()).relations
    assert.deepEqual(kept, limited.relations[0])
    assert.equal(lost.needs_review, true)
    const before = await history()
    check(before.find(row => row.id === record.id).understanding)
    await open()
    await button('版本历史').click()
    await button(new RegExp('比较记录 #' + restricted.id + ' ·')).click()
    await button('整条恢复到草稿').click()
    assert.equal(await field.inputValue(), raw)
    await button('剧情事实').click()
    await button('共同必要条件 · 保护失效').waitFor()
    await button('老年 · 外貌 · 白发 · 阶段性 · 辨认').waitFor()
    await button('故事身份').click()
    await page.getByText(/仅在开场介绍职务/).first().waitFor()
    assert.deepEqual(await history(), before)
    await save()
    assert.deepEqual((await current()).relations, limited.relations)
    assert.deepEqual((await current()).events, facts.events)
    assert.deepEqual((await history()).slice(1), before)
  } finally {
    await cleanup()
  }
}
