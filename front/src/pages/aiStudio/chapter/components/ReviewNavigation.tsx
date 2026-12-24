import { sameSpan } from '../../directing/sourceSelection'
import { causeLabels, evidenceButtonStyle, reviewCause, type FactReceipt } from './ChapterStoryFacts'
import { TextComparison } from '../../../../components/TextComparison'
import { Button, Input, Space } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ReferenceEvidence, SourceClassification, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { uiText, useUiText } from '../../../../uiText'
import { eventSubjects, RelationDecision, type RelationActions } from './RelationDecision'
import { groupEvidence, jointSources, type ChapterRelation } from './ChapterRelations'
import i18n from '../../../../i18n'
import { identityLabel, referenceLabel } from './ReferenceDecision'
import type { AutomaticReading } from './ReferenceReader'

type Citation = ReferenceEvidence & { purpose?: string; condition?: string }
export type Judgment = {
  subject: ReferenceEvidence
  label: string
  reason?: string
  suggestion?: string
  evidence?: Citation[]
  referenceAnchor?: ReferenceEvidence
  factAnchor?: ReferenceEvidence
  identityAnchor?: ReferenceEvidence
  people?: string[]
  notes?: string[]
  relationGroup?: ChapterRelation[]
  decision?: string
  pending?: boolean
  gap?: boolean
  resolved?: boolean
  comparison?: { before: string; after: string }
}

function repeatedEvents(actual: NonNullable<AutomaticReading['events']>, valid: (row: ReferenceEvidence) => boolean) {
  const rows: Judgment[] = []
  // 分批交付时可能没有叙述链接。仅在参与对象和职责均明确且一致时询问次数。
  const groups = new Map<string, typeof actual>()
  for (const event of actual) {
    if (event.participants.length < 2 || event.time_links?.length
      || event.participants.some(p => !p.identity_id || !valid(p) || p.reference_issue)) continue
    const roles = event.participants.map(p => JSON.stringify([p.identity_id, p.role, p.additional_roles])).sort()
    const key = JSON.stringify([event.action, event.story_time, event.restriction, roles])
    const group = groups.get(key) ?? []
    group.push(event)
    groups.set(key, group)
  }
  for (const [subject, ...others] of groups.values()) {
    const evidence = others.filter(other => !sameSpan(subject, other)
      && (!subject.outcome || !other.outcome || subject.outcome.excerpt === other.outcome.excerpt)
      && !subject.accounts?.some(account => valid(account) && sameSpan(account, other))
      && !other.accounts?.some(account => valid(account) && sameSpan(account, subject)))
    if (evidence.length) rows.push({ subject, evidence, pending: true,
      label: uiText('是复述还是另一次行动？'), reason: [subject.action, subject.story_time].join(' · '),
      suggestion: uiText('请核对发生时间与结果，原有行动分别保留。') })
  }
  return rows
}

