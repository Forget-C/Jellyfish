import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'
import { enterUnderstanding } from './chapter-entry.mjs'

const raw = '早晨阿旧误认林渡拥有眼镜。随后收起眼镜。'
const quote = excerpt => ({ start: raw.indexOf(excerpt), excerpt })
const identities = [{ name: '阿旧', unit: 1, excerpt: '阿旧', attributes: { kind: 'person' }, reason: '具名' }]
const events = [{ ...quote('早晨阿旧误认林渡拥有眼镜'), action: '误认', nature: '实际发生', layer: '现实', story_time: '早晨', audience: '可见',
  participants: [{ ...quote('阿旧'), role: '认知者', identity_id: 0 }],
  cognition: { ...quote('林渡拥有眼镜'), scope: '早晨', stance: '误认', basis: quote('误认') } }]
const valid = { summary: '早晨阿旧误以为眼镜归林渡。', events: [1],
  views: [{ event: 1, field: 'cognition', value: '误认', when: '早晨', wording: '阿旧误以为' }] }
await check({ raw, identities, events: [...events, {
  ...quote('随后收起眼镜'), action: '收起', nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见', participants: [],
}], valid: { ...valid, summary: '早晨阿旧误以为眼镜归林渡，收起眼镜。', events: [1, 2] } })

for (const [line, wording, listener, change, stance] of [
  ['', ''],
  ['阿旧离开，没有听见', '阿旧离开，未听见澄清'],
  ['小周听清眼镜归工程师', '小周听见了澄清', '小周'],
  ['阿旧听清眼镜归工程师', '阿旧听清后拒信', '阿旧', '拒绝相信', '拒信'],
  ['阿旧听清眼镜归工程师', '阿旧听清后改信', '阿旧', '改信', '相信'],
]) {
  const lines = ['早晨阿旧误认林渡拥有眼镜', '午间林渡澄清眼镜归工程师']
  if (line) lines.push('午间' + line)
  if (change) lines.push('傍晚阿旧' + change + '眼镜归工程师')
  const text = lines.join('。') + '。'
  const people = ['阿旧', '林渡', ...(listener === '小周' ? ['小周'] : [])].map((name, index) => ({
    name, unit: 1, excerpt: ['早晨阿旧', '午间林渡', '小周听清'][index], attributes: { kind: 'person' }, reason: '原名',
  }))
  const refs = []
  const rows = lines.map((excerpt, i) => {
    const start = text.indexOf(excerpt)
    const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
    const name = i === 1 ? '林渡' : i === 2 && listener ? listener : '阿旧'
    const identity_id = people.findIndex(p => p.name === name)
    refs.push({ excerpt: name, occurrence: text.slice(0, start).split(name).length, targets: [identity_id],
      role: '行动者', certainty: '已确定', reason: '原名', evidence: [people[identity_id].excerpt] })
    const role = ['认知者', '原说话者', listener ? '听者' : '主体', '认知者'][i]
    const event = { start, excerpt, nature: '实际发生', layer: '现实', audience: '可见',
      story_time: ['早晨', '午间', '午间', '傍晚'][i], action: ['误认', '澄清', listener ? '听清' : '离开', change][i],
      participants: [{ ...anchor(name), role, identity_id }] }
    if (!i) event.cognition = events[0].cognition
    if (i === 1) event.statement = { ...anchor('眼镜归工程师'), scope: '午间', channel: '对话', stance: '肯定' }
    if (i === 2 && listener) event.reception = { ...anchor('眼镜归工程师'), channel: '直接', basis: anchor('听清') }
    if (i === 3) event.cognition = { ...anchor('眼镜归工程师'), scope: '午间', stance, basis: anchor(change) }
    return event
  })
  const views = [...valid.views, { event: 2, field: 'statement', value: '对话', when: '午间', wording: '林渡澄清' }]
  if (line && !listener) views.push({ event: 3, field: 'nature', value: '实际发生', when: '午间', wording: '阿旧离开' })
  if (listener) views.push({ event: 3, field: 'reception', value: '直接', when: '午间', wording })
  if (change) views.push({ event: 4, field: 'cognition', value: stance, when: '傍晚', wording })
  await check({ raw: text, events: rows, identities: people, refs, valid: {
    summary: '早晨阿旧误以为林渡是物主。午间林渡澄清眼镜归工程师。' + (wording ? wording + '。' : ''),
    events: rows.map((_, i) => i + 1), views,
  } })
}

