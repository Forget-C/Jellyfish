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
const raw = lines.map(([line]) => line + '。').join('')
const identities = ['林渡', '阿旧', '钥匙'].map((name, i) => ({
  name, unit: 1, excerpt: ['林渡指控', '阿旧指控', '钥匙。未知录音'][i], attributes: { kind: i === 2 ? 'object' : 'person' }, reason: '原文具名',
}))
const events = lines.map(([excerpt, action, channel, speaker, relay, intent]) => {
  const start = raw.indexOf(excerpt)
  const anchor = word => ({ start: start + excerpt.indexOf(word), excerpt: word })
  const participant = (word, role) => ({ ...anchor(word), role, identity_id: identities.findIndex(i => i.name === word) })
  return { start, excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
    participants: [...(speaker ? [participant(speaker, '原说话者')] : []), ...(relay ? [participant(relay, '转述者')] : [])],
    statement: { ...anchor(excerpt.split('：')[1]), scope: '本章', channel, stance: intent === '反问' ? '未定' : '肯定',
      ...(intent ? { intent, intent_basis: anchor(intent) } : {}) } }
})
const references = events.flatMap(({ participants }) => participants.map(({ start, identity_id, excerpt }) => ({
  excerpt, occurrence: raw.slice(0, start).split(excerpt).length, targets: [identity_id],
  evidence: [identities[identity_id].excerpt], role: '行动者', certainty: '已确定', reason: '原文具名',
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
  await button('自动身份 3').waitFor()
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
  assert.deepEqual(first.events.map(e => e.statement.channel), lines.map(row => row[2]))
  assert.deepEqual(first.events.map(e => e.statement.intent), lines.map(row => row[5]))
  await button('剧情事实').click()
  await button('对话 · 肯定 · 本章 · 真实性未定 · 阿旧拿走钥匙').waitFor()
  await button('转述 · 肯定 · 本章 · 真实性未定 · 阿旧拿走钥匙').waitFor()
  await button('话语依据 · 试探').waitFor()
  await button('保存').click()
  await page.getByText('章节已保存').waitFor()
  assert.deepEqual((await send(chapter)).understanding.events, first.events)
} finally {
  await cleanup()
}