/** 只索引当前稿可读的判断。人工指向覆盖同位置的自动结果，选段查询仍可查到已确定项。 */
export function reviewIndex(reading: AutomaticReading, identities: SourceIdentity[], classifications: SourceClassification[], explanations: Map<string, string>, raw: string, receipt?: FactReceipt) {
  const roster = reading.identity_reading
  const names = [...identities, ...roster?.identities ?? [],
    ...(reading.mentions ?? []).map(item => ({ ...item, id: item.identity_id }))]
  const rows: Judgment[] = []
  const text = Array.from(raw)
  const valid = (row: ReferenceEvidence) => !row.needs_review && row.start >= 0 && row.start < row.end
    && row.end <= text.length && text.slice(row.start, row.end).join('') === row.excerpt

  for (const subject of [...reading.mentions ?? [], ...classifications]) {
    rows.push({ subject, label: 'category' in subject ? uiText(subject.category) : subject.name,
      reason: subject.question ?? undefined, pending: !!subject.question?.trim() })
  }
  // 同一处叙述又被当作独立事件时，只提示复查，保留各项已采用事实。
  const actual = (reading.events ?? []).filter(event => valid(event) && !event.reference_issue
    && !event.judgments?.event && event.nature === '实际发生' && event.layer === '现实')
  // 一条依据跨越多次同类结果时，列出各次发生供回查，不自行改指。
  for (const subject of actual) {
    for (const link of subject.causes ?? []) {
      if (!valid(link) || !link.sources.every(valid)) continue
      const { others, issue } = reviewCause(subject, link, actual, valid)
      rows.push({ subject, pending: !!issue,
        label: uiText(issue ?? '因果依据'),
        reason: [issue && uiText('原判'), subject.story_time, uiText(causeLabels[link.meaning]), ...link.sources.map(source => source.excerpt)].filter(Boolean).join(' · '),
        evidence: [link, ...link.sources.map(source => ({ ...source, purpose: causeLabels[link.meaning] })), ...others] })
    }
  }
  rows.push(...repeatedEvents(actual, valid))
  for (const subject of [...reading.events ?? [], ...reading.features ?? []]) {
    if ('action' in subject && valid(subject)) {
      const evidence = subject.accounts?.filter(valid).map(account => {
        const uses = classifications.filter(item => valid(item) && item.start <= account.start && item.end >= account.end)
        return { ...account, condition: [...uses.map(item => uiText(item.category)), account.viewpoint,
          uiText('讲述时间'), account.told_at || uiText('待定')].join(' · ') }
      })
      const repeated = actual.includes(subject) && evidence?.some(account =>
        actual.some(other => other !== subject && other.action === subject.action && sameSpan(account, other)))
      rows.push({ subject, label: subject.action, evidence,
        reason: [repeated && uiText('可能重复计算行动'), uiText('发生时间'), subject.story_time, uiText(subject.layer), uiText(subject.nature)].filter(Boolean).join(' · '),
        pending: !!repeated,
        suggestion: repeated ? uiText('可能重复计算行动，请核对叙述处是否另有一次实际发生。')
          : evidence?.length ? uiText('同一事件的多处叙述，不另计发生次数。') : undefined })
    } else rows.push({ subject, label: 'action' in subject ? subject.action : subject.detail })
    if (!('judgments' in subject) || !subject.judgments) continue
    for (const key of Object.keys(eventSubjects) as (keyof typeof eventSubjects)[]) {
      const decision = subject.judgments[key]
      if (!decision) continue
      const basis = key === 'event' || key === 'transfer' ? undefined : subject[key]
      rows.push({ subject, label: [subject.action, uiText(eventSubjects[key]), uiText(decision.action)].join(' · '),
        reason: decision.reason, pending: decision.action === '暂缓',
        decision: [uiText('人工决定'), uiText(decision.action), decision.reason].join(' · '),
        evidence: !basis || subject.needs_review ? [] : [basis, ...('basis' in basis ? [basis.basis] : [])] })
    }
  }
  for (const subject of roster?.questions ?? []) {
    rows.push({ subject, label: uiText('故事身份'), reason: subject.reason, pending: true })
  }
  for (const subject of [...identities, ...roster?.identities ?? []]) {
    rows.push({ subject, label: subject.name, evidence: 'evidence' in subject ? subject.evidence : [] })
    for (const alias of subject.aliases ?? []) rows.push({ subject: alias, label: subject.name })
    if ('unit' in subject) {
      for (const role of subject.roles ?? []) rows.push({ subject: role, label: role.name, reason: role.scope })
      for (const question of subject.role_questions ?? []) {
        rows.push({ subject: question, label: subject.name, reason: question.reason, pending: true })
      }
    }
  }
  for (const subject of reading.source_mentions ?? []) {
    const question = subject.question
    rows.push({ subject, label: uiText(question?.kind ?? subject.kind), reason: question?.impact,
      pending: !!question, suggestion: question?.suggestion,
      evidence: [...subject.candidates.map(c => c.evidence),
        ...(question?.counterevidence ?? []).map(c => ({ ...c, purpose: '反证' }))] })
  }
  const manual = identities.flatMap(identity => (identity.references ?? []).map(reference => ({ identity, reference })))
  const automatic = (reading.references ?? []).filter(item => !manual.some(({ reference }) =>
    item.start === reference.start && item.end === reference.end && item.excerpt === reference.excerpt))
  const references: Judgment[] = []
  const effective = [...manual, ...automatic.map(reference => ({ reference, identity: undefined }))]
  for (const { reference, identity } of effective) {
    const ids = 'explanation_ids' in reference && Array.isArray(reference.explanation_ids) ? reference.explanation_ids : []
    references.push({ subject: reference, resolved: !!identity && (reference.origin ?? '人工决定') === '人工决定',
      notes: ids.map(id => explanations.get(id) || uiText('依据失效')),
      label: referenceLabel({ reference, identity, identities: names }),
      reason: reference.reason, evidence: reference.evidence,
      pending: !!reference.evidence?.some(c => c.needs_review)
        || ['未知', '有倾向', '多候选'].includes(reference.certainty ?? '') })
  }
  const name = (id: string) => {
    const person = names.find(item => item.id === id && !item.needs_review)
    return person ? identityLabel(person, names) : uiText('身份失效')
  }
  rows.push(...references)
  // 特征只引用事件内原词。仅当出处唯一时，才用同处状态核对具体阶段。
  for (const event of actual) {
    // 未分配给参与者的特征仍属于本次事件。重词时只回到事件，不猜具体位置。
    for (const feature of event.features ?? []) {
      const parts = event.excerpt.split(feature.detail)
      const start = event.start + Array.from(parts[0]).length
      const evidence = parts.length === 2 && feature.detail !== event.excerpt
        ? [{ start, end: start + Array.from(feature.detail).length, excerpt: feature.detail }] : []
      rows.push({ subject: event, evidence, pending: true, label: uiText('特征所指未定'),
        reason: [uiText(feature.kind), feature.detail, uiText(feature.duration), event.action].join(' · ') })
    }
    const people = event.participants.flatMap(person => {
      if (!person.identity_id || !valid(person) || person.reference_issue
        || person.start < event.start || person.end > event.end) return []
      const roles = reading.story_roles?.[person.identity_id]?.roles
        ?? roster?.identities.find(item => item.id === person.identity_id)?.roles
      const stage = roles?.find(role => role.id === person.role_id && valid(role))
      const identity = identities.find(item => item.id === person.identity_id)
        ?? roster?.identities.find(item => item.id === person.identity_id)
      const kind = identity && valid(identity) ? identity.attributes?.kind : undefined
      return [{ person, stage, kind, description: [person.name, stage?.name, person.role].filter(Boolean).join(' · ') }]
    })
    for (const owner of people) {
      for (const feature of owner.person.features ?? []) {
        if (!feature.detail || event.excerpt.split(feature.detail).length !== 2) continue
        for (const other of people) {
          const stageMismatch = owner.stage && other.stage && owner.stage.id !== other.stage.id
            && owner.person.identity_id === other.person.identity_id
          const groupMismatch = owner.kind === 'person' && other.kind === 'group'
          const longTerm = owner === other && feature.duration === '长期'
          if (!stageMismatch && !groupMismatch && !longTerm) continue
          for (const state of other.person.states ?? []) {
            if (!valid(state) || state.start < event.start || state.end > event.end
              || !state.excerpt.includes(feature.detail)) continue
            if (longTerm) {
              if (state.change === 'observed' && state.excerpt === feature.detail) {
                rows.push({ subject: event, pending: true, label: uiText('一次观察不能证明长期特征'),
                  people: [owner.person.identity_id], reason: [owner.description, feature.detail].join(' · '),
                  comparison: { before: uiText('长期'), after: uiText('观察') },
                  evidence: [owner.person, state] })
              }
              continue
            }
            rows.push({ subject: event, pending: true,
              label: uiText(groupMismatch ? '群体观察不能证明个人特征' : '特征与状态所属阶段不一致'),
              people: [owner.person.identity_id, other.person.identity_id],
              reason: [owner.description, feature.detail, uiText(feature.duration), other.description].join(' · '),
              comparison: { before: owner.description, after: other.description },
              evidence: [owner.person, other.person, state], identityAnchor: owner.person })
          }
        }
      }
    }
  }
  // 以后文明确指向为线索，回查原文较早的行动。仅提醒缺失的物件联系，不推断陈述为真。
  for (const event of actual) {
    const subject = event.statement
    if (!subject || !valid(subject) || event.judgments?.statement
      || subject.start < event.start || subject.end > event.end) continue
    for (const { reference, identity } of effective) {
      if (reference.start < subject.start || reference.end > subject.end || !valid(reference)
        || reference.concealed || (reference.certainty ?? '已确定') !== '已确定'
        || (reference.scope ?? '成员') !== '成员' || reference.evidence?.some(item => !valid(item))
        || effective.filter(row => sameSpan(row.reference, reference)).length !== 1) continue
      const targets = reference.targets ?? (identity ? [identity.id] : [])
      if (targets.length !== 1) continue
      const [id] = targets
      const object = [...identities, ...roster?.identities ?? []].find(item => item.id === id)
      if (!object || !valid(object) || object.attributes?.kind !== 'object'
        || event.participants.some(person => person.identity_id && valid(person) && (person.identity_id === id || sameSpan(person, reference)))
        || reading.fact_waits?.some(wait => valid(wait) && sameSpan(wait.anchor, reference))) continue
      const evidence = actual.filter(earlier => earlier.end <= event.start && earlier.participants.some(person =>
        person.identity_id === id && !person.reference_issue && valid(person)
        && earlier.start <= person.start && person.end <= earlier.end)).sort((a, b) => a.start - b.start)
      if (evidence.length) rows.push({ subject, evidence: [reference, ...evidence], pending: true,
        label: uiText('陈述缺少前文物件的联系'), reason: [name(id), subject.scope, event.story_time].join(' · '),
        identityAnchor: reference })
    }
  }
  // 有明确位置的姓名只是核对线索，不证明本人在场。已有参与者和专项疑问不重复提示。
  const known = [...new Map([...roster?.identities ?? [], ...identities].map(person => [person.id, person])).values()]
  for (const subject of actual) {
    if (subject.statement || subject.cognition || !subject.participants.length) continue
    for (const person of known) {
      if (!valid(person) || person.attributes?.kind !== 'person' || person.excerpt !== person.name
        || person.start < subject.start || person.end > subject.end
        || subject.participants.some(p => !p.identity_id || p.identity_id === person.id
          || (p.start < person.end && p.end > person.start))
        || effective.some(row => sameSpan(row.reference, person))
        || reading.fact_waits?.some(wait => sameSpan(wait.anchor, person))
        || known.some(other => other !== person && sameSpan(other, person))) continue
      rows.push({ subject, pending: true, label: uiText('行动是否漏列参与者？'),
        reason: [subject.action, name(person.id)].join(' · '), evidence: [person], factAnchor: person })
    }
  }
  // 同一处的确定指向与事件参与者独立保存。只提示差异，不改写事件或重复专项待核对项。
  for (const event of reading.events ?? []) {
    if (!valid(event) || event.reference_issue || event.judgments?.event?.pending_review) continue
    for (const person of event.participants) {
      if (!person.identity_id || person.reference_issue || !valid(person)
        || person.start < event.start || person.end > event.end) continue
      const matches = effective.filter(({ reference }) => sameSpan(reference, person))
      if (matches.length !== 1) continue
      const { reference, identity } = matches[0]
      const targets = reference.targets ?? (identity ? [identity.id] : [])
      if (!valid(reference) || reference.concealed || (reference.certainty ?? '已确定') !== '已确定'
        || (reference.scope ?? '成员') !== '成员' || reference.evidence?.some(item => !valid(item))
        || targets.length !== 1 || targets[0] === person.identity_id
        || !names.some(item => item.id === targets[0] && valid(item))
        || reading.fact_waits?.some(wait => valid(wait) && sameSpan(wait, event) && sameSpan(wait.anchor, person))) continue
      const transfer = event.judgments?.transfer?.pending_review ? undefined : event.transfer
      const impact = transfer && [transfer.item, transfer.ended, transfer.started].includes(person.identity_id)
        && event.outcome && valid(event.outcome)
        ? [uiText('待核对'), name(transfer.item), name(transfer.ended) + uiText('结束持有'),
          name(transfer.started) + uiText('开始持有'), event.outcome.excerpt] : []
      rows.push({ subject: event, label: uiText('指代与行动主体不一致'), pending: true,
        reason: [event.action, person.role, name(person.identity_id), '→', name(targets[0])].join(' · '),
        people: [person.identity_id, targets[0]],
        comparison: { before: name(person.identity_id), after: name(targets[0]) },
        suggestion: [uiText('影响行动归属，请核对该处指代和剧情事实。'), ...impact].join(' · '),
        referenceAnchor: reference, identityAnchor: reference, evidence: [reference, ...reference.evidence ?? []] })
    }
  }
  for (const subject of reading.fact_waits ?? []) {
    const { anchor, clue, status, need } = subject
    const matching = references.filter(row => row.subject.start === anchor.start && row.subject.end === anchor.end
      && row.subject.excerpt === anchor.excerpt && !row.subject.needs_review)
    const reference = matching.length === 1 ? matching[0] : undefined
    const candidates = clue?.candidates.map(id => names.find(row => row.id === id)?.name ?? uiText('身份失效'))
    const evidence: Citation[] = [...reference?.evidence ?? []]
    const retained = (reading.events ?? []).filter(event => valid(event) && !event.reference_issue && !event.judgments?.event?.pending_review && event.start === subject.start
      && event.end === subject.end && event.excerpt === subject.excerpt).map(event => {
      const transfer = event.judgments?.transfer?.pending_review ? undefined : event.transfer
      const holding = transfer && event.outcome && !event.outcome.needs_review
        ? [name(transfer.item), name(transfer.ended) + uiText('结束持有'), name(transfer.started) + uiText('开始持有')] : []
      // 只说明两端的使用限制。不得据参与者推定交接完成或替待辨物件选择身份。
      if (need === '行动' && !event.transfer && event.nature === '实际发生' && event.layer === '现实'
        && event.outcome && valid(event.outcome) && valid(anchor)) {
        const byRole = (role: string) => event.participants.filter(p => p.role === role || p.additional_roles?.includes(role))
        const [giver, otherGiver] = byRole('递交者')
        const [recipient, otherRecipient] = byRole('接收方')
        if (!byRole('被递交物').length && giver && recipient && !otherGiver && !otherRecipient
          && giver.identity_id && recipient.identity_id && valid(giver) && valid(recipient) && !giver.reference_issue && !recipient.reference_issue
          && giver.identity_id !== recipient.identity_id) {
          holding.push(uiText('物件或交接结果未核实，两端共同暂缓'), giver.name + uiText('结束持有'),
            recipient.name + uiText('开始持有'))
          evidence.push(anchor, giver, recipient, event.outcome)
        }
      }
      return [uiText('仍可使用'), event.action, ...holding].join(' · ')
    })
    const action = status === '有意留白' ? '保留留白，无需补猜'
      : status === '未处理' ? '尚未注解，请核对此处指代'
      : status === '反证' || clue?.counter ? '请核对反证与原判'
      : '依据不足，请补充解释或核对所指'
    rows.push({ subject, gap: status === '未处理' || status === '无法判断', pending: true, label: [uiText(need), uiText(status), anchor.excerpt].join(' · '),
      reason: [subject.reason, clue?.impact].filter(Boolean).join(' · '),
      comparison: { before: reference?.label || uiText('未处理'),
        after: [uiText(status), candidates?.length && uiText('候选') + ' · ' + candidates.join('、'),
          clue?.counter && uiText('反证') + ' · ' + clue.counter].filter(Boolean).join(' · ') },
      notes: reference?.notes, suggestion: [uiText(action), ...retained].join(' · '),
      referenceAnchor: reference && valid(anchor) ? anchor : undefined, evidence, identityAnchor: anchor })
  }
  const groupsByRelation = new Map<ChapterRelation, ChapterRelation[]>()
  for (const group of groupEvidence(reading.relations ?? [])) {
    if (group.every(row => valid(row) && jointSources(row).every(valid)
      && [row.source, row.target].every(id => names.some(person => person.id === id && valid(person))))) {
      for (const row of group) groupsByRelation.set(row, group)
    }
  }
  for (const subject of reading.relations ?? []) {
    const views = subject.needs_review ? [] : subject.conflicting_views ?? []
    const label = [name(subject.source), i18n.language.startsWith('en') ? subject.forward_en : subject.forward,
      name(subject.target)].join(' · ')
    const reason = [subject.scope, subject.period?.when, subject.period?.until,
      ...Object.values(subject.qualifiers), subject.restriction].filter(Boolean).join(' · ')
    const issue = views.length ? '与误认冲突' : subject.review_reason === 'exclusive' ? '排他所有权冲突'
      : subject.review_reason === 'direction' ? '关系方向冲突' : '待语义复核'
    const decision = subject.decision
    const closed = decision && ['有意留白', '明确排除', '纠正理解'].includes(decision.action)
    rows.push({ subject, label, reason, relationGroup: groupsByRelation.get(subject), people: [subject.source, subject.target], pending: subject.pending_review && !closed,
      decision: decision && [uiText('人工决定'), uiText(decision.action), decision.reason,
        subject.pending_review && uiText('暂停原判自动使用')].filter(Boolean).join(' · '),
      comparison: subject.pending_review ? {
        before: views.length ? uiText('误认') + ' · ' + views.map(view => view.excerpt).join('、') : uiText('尚未证实'),
        after: label + ' · ' + uiText(issue),
      } : undefined,
      suggestion: views.length ? uiText('仍可使用误认事件。仅凭误认，物主仍未证实。请回到剧情事实核对同一时期拥有关系的正向依据。')
        : subject.code === 'owns' && subject.pending_review
          ? uiText('这项判断不能证明拥有。请回到剧情事实核对物主的正向依据，已核实的交接仍可使用。') : undefined,
      evidence: subject.needs_review ? [] : [...jointSources(subject).map(item => ({ ...item, purpose: '需合读' })),
        ...views.map(view => ({ ...view, purpose: '反证' }))] })
  }
  // 沿用本次专项查漏的位置，不把名词修饰语或已确认的身份当成归属依据。
  for (const stage of receipt?.stages ?? []) {
    for (const { start, excerpt, need } of stage.questions ?? []) {
      if (need !== '归属限定') continue
      const subject = { start, excerpt, end: start + Array.from(excerpt).length }
      if (valid(subject) && !rows.some(row => row.label === uiText(need) && sameSpan(row.subject, subject))) {
        rows.push({ subject, gap: true, label: uiText(need), reason: uiText('剧情事实'), pending: true,
          suggestion: uiText('这项判断不能证明拥有。请回到剧情事实核对物主的正向依据，已核实的交接仍可使用。') })
      }
    }
  }
  return rows
}