for (const stance of ['相信', '误认']) {
  const proof = '次日林渡买下眼镜'
  const first = '早晨阿旧' + stance + '林渡拥有眼镜'
  const account = first + '。午间小周转述林渡自称拥有眼镜。' + proof + '。'
  const people = ['阿旧', '林渡', '眼镜', '小周'].map((name, index) => ({
    name, unit: 1, excerpt: ['早晨阿旧', '林渡拥有', '买下眼镜', '小周转述'][index],
    attributes: { kind: index === 2 ? 'object' : 'person' }, reason: '具名',
  }))
  const anchor = excerpt => ({ start: account.indexOf(excerpt), excerpt })
  const participant = (identity_id, role) => {
    const excerpt = people[identity_id].name
    return { identity_id, role, excerpt, start: account.indexOf(excerpt, account.indexOf('午间')) }
  }
  await check({ raw: account, identities: people,
    refs: people.flatMap(({ name, excerpt }, index) => Array.from({ length: account.split(name).length - 1 }, (_, i) => ({
      excerpt: name, occurrence: i + 1, role: '行动者', targets: [index], certainty: '已确定', reason: '具名', evidence: [excerpt],
    }))),
    events: [
      { ...events[0], excerpt: first, action: stance,
        cognition: { ...events[0].cognition, stance, basis: anchor(stance) } },
      { ...anchor('午间小周转述林渡自称拥有眼镜'), action: '转述', nature: '实际发生', layer: '现实', story_time: '午间', audience: '可见',
        participants: [participant(1, '原说话者'), participant(3, '转述者')],
        statement: { ...anchor('自称拥有眼镜'), scope: '午间', channel: '转述', stance: '肯定' } },
    ],
    relations: [{ ...anchor(proof), source: 1, target: 2, code: 'owns', scope: '现实', period: { change: 'started', when: '次日' } }],
    valid: { summary: '早晨阿旧' + stance + '林渡是物主，午间小周转述林渡的自称。次日林渡买下眼镜。', events: [1, 2], relations: [1],
      views: [{ event: 1, field: 'cognition', value: stance, when: '早晨', wording: '阿旧' + stance },
        { event: 2, field: 'statement', value: '转述', when: '午间', wording: '小周转述林渡的自称' }] },
  })
}

async function check({ raw, events, identities, valid, refs, relations }) {
  if (process.argv[2] && !valid.summary.includes(process.argv[2])) return
  const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
    prefix: 'chapter-outline-views-', port: 25649 + (relations ? 10 : events.length), apiPort: 28649 + (relations ? 10 : events.length),
    env: { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
      CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
      CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
      CANVAS_BROWSER_REFERENCES: JSON.stringify(refs),
      ...(relations && { CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
        { claim: relations[0], kind: '客观归属', reason: '次日买下，自此拥有', counter: [] },
      ] }) }),
      CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations }),
      CANVAS_BROWSER_OUTLINE: JSON.stringify(valid),
      CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify([
        { summary: '林渡拥有眼镜。', events: [1] },
        { ...valid, items: [{ kind: '新信息', text: '阿旧已知物主', events: [1],
          views: [{ event: 1, field: 'cognition', value: '已知', when: '早晨', wording: '阿旧已知' }] }] },
        { gap: { start: 0, reason: '关键物主缺失，只有误认依据' } },
      ]) },
  })
  try {
    const page = await device()
    const controls = api + '/test/runtime-controls'
    const { send } = storyboardRequests(page, controls)
    const button = name => page.getByRole('button', { name, exact: true })
    const url = origin + '/projects/canvas-project?tab=chapters'
    const { id } = await enterUnderstanding({ page, url, index: 2, title: '所知', raw })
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
      return result.error || result.result
    }
    await analyze('仅内容分类')
    await button('故事身份').click()
    await analyze('仅全文身份')
    if (refs) await analyze('逐处指代')
    const facts = await analyze('分析剧情事实')
    assert.equal(facts.events.length, events.length, JSON.stringify(facts))
    if (relations) {
      assert.equal(facts.relations?.length, 1, JSON.stringify(facts))
      assert.ok(!facts.relations[0].pending_review, JSON.stringify(facts.relations))
    }
    assert.equal(facts.events[0].cognition.stance, events[0].cognition.stance)
    const generated = await analyze('生成大纲')
    assert.equal(generated.outline.summary, valid.summary)
    assert.deepEqual(JSON.parse((await send(controls)).analysis_calls.at(-1)).events, facts.events)
    if (relations) {
      assert.deepEqual(generated.outline.relations, facts.relations)
      assert.equal(facts.relations[0].period.when, '次日')
    }
    if (!refs) {
      assert.match(await analyze('生成大纲', 'failed'), /认知/)
      assert.match(await analyze('生成大纲', 'failed'), /认知/)
      assert.match(await analyze('生成大纲', 'failed'), /剧情事实.*误认.*关键物主缺失/)
    }
    const after = (await send(studio + '/chapters/' + id)).understanding
    assert.deepEqual(after.events, facts.events)
    assert.deepEqual(after.outline, generated.outline)
    console.log(valid.summary)
  } finally {
    await cleanup()
  }
}
