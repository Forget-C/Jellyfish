import assert from 'node:assert/strict'
import { chapterDeliveryRuntime, storyboardRequests } from './browser-runtime.mjs'

const lines = [
  ['林渡指控：阿旧拿走钥匙', '指控', '对话', '林渡'],
  ['阿旧指控：林渡拿走钥匙', '指控', '对话', '阿旧'],
  ['阿旧转述林渡：阿旧拿走钥匙', '转述', '转述', '林渡', '阿旧'],
  ['未知录音：林渡拿走钥匙', '录音', '录音'],
  ['林渡自称：林渡拿走钥匙', '自称', '自称', '林渡'],
  ['匿名消息：钥匙找到了', '消息', '消息'],
  ['广播：钥匙找到了', '广播', '广播'],
  ['不可靠旁白：钥匙找到了', '旁白', '旁白', null, null, '不可靠'],
  ['阿旧心想：林渡拿走钥匙', '心想', '内心独白', '阿旧'],
  ...['反问', '玩笑', '试探', '承诺', '谎言', '误导'].map(intent =>
    ['林渡的' + intent + '：钥匙明天归还', intent, '对话', '林渡', null, intent]),
]
const views = [
  ['早晨阿旧以为林渡拥有眼镜', '阿旧', '以为', '相信'],
  ['暂不揭名，早晨我猜测林渡拥有眼镜', '我', '猜测', '猜测'],
  ['早晨林渡不相信林渡拥有眼镜', '林渡', '不相信', '不相信'],
  ['早晨林渡明确不知道钥匙找到了', '林渡', '明确不知道', '明确不知情'],
  ['早晨阿旧是否得知钥匙找到了未说明', '阿旧', '未说明', '原文留白'],
  ['午后我回忆早晨阿旧误认林渡拥有眼镜', '阿旧', '误认', '误认'],
  ['傍晚阿旧才知道我叫江涛', '阿旧', '才知道', '已知'],
  ['午后我猜想早晨阿旧相信林渡拥有眼镜', '我', '猜想', '猜测'],
  ['傍晚阿旧已知早晨林渡并非眼镜物主', '阿旧', '已知', '已知'],
]
const listening = [
  ['午间阿旧缺席，林渡澄清眼镜属于江涛，仅观众听清，暂不揭露物主', null, '仅观众听清', '观众'],
  ['午后江涛旁听只听见眼镜二字', '江涛', '只听见', '旁听'],
  ['傍晚阿旧回应林渡：眼镜属于江涛？', '阿旧', '回应林渡', '明确回应'],
  ['夜间阿旧听到午间录音说眼镜属于江涛，终于听懂', '阿旧', '听到午间录音', '直接'],
  ['次日阿旧听江涛转述眼镜属于江涛', '阿旧', '听江涛转述', '直接'],
]
const changes = [
  ['夜间', '拒绝相信', '拒信'], ['次日', '仍怀疑', '怀疑'], ['三日后', '改信', '相信'],
  ['月底', '忘记', '遗忘'], ['年末', '重新想起', '恢复记忆'],
]
const raw = [...lines, ...views, ...listening, ...changes.map(([time, action]) => [time + '阿旧' + action + '眼镜属于江涛'])].map(([line]) => line + '。').join('')
const identities = ['林渡', '阿旧', '钥匙'].map((name, i) => ({
  name, unit: 1, excerpt: ['林渡指控', '阿旧指控', '钥匙。未知录音'][i], attributes: { kind: i === 2 ? 'object' : 'person' }, reason: '原文具名',
}))
identities.push({ name: '江涛', unit: 1, excerpt: '我叫江涛', attributes: { kind: 'person' }, reason: '自报姓名' })
const events = lines.map(([excerpt, action, channel, speaker, relay, intent]) => {
  const start = raw.indexOf(excerpt)
  const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
  const participant = (word, role) => ({ ...anchor(word), role, identity_id: identities.findIndex(i => i.name === word) })
  return { start, excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
    participants: [...(speaker ? [participant(speaker, '原说话者')] : []), ...(relay ? [participant(relay, '转述者')] : [])],
    statement: { ...anchor(excerpt.split('：')[1]), scope: '本章', channel, stance: intent === '反问' ? '未定' : '肯定',
      ...(intent ? { intent, intent_basis: anchor(intent) } : {}) } }
})
for (const [excerpt, actor, action, stance] of views) {
  const start = raw.indexOf(excerpt)
  const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
  const person = (name, role) => ({ ...anchor(name), role, identity_id: name === '我' ? 3 : identities.findIndex(i => i.name === name) })
  const content = excerpt.match(/阿旧相信林渡拥有眼镜|林渡拥有眼镜|钥匙找到了|我叫江涛|林渡并非眼镜物主/)[0]
  events.push({ start, excerpt, action, nature: '实际发生', layer: '现实', story_time: excerpt.startsWith('傍晚') ? '傍晚' : action === '猜想' ? '午后' : '早晨',
    audience: '可见', participants: [person(actor, '认知者'), ...(excerpt.includes('我回忆') ? [person('我', '叙述者')] : []),
      ...(action === '猜想' ? [person('阿旧', '仅被谈论')] : [])],
    cognition: { ...anchor(content), scope: content === '我叫江涛' ? '傍晚' : '早晨', stance, basis: anchor(action) } })
}
for (const [excerpt, actor, action, channel] of listening) {
  const start = raw.indexOf(excerpt)
  const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
  const participants = actor
    ? [{ ...anchor(actor), role: '听者', identity_id: actor === '江涛' ? 3 : 1 }]
    : [{ ...anchor('林渡'), role: '原说话者', identity_id: 0 }]
  events.push({ start, excerpt, action, participants, nature: '实际发生', layer: '现实', story_time: excerpt.slice(0, 2),
    audience: actor ? '可见' : '仅观众听清',
    ...(!actor ? { restriction: '暂不揭露物主', statement: { ...anchor('眼镜属于江涛'), scope: '午间', channel: '对话', stance: '肯定' } } : {}),
    reception: { ...anchor(actor === '江涛' ? '眼镜' : '眼镜属于江涛'), channel, basis: anchor(action),
      ...(excerpt.includes('终于听懂') ? { understanding: anchor('终于听懂') } : {}) } })
}
for (const [story_time, action, stance] of changes) {
  const excerpt = story_time + '阿旧' + action + '眼镜属于江涛'
  const start = raw.indexOf(excerpt)
  const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
  events.push({ start, excerpt, action, nature: '实际发生', layer: '现实', story_time, audience: '可见',
    participants: [{ ...anchor('阿旧'), identity_id: 1, role: '认知者' }],
    cognition: { ...anchor('眼镜属于江涛'), scope: '午间', stance, basis: anchor(action) } })
}
const references = events.flatMap(({ participants }) => participants.map(({ start, identity_id, excerpt }) => ({
  excerpt, ...(excerpt === '我' ? { concealed: true } : {}), occurrence: raw.slice(0, start).split(excerpt).length, targets: [identity_id],
  evidence: excerpt === '我' ? [{ excerpt: '我叫江涛', occurrence: 1, condition: '第一人称回忆' }, '暂不揭名'] : [identities[identity_id].excerpt], role: '行动者', certainty: '已确定', reason: '原文具名',
})))
const { api, studio, origin, device, cleanup } = await chapterDeliveryRuntime({
  prefix: 'chapter-statements-', port: 15323, apiPort: 18323,
  env: { JELLYFISH_SOURCE_AGENT: '1', CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: [{ excerpt: raw, category: '剧情正文' }] }),
    CANVAS_BROWSER_REFERENCES: JSON.stringify(references), CANVAS_BROWSER_FACTS: JSON.stringify({ events }),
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
  await page.getByRole('textbox', { name: '章节名称', exact: true }).fill('人物陈述')
  await page.getByRole('textbox', { name: '章节原文', exact: true }).fill(raw)
  const created = page.waitForResponse(r => r.url().endsWith('/chapters') && r.request().method() === 'POST')
  await button('创建并继续').click()
  const chapter = studio + '/chapters/' + (await (await created).json()).data.id
  const open = async () => {
    await page.goto(url)
    await button(/人物陈述 · 编辑章节/).click()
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
  const roster = (await analyze('仅全文身份')).identity_reading.identities
  await button('自动身份 4').waitFor()
  const refs = (await analyze('逐处指代')).references
  assert.equal(refs.length, references.length, JSON.stringify(refs))
  const first = await analyze('分析剧情事实')
  const [a, b, relay, recording] = first.events
  assert.deepEqual([a, b].map(e => [e.participants[0].identity_id, e.statement.excerpt]),
    [[roster[0].id, '阿旧拿走钥匙'], [roster[1].id, '林渡拿走钥匙']])
  assert.deepEqual(relay.participants.map(p => [p.name, p.role]), [['林渡', '原说话者'], ['阿旧', '转述者']])
  assert.equal(relay.statement.excerpt, a.statement.excerpt)
  assert.deepEqual(recording.participants, [])
  assert.deepEqual(first.relations ?? [], [])
  assert.deepEqual(first.events.slice(0, lines.length).map(e => e.statement.channel), lines.map(row => row[2]))
  assert.deepEqual(first.events.slice(0, lines.length).map(e => e.statement.intent), lines.map(row => row[5]))
  const receptions = first.events.slice(lines.length + views.length, -changes.length)
  assert.deepEqual(first.events.slice(-changes.length).map(e => [e.story_time, e.cognition.basis.excerpt, e.cognition.stance]), changes)
  assert.deepEqual(receptions.map(e => [e.story_time, e.reception.channel, e.reception.excerpt]), [
    ['午间', '观众', '眼镜属于江涛'], ['午后', '旁听', '眼镜'], ['傍晚', '明确回应', '眼镜属于江涛'],
    ['夜间', '直接', '眼镜属于江涛'], ['次日', '直接', '眼镜属于江涛'],
  ])
  assert.equal(receptions[0].statement.excerpt, '眼镜属于江涛')
  assert.equal(receptions[3].reception.understanding.excerpt, '终于听懂')
  assert.ok(receptions.every(e => !e.cognition))
  const thoughts = first.events.slice(lines.length, lines.length + views.length)
  assert.deepEqual(thoughts.map(e => e.cognition.stance), views.map(v => v[3]))
  assert.deepEqual(thoughts.map(e => e.cognition.excerpt), [...Array(3).fill('林渡拥有眼镜'), '钥匙找到了', '钥匙找到了', '林渡拥有眼镜',
    '我叫江涛', '阿旧相信林渡拥有眼镜', '林渡并非眼镜物主'])
  assert.deepEqual(thoughts.map(e => e.story_time), [...Array(6).fill('早晨'), '傍晚', '午后', '傍晚'])
  assert.deepEqual(thoughts.map(e => e.cognition.truth ?? null), [null, null, null, null, null, false, null, null, null])
  assert.equal(thoughts[7].participants[0].identity_id, roster[3].id)
  assert.equal(thoughts[7].participants[1].role, '仅被谈论')
  assert.equal(thoughts[8].cognition.scope, '早晨')
  assert.equal(thoughts[1].participants[0].name, '我')
  assert.equal(thoughts[1].participants[0].identity_id, roster[3].id)
  assert.equal(thoughts[5].participants[1].identity_id, roster[3].id)
  await button('剧情事实').click()
  await button('阿旧 · 相信 · 早晨 · 真实性未定 · 林渡拥有眼镜').waitFor()
  await button('阿旧 · 误认 · 早晨 · 判断不成立 · 林渡拥有眼镜').waitFor()
  await button('对话 · 肯定 · 本章 · 真实性未定 · 阿旧拿走钥匙').waitFor()
  await button('转述 · 肯定 · 本章 · 真实性未定 · 阿旧拿走钥匙').waitFor()
  await button('话语依据 · 试探').waitFor()
  await button('阿旧 · 据回应推断听见 · 眼镜属于江涛').waitFor()
  await button('江涛 · 旁听 · 眼镜').waitFor()
  await button('理解依据 · 终于听懂').waitFor()
  await button('观众 · 眼镜属于江涛').waitFor()
  await page.getByText('揭示限制 · 暂不揭露物主', { exact: true }).waitFor()
  for (const stance of ['拒信', '怀疑', '相信', '遗忘', '恢复记忆']) {
    await button('阿旧 · ' + stance + ' · 午间 · 真实性未定 · 眼镜属于江涛').waitFor()
  }
  const pos = lines.length + views.length
  const actor = receptions[3].participants.find(p => p.role === '听者').identity_id
  const knowledge = (event, use = 'saved') => send(chapter + '/fact-use?' + new URLSearchParams({
    purpose: 'knowledge', event, person: actor, use,
  }))
  assert.equal((await knowledge(pos + 3)).status, '无匹配')
  const heard = await knowledge(pos + 3, 'current')
  assert.equal(heard.status, '待核对')
  assert.equal(heard.sources.at(-1).excerpt, '终于听懂')
  assert.equal((await knowledge(pos, 'current')).status, '无匹配')
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
  const audience = button('观众 · 眼镜属于江涛').locator('..')
  for (const [subject, action, reason] of [
    ['处理陈述', '确认当前判断', '只确认说过这句话'],
    ['处理接收', '暂缓', '观众能否听清仍待核对'],
  ]) {
    await audience.getByText(subject, { exact: true }).click()
    await audience.getByLabel('处理方式').selectOption(action)
    await audience.getByLabel('决定理由').fill(reason)
    await audience.getByText('采用本章决定').click()
  }
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  await open()
  await button('剧情事实').click()
  await audience.getByText(/人工决定.*只确认说过这句话/).waitFor()
  await audience.getByText(/人工决定.*观众能否听清/).waitFor()
  const [saved, original] = await send(chapter + '/history')
  assert.deepEqual(original.understanding.events, first.events)
  const latest = await knowledge(pos + 3)
  assert.equal(latest.revision, saved.id)
  assert.deepEqual({ ...latest, revision: null }, heard)
  assert.equal((await knowledge(pos)).status, '无匹配')
  assert.equal((await knowledge(pos + receptions.length)).stance, '拒信')
  assert.deepEqual(saved.understanding.events[pos].judgments, {
    statement: { action: '确认当前判断', reason: '只确认说过这句话', pending_review: false },
    reception: { action: '暂缓', reason: '观众能否听清仍待核对', pending_review: true },
  })
  assert.deepEqual(saved.manual_decisions.slice(-2).map(d => d.evidence), [[receptions[0]], [receptions[0]]])
  await button('待核对').first().click()
  const pending = page.getByRole('region', { name: '当前疑问' })
  await pending.getByText(/处理接收.*观众能否听清/).first().waitFor({ timeout: 2500 })
  assert.doesNotMatch(await pending.innerText(), /只确认说过这句话/)
} finally {
  await cleanup()
}