export function touchesSelection(row: Judgment, span?: SourceSpan) {
  return !!span && [row.subject, ...row.evidence ?? []].some(c =>
    !c.needs_review && c.start < span.end && c.end > span.start)
}

export function ReviewNavigation({ editSource, actions, target, clearTarget, rows, span, locate, visible, reviewSource }: {
  editSource: (issue: Judgment, explain: boolean) => void
  actions?: RelationActions
  target?: Judgment
  clearTarget: () => void
  reviewSource: (anchor: SourceSpan, issue: Judgment, tab: string) => void
  visible: boolean; rows: Judgment[]; span?: SourceSpan; locate: (span: SourceSpan) => void
}) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('全部疑问')
  const [later, setLater] = useState<string[]>([])
  const focus = useRef<HTMLElement>(null)
  const unavailable = !!target && !rows.includes(target)
  useLayoutEffect(() => {
    if (visible && target && (!unavailable || document.activeElement === document.body)) {
      focus.current?.focus()
      focus.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [target, visible, unavailable])
  if (!visible) return null
  const active = (row: Judgment) => touchesSelection(row, span)
  const pending = (row: Judgment) => row.pending || row.subject.needs_review
  const needle = query.trim().toLocaleLowerCase()
  const states = ['全部疑问', '等待人工决定', '可继续补查', '暂缓', '已解决', '不再适用']
  const entries = rows.flatMap(row => {
    const resolved = !pending(row) && (row.resolved || row.decision)
    if (!pending(row) && !active(row) && row !== target && !(filter === '已解决' && resolved)) return []
    const key = JSON.stringify(row)
    const state = row.subject.needs_review || row.evidence?.some(item => item.needs_review) ? '不再适用'
      : !pending(row) ? resolved ? '已解决' : '已确定' : later.includes(key) ? '暂缓' : row.gap ? '可继续补查' : '等待人工决定'
    // 明确指定的判断优先于上次筛选，用户再次筛选时取消指定。
    if (row !== target && filter !== '全部疑问' && state !== filter) return []
    if (row !== target && needle && ![row.label, row.subject.excerpt, row.reason, row.suggestion, row.decision,
      ...row.notes ?? [], ...row.evidence?.flatMap(item => [item.excerpt, item.condition, item.purpose]) ?? []]
      .some(value => value?.toLocaleLowerCase().includes(needle))) return []
    const impact = Number(!!row.identityAnchor) + (row.people?.length ?? 0) + Number(!!row.comparison)
    return [{ row, key, state, impact }]
  }).sort((a, b) => Number(b.row === target) - Number(a.row === target)
    || Number(active(b.row)) - Number(active(a.row))
    || states.indexOf(a.state) - states.indexOf(b.state)
    || b.impact - a.impact || a.row.subject.start - b.row.subject.start)
  const link = (quote: Citation) => quote.needs_review ? <span>{t('依据失效')}</span>
    : <Button style={evidenceButtonStyle} type="link" onClick={() => locate(quote)}>
      {quote.purpose && t(quote.purpose) + ' · '}{quote.excerpt}{quote.condition && ' · ' + quote.condition}
    </Button>
  return <>
    {!!rows.length && <Space wrap>
      <Input type="search" aria-label={t('筛选疑问')} placeholder={t('对象、原文或影响')}
        value={query} onChange={event => { clearTarget(); setQuery(event.target.value) }} />
      <select aria-label={t('核对状态')} value={filter} onChange={event => { clearTarget(); setFilter(event.target.value) }}>
        {states.map(state => <option key={state} value={state}>{t(state)}</option>)}
      </select>
    </Space>}
    {!entries.length && (needle || filter !== '全部疑问') && <p role="status">{t('无匹配结果')}</p>}
    {unavailable && <section role="status" tabIndex={-1} ref={focus}>
      {t('依据失效')} · {target.label} · {t('请重新选择疑问')}
    </section>}
    {[true, false].map(queue => {
      const group = entries.filter(({ row }) => !!pending(row) === queue)
      if (!group.length) return null
      const title = t(queue ? '当前疑问' : filter === '已解决' ? '已解决' : '选段相关判断')
      return <section key={title} aria-label={title}>
        <strong>{title} · {group.length}</strong>
        {group.map(({ row, key, state }) => <details key={key} open={row === target || undefined}>
          <summary ref={row === target ? focus : undefined}>{state === '暂缓' ? t('暂缓') + ' · ' : active(row) && t('影响当前选段') + ' · '}
            {row.subject.start + 1} · {row.subject.needs_review ? t('依据失效') : row.subject.excerpt} · {row.label}
            {row.reason && ' · ' + row.reason.slice(0, 48)}</summary>
          {pending(row) && <p>{t(state)}</p>}
          {row.reason && row.reason.length > 48 && <p>{row.reason}</p>}
          {row.comparison && <TextComparison compact title={row.label} beforeLabel={t('原判')}
            afterLabel={t('本次待核对')} state={row.comparison} />}
          {row.decision && <p>{row.decision}</p>}
          {row.notes?.map((note, i) => <p key={i}>{t('补充解释')} · {note}</p>)}
          {row.suggestion && <p>{row.suggestion}</p>}
          {link(row.subject)}
          {row.referenceAnchor && state !== '不再适用' &&
            <Button type="link" onClick={() => row.referenceAnchor && reviewSource(row.referenceAnchor, row, '逐处指代')}>
              {t('核对此处指代')}</Button>}
          {row.factAnchor && <Button type="link" onClick={() => row.factAnchor && reviewSource(row.factAnchor, row, '剧情事实')}>
            {t('核对剧情事实')}</Button>}
          {row.identityAnchor && !row.subject.needs_review &&
            <Button type="link" onClick={() => row.identityAnchor && reviewSource(row.identityAnchor, row, '故事身份')}>
              {t('返回故事身份')}</Button>}
          {row.evidence?.map((quote, i) => <span key={i}>{link(quote)}</span>)}
          {actions && state !== '不再适用' && <Space wrap>
            <Button size="small" disabled={actions.disabled} onClick={() => editSource(row, true)}>{t('补充原意解释')}</Button>
            <Button size="small" disabled={actions.disabled} onClick={() => editSource(row, false)}>{t('修改正文')}</Button>
          </Space>}
          {actions && row.relationGroup && !row.decision && <>
            {row.relationGroup.filter(item => item !== row.subject).map((item, i) => <span key={i}>{link(item)}</span>)}
            <RelationDecision hideExplanation actions={actions} label={row.label} evidence={row.relationGroup} />
          </>}
          {queue && <Button type="link" aria-label={t(state === '暂缓' ? "继续核对" : "暂缓")} onClick={() => setLater(state === '暂缓' ? later.filter(id => id !== key) : [...later, key])}>
            {t(state === '暂缓' ? '继续核对' : '暂缓')}</Button>}
        </details>)}
      </section>
    })}
  </>
}
