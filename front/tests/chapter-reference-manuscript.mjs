// Extend the mixed manuscript with T07/T25. The west-side cue can be removed independently.
export const raw = `镜01
黑衣人：“在吗？”
他敲门。

镜07
背景：旧屋临江。
拍摄：黑衣人就是林渡，禁止露脸。
场记：首镜他敲门。
镜01
黑衣人：“在吗？”
下集才开门。
片尾时长待定。
青年林渡与未来的自己老年林渡同处一室，青年林渡扶住老年林渡。
房内摆着木桌。东侧黑衣林渡和西侧白衣林舟都在场，东侧的林先生和西侧的林先生各有一部手机。
东侧的他挥手，西侧的他拿走了自己的手机。
未具名的门卫点头。
远处又有第三位林先生。第三人与屋内二人不同。`
export const lines = raw.split('\n').filter(Boolean)
export const classifications = lines.map((excerpt, i) => ({
  excerpt, category: '剧情正文', ...({
    0: { category: '剧本结构', marker: '镜号' }, 3: { category: '剧本结构', marker: '镜号' },
    4: { category: '背景设定' },
    5: { category: '拍摄要求', marker: '拍摄约束', keep: ['分镜设计', '故事身份'] },
    6: { category: '连续性说明', scope: '首镜敲门' },
    7: { category: '剧本结构', marker: '镜号' },
    9: { category: '跨集说明', scope: '下集' },
    10: { category: '待定事项', scope: '片尾', question: '片尾多长？' },
  }[i]),
}))
const alias = occurrence => [{ unit: 13, excerpt: '林先生', occurrence }]
export const identities = [
  { unit: 6, name: '林渡', excerpt: '黑衣人就是林渡', aliases: alias(1),
    roles: ['青年', '老年'].map(name => ({ unit: 12, name, scope: name, excerpt: name === '青年' ? '青年林渡与' : '老年林渡同处', reason: '未来的自己' })) },
  { unit: 13, name: '林舟', excerpt: '西侧白衣林舟', aliases: alias(2) },
  { unit: 15, name: '门卫', excerpt: '未具名的门卫' },
  { unit: 14, name: '手机', excerpt: '自己的手机' },
  { unit: 13, name: '木桌', excerpt: '木桌' },
].map((item, index) => ({ ...item, reason: item.excerpt, attributes: { kind: index < 3 ? 'person' : 'object' } }))
export const references = [
  ['他', 1, 0, lines[5]], ['他', 2, 0, lines[5]],
  ['林渡', 4, 0, '青年林渡与', 0], ['林渡', 5, 0, '老年林渡同处', 1],
  ['林先生', 1, 0, '东侧黑衣林渡'], ['林先生', 2, 1, '西侧白衣林舟'],
  ['他', 3, 0, '东侧黑衣林渡'], ['他', 4, 1, '西侧白衣林舟'],
].map(([excerpt, occurrence, target, reason, role_index]) => ({
  excerpt, occurrence, targets: [target], role_index, role: '主体', certainty: '已确定', reason, evidence: [reason],
}))
export const mentions = [{ unit: 16, excerpt: '第三位林先生', kind: '称谓',
  candidates: [0, 1].map(target => ({ target, evidence: { unit: 13, excerpt: lines[12] },
    reason: '同称谓', uncertainty: '第三人另有所指' })),
  question: { kind: '漏人', counterevidence: [{ unit: 16, excerpt: '第三人与屋内二人不同' }],
    impact: '第三人身份未定', suggestion: '核对第三人' } }]
const event = (excerpt, action, ...participants) => ({
  start: raw.indexOf(excerpt), excerpt, action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: participants.map(([identity_id, role, word, offset = excerpt.indexOf(word)]) => ({
    identity_id, role, excerpt: word, start: raw.indexOf(excerpt) + offset,
  })),
})
export const events = [
  event('他敲门。', '敲门', [0, '敲门者', '他']),
  event('青年林渡扶住老年林渡', '扶住', [0, '扶人者', '林渡'], [0, '被扶者', '林渡', 8]),
  event('房内摆着木桌', '摆着', [4, '陈设物', '木桌']),
  event('东侧的他挥手', '挥手', [0, '挥手者', '他']),
  event('西侧的他拿走了自己的手机', '拿走', [1, '拿取者', '他'], [3, '被拿物', '自己的手机']),
  event('未具名的门卫点头', '点头', [2, '点头者', '未具名的门卫']),
]
events[0].accounts = [{ start: raw.indexOf('场记'), excerpt: lines[6], viewpoint: '场记' }]
