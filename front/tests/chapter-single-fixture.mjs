const lines = ['工程师一直站在车间外。', '车间里，林渡把工程师的眼镜递给阿旧，阿旧接住了。',
  '阿旧误以为这副眼镜属于林渡，随即离开。', '林渡在车间里澄清，眼镜属于工程师。', '阿旧没有听见。']
const raw = lines.join('')
const identities = ['林渡', '工程师', '眼镜', '阿旧'].map((name, i) => ({
  unit: 1, name, excerpt: ['林渡把', '工程师一直', '的眼镜', '给阿旧'][i],
  reason: '原文具名', attributes: { kind: i === 2 ? 'object' : 'person' },
}))
const references = identities.flatMap(({ name, excerpt }, i) =>
  Array.from(raw.matchAll(new RegExp(name, 'g')), (_, n) => ({
    excerpt: name, occurrence: n + 1, targets: [i], certainty: '已确定', role: '提及', reason: '原名', evidence: [excerpt],
  })))
const quote = (i, excerpt = lines[i]) => ({ start: raw.indexOf(excerpt, raw.indexOf(lines[i])), excerpt })
const event = (i, action, roles, excerpt) => ({
  ...quote(i, excerpt), action, nature: '实际发生', layer: '现实', story_time: '待定', audience: '可见',
  participants: roles.map(([identity_id, role]) => ({ identity_id, role, ...quote(i, identities[identity_id].name) })),
})
const events = [
  event(0, '站在车间外', [[1, '主体']]),
  { ...event(1, '递给', [[0, '递交者'], [2, '被递交物'], [3, '接收方'], [1, '仅关联']]),
    transfer: { giver: quote(1, '林渡').start, item: quote(1, '眼镜').start, recipient: quote(1, '阿旧').start },
    outcome: quote(1, '阿旧接住了') },
  { ...event(2, '误以为', [[3, '认知者'], [2, '认知中的物件'], [0, '认知中的物主']], '阿旧误以为这副眼镜属于林渡'),
    cognition: { ...quote(2, '这副眼镜属于林渡'), scope: '现实', stance: '误认', basis: quote(2, '误以为') } },
  event(2, '离开', [[3, '主体']]),
  { ...event(3, '澄清', [[0, '原说话者'], [2, '仅被谈论'], [1, '仅被谈论']]),
    statement: { ...quote(3, '眼镜属于工程师'), scope: '现实', channel: '对话', stance: '肯定' } },
  event(4, '没有听见', [[3, '主体']]),
]
const claim = { ...quote(1), source: 1, target: 2, code: 'owns', scope: '现实',
  event_links: [{ ...quote(1), action: '递给', source_start: quote(1, '工程师').start, target_start: quote(1, '眼镜').start }] }
const outline = { summary: '工程师在车间外，林渡把工程师的眼镜交给阿旧，阿旧接住了。阿旧误以为眼镜属于林渡，随即离开。林渡澄清眼镜属于工程师，阿旧没有听见。',
  events: [1, 2, 3, 4, 5, 6], relations: [1],
  support: [{ field: 'events', index: 2, wording: '阿旧接住了' }],
  views: [{ event: 3, field: 'cognition', value: '误认', when: '待定', wording: '阿旧误以为' },
    { event: 5, field: 'statement', value: '对话', when: '待定', wording: '林渡澄清' }],
  items: [{ kind: '关键行动', text: '林渡把工程师的眼镜交给阿旧，阿旧接住了。', events: [2] }] }

export const singleEnv = { CHAPTER_IDENTITY_TEST: '1', CANVAS_TEST_EMPTY_PROJECT: '1', JELLYFISH_SOURCE_AGENT: '1',
    CANVAS_BROWSER_EXPECT_SOURCE: raw,
    CANVAS_BROWSER_CLASSIFICATIONS: JSON.stringify({ classifications: lines.map(excerpt => ({ excerpt, category: '剧情正文' })) }),
    CANVAS_BROWSER_ANALYSIS: JSON.stringify({ identities }), CANVAS_BROWSER_REFERENCES: JSON.stringify(references),
    CANVAS_BROWSER_FACTS: JSON.stringify({ events, relations: [claim] }),
    CANVAS_BROWSER_OWNER_REVIEW: JSON.stringify({ findings: [
      { claim: { ...quote(2, '阿旧误以为这副眼镜属于林渡'), source: 0, target: 2, code: 'owns', scope: '现实' },
        kind: '误认', reason: '原文明示误认', counter: [quote(1)] },
      { claim, kind: '客观归属', reason: '工程师的眼镜', counter: [], owner_anchor: quote(1, '工程师') },
    ] }), CANVAS_BROWSER_OUTLINE: JSON.stringify(outline) }
export { lines, raw, events, outline, identities, claim, quote }
