const line = '林渡把工程师的眼镜递给阿旧。'
const job = '林渡任甲厂顾问'
const list = '甲厂顾问名录列有林渡'
const rule = '名录仅列在任者'
const cause = '电池过热。\n保护失效。\n这两项共同导致首次停机'
const scene = '老年阿旧白发，戴着墨镜'
const unknown = '他走出车间'
const ending = '设备重启'
const lines = [line, ...[job, list, rule, scene, unknown, cause, ending].map(text => text + '。')]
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
  event(ending),
]
const claim = source => ({ ...quote(line), code: 'owns', source, target: 2, scope: '现实',
  event_links: [{ ...quote(line), action: '递给', source_start: source ? 3 : 0, target_start: 7 }] })
const appointment = { ...quote(job), source: 0, target: 4, code: 'employed', qualifiers: { position: '顾问' }, scope: '开场' }
const relations = [claim(0), appointment, { ...appointment, ...quote(list), joint_sources: [quote(rule)] }]
const findings = [
  { claim: claim(0), kind: '转交', reason: '只证明转交', counter: [] },
  { claim: claim(1), kind: '客观归属', reason: '工程师的眼镜', counter: [], owner_anchor: quote('工程师') },
]
const assessments = [...[job, list, rule].map(text => ({ start: raw.indexOf(text), impact: '次要', reason: '任职范围不影响交接' })),
  { start: raw.indexOf(unknown), impact: '次要', reason: '走出者不影响交接' }]
const outline = { summary: '林渡递交眼镜，设备首次停机后重启。', events: [1, 5, 6], assessments,
  items: [{ kind: '关键行动', text: '林渡把眼镜递给阿旧。', events: [1] },
    { kind: '剧情推进', text: '设备重启。', events: [6] }] }
const update = { summary: '眼镜转递，设备首次停机。', events: [1, 5], assessments,
  items: [{ kind: '剧情推进', text: '首次停机。', events: [5] }] }
export const factEntryEnv = { CHAPTER_IDENTITY_TEST: '1', JELLYFISH_SOURCE_AGENT: '1', CANVAS_TEST_CONTEXT: '1',
    CANVAS_TEST_SOURCE_REVIEW: JSON.stringify({ idea: { candidate } }),
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_MENTIONS: JSON.stringify(mentions), CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations, waits }),
    CANVAS_BROWSER_OUTLINE: JSON.stringify(outline), CANVAS_BROWSER_OUTLINE_UPDATES: JSON.stringify([update, outline, update, outline, update]),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings }) }
export { line, raw, candidate, cause, list, job, rule, ending, outline, update }
