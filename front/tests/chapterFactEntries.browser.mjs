import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { createChapter, enterUnderstanding } from './chapter-entry.mjs'

const line = '林渡把工程师的眼镜递给阿旧。'
const job = '林渡任甲厂顾问'
const list = '甲厂顾问名录列有林渡'
const rule = '名录仅列在任者'
const cause = '电池过热。\n保护失效。\n这两项共同导致首次停机'
const scene = '老年阿旧白发，戴着墨镜'
const unknown = '他走出车间'
const lines = [line, ...[job, list, rule, scene, unknown, cause].map(text => text + '。')]
const raw = lines.join('')
const candidate = raw + '\n废弃片段：阿旧买下眼镜。'
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const identities = ['林渡', '工程师', '眼镜', '阿旧', '甲厂'].map((name, index) => ({
  unit: 1, name, excerpt: ['林渡把', '工程师的', '的眼镜', '给阿旧', '任甲厂'][index], reason: '直接出现',
  attributes: { kind: ['person', 'person', 'object', 'person', 'group'][index] },
  roles: index ? [] : [{ name: '递送员', scope: '交接时', reason: '承担递送', unit: 1, excerpt: '林渡把' }],
}))
const references = identities.flatMap(({ name, excerpt }, index) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, targets: [index], certainty: '已确定', role: '提及', reason: '原名', evidence: [excerpt],
    ...(!index && !n ? { role_index: 0 } : {}),
  })))
references.push({ excerpt: '他', targets: [0, 3], role: '主体', certainty: '多候选',
  reason: '未说明离开者', evidence: [line] })
const waits = [{ ...quote(unknown), need: '行动', anchor: quote('他') }]
const mentions = [{ unit: 1, excerpt: '眼镜', kind: '称谓', candidates: [
  { target: 2, evidence: { unit: 1, excerpt: '眼镜' }, reason: '原文明示', uncertainty: '未判归属' },
] }]
const event = (excerpt, action = excerpt) => ({
  ...quote(excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [],
})
const events = [
  { ...event(line, '递给'), transfer: { giver: 0, item: 7, recipient: 11 }, outcome: quote('递给阿旧'),
    participants: [0, 2, 3].map((identity_id, i) => ({
      identity_id, ...quote(identities[identity_id].name), role: ['递交者', '被递交物', '接收方'][i],
    })) },
  { ...event(scene, '戴着墨镜'), story_time: '老年', participants: [
    { start: raw.indexOf(scene) + 2, excerpt: '阿旧', identity_id: 3, role: '主体',
      features: [{ kind: '外貌', detail: '白发', duration: '阶段性', purpose: '辨认' }] },
  ] },
  event('电池过热'), event('保护失效'),
  { ...event('首次停机', '停机'), causes: [{ ...quote(cause), meaning: 'joint',
    sources: ['电池过热', '保护失效'].map(action => ({ ...quote(action), action })) }] },
]
const claim = source => ({ ...quote(line), code: 'owns', source, target: 2, scope: '现实',
  event_links: [{ ...quote(line), action: '递给', source_start: source ? 3 : 0, target_start: 7 }] })
const appointment = { ...quote(job), source: 0, target: 4, code: 'employed', qualifiers: { position: '顾问' }, scope: '开场' }
const relations = [claim(0), appointment, { ...appointment, ...quote(list), joint_sources: [quote(rule)] }]
const findings = [
  { claim: claim(0), kind: '转交', reason: '只证明转交', counter: [] },
  { claim: claim(1), kind: '客观归属', reason: '工程师的眼镜', counter: [], owner_anchor: quote('工程师') },
]
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-fact-entries-', port: 25662, apiPort: 28662,
  env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations, waits }),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings }) },
})
try {
  const page = await device()
  const controls = api + '/test/runtime-controls'
  const { send } = storyboardRequests(page, controls)
  const button = name => page.getByRole('button', { name, exact: true })
  const url = origin + '/projects/canvas-project?tab=chapters'
  for (const [index, title] of ['创意取用', '直接输入', '编辑已有'].entries()) {
    let { id, open } = await enterUnderstanding({ page, url, index, title, raw, candidate })
    const tasks = []
    const analyze = async name => {
      if (!await button(name).isVisible()) await button('分析设置').click()
      const receipt = page.waitForResponse(r => r.url().endsWith('/analysis/tasks'))
      await button(name).click()
      const response = await receipt
      assert.ok(response.ok(), await response.text())
      const task = (await response.json()).data.task_id
      tasks.push(task)
      await button('取消分析').waitFor({ state: 'hidden' })
      const result = await send(api + '/api/v1/film/tasks/' + task + '/result')
      assert.equal(result.status, 'succeeded', JSON.stringify(result))
      return result.result
    }
    await button('分析设置').click()
    assert.ok(await button('分析剧情事实').isDisabled())
    const classification = await analyze('仅内容分类')
    await button('故事身份').click()
    const people = (await analyze('仅全文身份')).identity_reading.identities
    await button('自动身份 5').waitFor()
    const refs = await analyze('逐处指代')
    const facts = await analyze('分析剧情事实')
    assert.equal(facts.events?.length, 5, JSON.stringify(facts.stages))
    assert.equal(facts.relations?.length, 3, JSON.stringify(facts.stages))
    assert.equal(facts.stages[0].withdrawn_ownership[0].source, people[0].id)
    assert.deepEqual(facts.relations.filter(row => row.code === 'owns').map(row => row.source), [people[1].id])
    assert.equal(facts.events[0].participants.at(-1).role, '仅关联')
    assert.equal(facts.events[0].participants[0].role_id, people[0].roles[0].id)
    assert.equal(facts.events[1].participants[0].features[0].detail, '白发')
    assert.equal(facts.events[4].causes[0].excerpt, cause)
    assert.equal(facts.fact_waits.find(row => row.anchor.excerpt === '他').status, '多候选')
    assert.deepEqual(facts.relations.filter(row => row.code === 'employed').map(row => row.excerpt), [job, list])
    assert.equal(facts.relations.find(row => row.excerpt === list).joint_sources[0].excerpt, rule)
    if (!id) id = await createChapter(page, !index)
    else {
      await button('保存').click()
      await page.getByText('章节已保存').waitFor()
    }
    const chapter = studio + '/chapters/' + id
    await open()
    await button('故事理解').click()
    const saved = await send(chapter)
    assert.deepEqual(saved.understanding.references, refs.references)
    assert.deepEqual(saved.understanding.relations, facts.relations)
    assert.deepEqual(saved.understanding.events, facts.events)
    assert.deepEqual(saved.understanding.fact_waits, facts.fact_waits)
    const calls = (await send(controls)).analysis_calls.map(text => JSON.parse(text))
    assert.equal(tasks.length, 4)
    assert.equal(calls.length, 5 * (index + 1))
    const payload = calls.at(-2)
    assert.equal(payload.raw_text, raw)
    assert.deepEqual(payload.references, refs.references)
    assert.deepEqual(payload.source_mentions, refs.source_mentions)
    assert.deepEqual(payload.classifications, classification.classifications)
    assert.deepEqual(calls.at(-1).review_objects, [people[2].id])
    await button('剧情事实').click()
    await button('眼镜 · 林渡结束持有 · 阿旧开始持有').waitFor()
    await button('阿旧 · 外貌 · 白发 · 阶段性 · 辨认').waitFor()
    await button('共同必要条件 · 保护失效').click()
    const field = page.getByRole('textbox', { name: '章节原文', exact: true })
    assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '保护失效')
    await button('返回判断').click()
    await button('故事身份').click()
    const group = page.getByRole('region', { name: '对象关系' })
    const select = name => group.getByRole('button', { name, exact: true }).click()
    for (const [name, excerpt] of [['工程师', line], ['眼镜', line], ['林渡', job], ['甲厂', rule]]) {
      await select(name)
      await select(excerpt)
      assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), excerpt)
      await button('返回判断').click()
    }
    const previous = await send(chapter + '/history')
    const decide = async () => {
      await group.getByText('处理判断', { exact: true }).click()
      await group.getByLabel('处理方式').selectOption('纠正理解')
      await group.getByLabel('决定理由').fill('任职限于名录发布日')
      await button('采用本章决定').click()
    }
    await select('甲厂')
    await decide()
    await button('撤回待保存决定').click()
    assert.deepEqual(await send(chapter + '/history'), previous)
    await decide()
    await button('保存').click()
    await page.getByText('章节已保存').waitFor()
    const history = await send(chapter + '/history')
    assert.deepEqual(history.slice(1), previous)
    const decided = history[0].understanding
    assert.deepEqual(decided.events, facts.events)
    assert.deepEqual(decided.fact_waits, facts.fact_waits)
    assert.deepEqual(decided.relations.filter(row => row.code === 'owns'), facts.relations.filter(row => row.code === 'owns'))
    assert.equal(decided.relations.filter(row => row.decision?.reason === '任职限于名录发布日').length, 2)
    await open()
    await button('故事理解').click()
    await button('故事身份').click()
    await select('甲厂')
    await group.getByText(/人工决定.*纠正理解.*任职限于名录发布日/).waitFor()
    if (index === 0) {
      const lookup = chapter + '/fact-use?use=saved&event=0&purpose=action'
      const source = await send(lookup)
      assert.equal(source.revision, history[0].id)
      assert.equal(source.sources[0].excerpt, line)
      // 同一主体失去项目读取权。读取历史必须同时撤下此前已打开的判断。
      await send(controls, { subject: ['default', 'admin'], denied_projects: ['canvas-project'] })
      const blocked = page.waitForResponse(r => r.url().endsWith('/' + id + '/history'))
      await button('版本历史').click()
      assert.equal((await blocked).status(), 403)
      await page.getByText('当前无法读取本章，恢复权限后请重新打开。').waitFor()
      const denied = await page.request.get(lookup)
      assert.equal(denied.status(), 403)
      assert.doesNotMatch(await denied.text(), /林渡|阿旧|眼镜/)
      assert.equal(await field.count(), 0)
      assert.doesNotMatch(await page.locator('body').innerText(), /林渡|阿旧|眼镜|甲厂|名录发布日/)
      await send(controls, { subject: ['default', 'admin'] })
      assert.deepEqual(await send(lookup), source)
      await open()
      await button('故事理解').click()
      await button('故事身份').click()
      await select('甲厂')
      await group.getByText(/人工决定.*纠正理解.*任职限于名录发布日/).waitFor()
      assert.deepEqual(await send(chapter + '/history'), history)
    }
    await send(controls, { subject: ['default', 'other'], denied_projects: ['canvas-project'] })
    for (const [resource, status] of [[chapter, 403], [chapter + '/history', 403],
      [api + '/api/v1/film/tasks/' + tasks.at(-1) + '/result', 404]]) {
      const denied = await page.request.get(resource)
      assert.equal(denied.status(), status)
      assert.doesNotMatch(await denied.text(), /林渡|阿旧|眼镜|甲厂|保护失效/)
    }
    await page.reload()
    await page.waitForLoadState('networkidle')
    assert.equal(await field.count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), /林渡|阿旧|眼镜|甲厂|保护失效/)
    await send(controls, { subject: ['default', 'admin'] })
    assert.deepEqual(await send(chapter + '/history'), history)
    assert.equal((await send(controls)).analysis_calls.length, calls.length)
  }
} finally {
  await cleanup()
}
