import { ListComparison } from '../../../../components/ListComparison'
import { eventSubjects, RelationDecision, type RelationActions } from './RelationDecision'
import { useTranslation } from 'react-i18next'
import { Button, Select } from 'antd'
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react'
import type { ReferenceEvidence, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sameSpan } from '../../directing/sourceSelection'
import type { Feature } from './IdentityEvidence'
import type { AutomaticReading } from './ReferenceReader'

const progressLabels: Record<string, string> = {
  checked: '已核对原句', reused: '已复用原句', review: '原句待查', failed: '失败',
  truncated: '阅读截断', unprocessed: '未处理', no_additions: '核实为空',
}
type Question = { start: number; excerpt: string; need: string }

export type FactReceipt = {
  coverage?: { questions: Question[]; body: { outcomes: Record<string, [number, number][]> } }
  budget?: { search_results?: string[] }
  unchanged?: boolean
  goal?: { complete: boolean; protected_relations?: number[]; unchanged_relations?: number[] }
  relations?: AutomaticReading['relations']
  draft_id?: string
  fact_target?: { span?: SourceSpan }
  stages?: {
    questions?: Question[]
    no_additions?: { start: number; excerpt: string; reason: string }[]
    ownership_reviews?: {
      index: number; kind: string; reason: string; counter?: ReferenceEvidence[]; adopted: boolean
    }[]
  }[]
}

export const evidenceButtonStyle = { whiteSpace: 'normal', height: 'auto', maxWidth: '100%' } as const

export const changes: Record<string, string> = {
  observed: '观察', started: '开始', continued: '持续', changed: '变化', ended: '结束', denied: '否定',
}

export const causeLabels: Record<string, string> = {
  cause: '明示原因', joint: '共同必要条件', inferred: '推断原因', motive: '动机',
  purpose: '目的', necessary: '必要条件', possible: '可能原因',
}

type Event = NonNullable<AutomaticReading['events']>[number]

/** 只提出待核对问题。未列入原因的独立事件也可能是背景，不能自动补为共同条件。 */
export function reviewCause(subject: Event, link: NonNullable<Event['causes']>[number],
  events: Event[], valid: (item: ReferenceEvidence) => boolean) {
  const others = events.filter(event => event !== subject && event.start >= link.start && event.end <= link.end
    && event.layer === subject.layer && event.nature === '实际发生' && valid(event)
    && !event.reference_issue && !event.judgments?.event && !sameSpan(subject, event)
    && !link.sources.some(source => source.action === event.action && sameSpan(event, source)))
  const issue = others.some(event => event.action === subject.action) ? '因果依据涉及多次同类事件'
    : others.length && ['cause', 'joint'].includes(link.meaning) ? '请核对是否遗漏共同条件' : undefined
  return { others, issue }
}

type Participant = NonNullable<AutomaticReading['events']>[number]['participants'][number]

/** 只沿用此处实际指向该身份的决定，不能按姓名或相同文句查找替身。 */
function citation(person: Participant, identities: SourceIdentity[], reading?: AutomaticReading | null) {
  if (!person.identity_id) return undefined
  const matches = (item: ReferenceEvidence) => sameSpan(item, person) && item.excerpt === person.excerpt
  const manual = identities.flatMap(owner => (owner.references ?? [])
    .filter(item => matches(item) && (!item.origin || item.origin === '人工决定'))
    .map(item => ({ ...item, targets: item.targets ?? [owner.id] })))
  const rows = manual.length ? manual : reading?.references?.filter(matches)
  if (rows?.length !== 1) return undefined
  const [row] = rows
  if (row.needs_review || (row.certainty && row.certainty !== '已确定')
    || row.targets?.length !== 1 || row.targets[0] !== person.identity_id) return undefined
  return { row, ...row, origin: row.origin ?? (manual.length ? '人工决定' : '模型推断') }
}

/** 原文选区只过滤当前视图，不在正文中插入注解。 */
export function ChapterStoryFacts({ participants: conflicts, notes, factActions, receipt, review, identities, reading, raw, span, locate }: {
  notes: Map<ReferenceEvidence, string[]>
  factActions: RelationActions
  receipt?: FactReceipt
  participants: { subject: ReferenceEvidence; identityAnchor?: ReferenceEvidence }[]
  review: (row: ReferenceEvidence, anchor?: ReferenceEvidence) => void
  identities: SourceIdentity[]
  reading?: AutomaticReading | null; raw: string; span?: SourceSpan; locate: (source: SourceSpan) => void
}) {
  const uiText = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const [selected, select] = useState<string>()
  const [step, setStep] = useState<number>()
  const [preview, setPreview] = useState(false)
  const text = Array.from(raw)
  const valid = (item: ReferenceEvidence) => !item.needs_review && item.start >= 0
    && item.start < item.end && item.end <= text.length && text.slice(item.start, item.end).join('') === item.excerpt
  const feature = (item: Feature, row: ReferenceEvidence, index: number, subject: string) =>
    <div key={index}><Button type="link" disabled={!valid(row)} onClick={() => locate(row)}
      style={evidenceButtonStyle}>
      {[subject, item.kind, item.detail, uiText(item.duration), item.change && uiText(item.change), item.condition,
        item.exception && uiText('例外') + ' · ' + item.exception, uiText(item.purpose)].filter(Boolean).join(' · ')}
    </Button></div>
  const overlaps = (item: SourceSpan) => !span || item.start < span.end && span.start < item.end
  // 各引用分别命中，不能把最早与最晚引用之间的间隔算作依据。
  const events = (reading?.events ?? []).map(row => {
    const current = valid(row)
    const participants = row.participants.map(person => {
      const active = !!person.identity_id && current && valid(person) && row.start <= person.start && person.end <= row.end
      const owner = person.identity_id
      const roles = owner && (reading?.story_roles?.[owner]?.roles
        ?? reading?.identity_reading?.identities.find(item => item.id === owner)?.roles)
      const stage = owner && person.role_id && roles
        ? roles.find(role => role.id === person.role_id && !role.needs_review)?.name : undefined
      const reference = active ? citation(person, identities, reading) : undefined
      const sources: (ReferenceEvidence & { purpose?: string; group?: number })[] = reference?.evidence ?? []
      return { person, active, stage, reference, sources }
    })
    const name = (id: string) => participants.find(({ person, active }) => active && person.identity_id === id)?.person.name
    const transfer = row.transfer
    const oldHolder = transfer && name(transfer.ended)
    const newHolder = transfer && name(transfer.started)
    const item = transfer && name(transfer.item)
    const holding = oldHolder && newHolder && item && row.outcome && valid(row.outcome)
      ? [item, oldHolder + uiText('结束持有'), newHolder + uiText('开始持有')].join(' · ') : undefined
    const words = row.statement
    const heard = row.reception
    const listener = participants.find(({ person }) => person.role === '听者' || person.additional_roles?.includes('听者'))
    const thought = row.cognition
    const thinker = participants.find(({ person }) => person.role === '认知者' || person.additional_roles?.includes('认知者'))
    const details = [
      ...(heard && (heard.channel === '观众' || listener?.active) ? [
        { ...heard, label: [listener?.person.name, uiText(heard.channel === '明确回应' ? '据回应推断听见' : heard.channel)]
          .filter(Boolean).join(' · ') },
        { ...heard.basis, label: uiText('接收依据') },
        ...(heard.understanding ? [{ ...heard.understanding, label: uiText('理解依据') }] : []),
      ] : []),
      ...(thought && thinker?.active ? [
        { ...thought, label: [thinker.person.name, uiText(thought.stance), thought.scope,
          uiText(thought.truth === false ? '判断不成立' : '真实性未定')].join(' · ') },
        { ...thought.basis, label: uiText('认知依据') },
      ] : []),
      ...(words ? [{ ...words, label: [uiText(words.channel), uiText(words.stance), words.scope,
        words.intent && uiText(words.intent), uiText('真实性未定')].filter(Boolean).join(' · ') }] : []),
      ...(words?.intent_basis ? [{ ...words.intent_basis, label: uiText('话语依据') }] : []),
      ...(row.steps ?? []).map(q => ({ ...q, label: uiText('动作') })),
      ...(row.outcome ? [{ ...row.outcome, label: uiText('结果') }] : []),
      ...(row.causes ?? []).flatMap(link => {
        if (!valid(link) || !link.sources.every(valid)) return [{ ...link, label: uiText('待核对') }]
        const { issue } = reviewCause(row, link, reading?.events ?? [], valid)
        return [{ ...link, label: uiText(issue ?? '因果依据') },
          ...link.sources.map(q => ({ ...q, label: uiText(issue ? '待核对' : causeLabels[link.meaning]) }))]
      }),
      ...(row.time_links ?? []).map(q => ({ ...q, label: uiText(q.relation) })),
      ...(row.accounts ?? []).map(q => ({ ...q, label: [q.viewpoint, q.told_at].filter(Boolean).join(' · ') })),
    ]
    return { row, current, participants, details, holding }
  })
  const actions = events.filter(({ row, participants }) => overlaps(row)
    || row.causes?.some(link => valid(link) && link.sources.every(valid) && overlaps(link))
    || row.time_links?.some(item => valid(item) && overlaps(item))
    || row.accounts?.some(item => valid(item) && overlaps(item))
    || participants.some(({ sources }) => sources.some(item => valid(item) && overlaps(item))))
  // 以章内身份聚合，同名对象仍能凭各自的提及位置区分。
  const options = new Map<string, { label: string; owner: string; role?: string }>()
  for (const { participants } of actions) {
    for (const { person, active, stage } of participants) {
      const owner = person.identity_id
      if (!active || !owner) continue
      const position = ' · ' + (person.start + 1) + '–' + person.end
      if (!options.has(owner)) options.set(owner, { owner, label: person.name + position })
      if (stage && person.role_id) {
        const key = JSON.stringify([owner, person.role_id])
        if (!options.has(key)) options.set(key, { owner, role: person.role_id, label: person.name + ' · ' + stage + position })
      }
    }
  }
  const choice = selected ? options.get(selected) : undefined
  const matches = (owner?: string, role?: string) =>
    !choice || (owner === choice.owner && (!choice.role || choice.role === role))
  const rows = choice ? actions.filter(({ participants }) =>
    participants.some(({ person, active }) => active && person.identity_id && matches(person.identity_id, person.role_id))) : actions
  const visible = new Set(rows.map(({ row }) => row))
  // 与单项表单共用完整事件依据。筛选只改变标记，交接两端始终作为一个决定提交。
  const subjects = ['event', 'cognition', 'statement', 'reception', 'transfer'] as const
  const scope = preview ? events.flatMap(({ row, current, holding }) => subjects.flatMap(subject => {
    if (subject !== 'event' && !row[subject]) return []
    const id = JSON.stringify([subject, [row]])
    const note = factActions.unsubmitted.get(id)
    const draft = factActions.drafts.find(item => JSON.stringify([item.subject, item.evidence]) === id)
    const saved = row.judgments?.[subject]
    const locked = factActions.disabled || !current || row.participants.some(person => 'needs_review' in person && person.needs_review)
      || (subject === 'transfer' && !holding)
    const status = draft ? '待保存' : saved || locked ? '只读'
      : note && !note.reason.trim() ? '请填写决定理由' : !note ? '未选择' : undefined
    const change = !status && note?.included ? { subject, evidence: [row], action: note.action, reason: note.reason.trim() } : undefined
    const value = saved ?? draft ?? note
    const label = [!visible.has(row) && uiText('筛选隐藏'), uiText(eventSubjects[subject]), row.start + 1,
      row.excerpt, subject === 'transfer' && holding, value && uiText(value.action), value?.reason,
      status && uiText(status)].filter(Boolean).join(' · ')
    const comparison = change && {
      id, subject: uiText(eventSubjects[subject]), change: uiText(change.action),
      before: [{ location: row.excerpt, content: subject === 'transfer' ? holding! : row.action }],
      after: [{ location: uiText(change.action === '确认当前判断' ? '沿用原有依据与范围' : '暂停原判自动使用'), content: change.reason }],
    }
    return [{ id, note, change, label, status, comparison }]
  })) : []
  const comparisons = scope.flatMap(item => item.comparison ? [item.comparison] : [])
  const active = step === undefined ? undefined : comparisons[step]
  const toggle = useRef<ComponentRef<typeof Button>>(null)
  const heading = useRef<HTMLElement>(null)
  const wasReviewing = useRef(false)
  useLayoutEffect(() => {
    if (step !== undefined) heading.current?.focus()
    else if (wasReviewing.current && preview) toggle.current?.focus()
    wasReviewing.current = step !== undefined
  }, [step, preview])
  const chosen = scope.flatMap(item => item.change ? [item.change] : [])
  // 只展示同一对象、同一角色在正文中的观察间隔。叙述顺序不保证剧情先后。
  const states = choice ? rows.flatMap(({ row, participants }) =>
    participants.flatMap(({ person, active, stage }) =>
      active && person.identity_id && (!person.role_id || stage) && matches(person.identity_id, person.role_id)
        ? (person.states ?? []).filter(valid).map(state => ({ row, state, role: person.role_id }))
        : [])).sort((a, b) => a.state.start - b.state.start) : []
  const target = receipt?.fact_target?.span
  // 只展示任务回执中定位仍有效的逐句核对结果。选段之外不推断已读或未读。
  const questions = receipt?.coverage?.questions ?? receipt?.stages?.flatMap(stage => stage.questions ?? []) ?? []
  const coverage = [
    ...questions.map(row => ({ ...row, label: uiText('待核实的事实'), detail: row.need })),
    ...receipt?.stages?.flatMap(stage => stage.no_additions?.map(row =>
      ({ ...row, label: uiText('核实为空'), detail: row.reason })) ?? []) ?? [],
  ].sort((a, b) => a.start - b.start)
  return <>
    {target && (target.start > 0 || target.end < text.length) && <div>
      <p>{uiText('仅核对所选正文，其他范围未进入本次查漏')}</p>
      <Button type="link" onClick={() => locate(target)}>{target.start + 1}–{target.end}</Button>
    </div>}
    {receipt?.coverage && <details>
      <summary>{uiText('正文核对进度')}</summary>
      {Object.entries(receipt.coverage.body.outcomes).map(([state, spans]) => <div key={state}>
        {uiText(progressLabels[state])} · {spans.length}
        {spans.map(([start, end]) => <Button type="link" key={start} onClick={() => locate({ start, end })}>
          {start + 1}–{end}
        </Button>)}
      </div>)}
    </details>}
    {coverage.map((row, i) => {
      const anchor = { ...row, end: row.start + Array.from(row.excerpt).length }
      return valid(anchor) && <div key={i}>
        <Button type="link" style={evidenceButtonStyle} onClick={() => locate(anchor)}>
          {row.label} · {uiText(row.detail)} · {row.excerpt}
        </Button>
      </div>
    })}
    {receipt?.budget?.search_results?.includes('查询失败') && <p>{uiText('查询失败，请重新查阅')}</p>}
    {receipt?.budget?.search_results?.includes('无权访问') && <p>{uiText('无权查证，出处状态未变')}</p>}
    {receipt?.unchanged && <p>{uiText('本次未改变剧情事实')}</p>}
    {receipt?.goal?.complete === false && <p>{uiText('本次目标未完成，可补查缺口')}</p>}
    {/* 草稿回执的关系已并入历史，不能用本批索引去猜对应的旧判断。 */}
    {!receipt?.draft_id && receipt?.stages?.length === 1 && receipt.stages[0].ownership_reviews?.map(result => {
      const claim = receipt.relations?.[result.index]
      if (!claim || !valid(claim)) return null
      return <div key={result.index}>
        <Button type="link" onClick={() => locate(claim)}>
          {uiText('本次归属复核')} · {claim.start + 1}–{claim.end}
        </Button>
        <p>{uiText(result.kind)} · {result.reason} · {uiText(receipt.goal?.protected_relations?.includes(result.index) ? '保留人工决定'
          : receipt.goal?.unchanged_relations?.includes(result.index) ? '本次未改变剧情事实'
          : result.adopted ? '已采用' : '待核对')}</p>
        {result.counter?.map((item, index) => <Button key={index} type="link" disabled={!valid(item)}
          style={evidenceButtonStyle} onClick={() => locate(item)}>
          {uiText('反证')} · {item.excerpt}
        </Button>)}
      </div>
    })}
    {!!options.size && <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%' }}
      aria-label={uiText('按参与者查看行动')} placeholder={uiText('按参与者查看行动')}
      value={choice ? selected : undefined} onChange={select} options={Array.from(options, ([value, { label }]) => ({ value, label }))} />}
    {events.length > 0 && <section aria-label={uiText('批量核对')}>
      <details onToggle={e => { setPreview(e.currentTarget.open); setStep(undefined) }}>
        <summary>{uiText('批量核对')}</summary>
        {preview && <>
          <p>{uiText('先在各项填写决定理由，再勾选要一起应用的判断。交接两端共同生效。')}</p>
          <strong>{uiText('本次纳入 {{total}}', { total: chosen.length })}</strong>
          {comparisons.length > 1 && <Button ref={toggle} onClick={() => setStep(active ? undefined : 0)}>
            {uiText(active ? '返回总览' : '逐项核对')}
          </Button>}
          {active && step !== undefined ? <section aria-live="polite">
            <strong ref={heading} tabIndex={-1}>{active.subject} · {step + 1} / {comparisons.length}</strong>
            <ListComparison scope={uiText('人工决定')} beforeLabel={uiText('原判')}
              afterLabel={uiText('本次待核对')} groups={[active]} />
            <Button disabled={!step} onClick={() => setStep(step - 1)}>{uiText('上一项')}</Button>
            <Button disabled={step === comparisons.length - 1} onClick={() => setStep(step + 1)}>{uiText('下一项')}</Button>
          </section> : <>
            {scope.map(({ id, label, status, change, note }) => <div key={id}>
              <label>
                <input type="checkbox" disabled={!!status} checked={!!change} onChange={e => {
                  if (note) factActions.updateReasons(new Map(factActions.unsubmitted).set(id, { ...note, included: e.target.checked }))
                }} />
                {!change && uiText('未纳入') + ' · '}{label}
              </label>
            </div>)}
            {events.map(({ row }, index) => row.outcome && <div key={index}>
              {uiText('未纳入')} · {uiText('只读')} · {uiText('结果')} · {row.outcome.excerpt}
            </div>)}
            {reading?.fact_waits?.map((wait, index) => <div key={index}>
              {uiText('未纳入')} · {uiText('单独决定')} · {wait.anchor.excerpt} · {wait.reason}
            </div>)}
            {!!chosen.length && <ListComparison scope={uiText('人工决定')} beforeLabel={uiText('原判')}
              afterLabel={uiText('本次待核对')} groups={comparisons} />}
            <Button disabled={!chosen.length} onClick={() => {
              const next = new Map(factActions.unsubmitted)
              for (const item of scope) if (item.change) next.delete(item.id)
              factActions.stage([...factActions.drafts, ...chosen])
              factActions.updateReasons(next)
            }}>{uiText('应用所选决定到编辑稿')}</Button>
          </>}
        </>}
      </details>
    </section>}
    {span && <strong>{uiText('所选原文的行动')}</strong>}
    {!rows.length && <p>{uiText('暂无对应行动')}</p>}
    {reading?.fact_waits?.filter(overlaps).map((row, i) =>
      <section className="chapter-classification" key={i}>
        <Button type="link" disabled={!valid(row)}
          onClick={() => locate(row)}>{uiText('待核对')}</Button>
        <Button size="small" onClick={() => review(row)}>{uiText('查看差异')}</Button>
        <span>{uiText(row.need)} · {uiText(row.status)} · {row.excerpt} · {row.reason}</span>
      </section>)}
    {rows.some(({ participants }) => participants.some(({ person }) => person.states?.length)) &&
      <p>{uiText('仅按各处依据读取，未提及的时段及共同有效期不确定')}</p>}
    {states.map(({ row, state, role }, i) => {
      const previous = states[i - 1]
      if (!previous || previous.role !== role || previous.row.layer !== row.layer
        || previous.state.change !== 'observed' || state.change !== 'observed'
        || previous.row === row || previous.state.end >= state.start) return null
      return <div key={i}>
        <Button type="link" onClick={() => locate({ start: previous.state.end, end: state.start })}>
          {uiText('观察间隔')} · {previous.row.story_time} {uiText('至')} {row.story_time}
        </Button>
        {uiText('两处观察不能证明中间如何变化')}
      </div>
    })}
    {/* 定位依据会临时改变选区。保留同一事件的未提交意见，禁止按过滤后的序号复用到另一事件。 */}
    {events.map(({ row, current, participants, details, holding }) => <section className="chapter-classification"
      key={JSON.stringify(row)} hidden={!visible.has(row)}>
      <Button type="link" disabled={!current} onClick={() => locate(row)}>{row.action}</Button>
      <span>{current ? uiText(row.nature) : uiText(row.reference_issue ?? '待核对')} · {uiText(row.layer)} · {row.story_time}</span>
      {current && conflicts.filter(issue => issue.subject === row).map(({ identityAnchor: anchor }) =>
        anchor && <Button key={anchor.start} size="small" onClick={() => review(row, anchor)}>
          {uiText('核对参与者')} · {anchor.excerpt} · {anchor.start + 1}</Button>)}
      {current && reading?.fact_waits?.filter(wait => valid(wait) && sameSpan(wait, row)).map((wait, index) =>
        <Button key={index} size="small" onClick={() => review(wait)}>{uiText('待核对')} · {uiText(wait.need)} · {wait.anchor.excerpt}</Button>)}
      {current && reading?.relations?.filter(link => valid(link) && link.pending_review &&
        (link.event_links?.some(ref => ref.start === row.start && ref.excerpt === row.excerpt && ref.action === row.action)
          || link.conflicting_views?.some(view => row.cognition && sameSpan(view, row.cognition))))
        .map((link, index) => <Button key={index} size="small" onClick={() => review(link)}>
          {uiText('核对此事件的关系')}</Button>)}
      {current && reading?.relations?.filter(valid).flatMap(link => link.event_links?.map(ref => {
        if (ref.start !== row.start || ref.excerpt !== row.excerpt || ref.action !== row.action) return null
        const endpoint = (id: string, start: number) => participants.find(({ person, active }) =>
          active && person.identity_id === id && person.start === start)?.person
        const source = endpoint(link.source, ref.source_start)
        const target = endpoint(link.target, ref.target_start)
        if (!source?.identity_id || !target?.identity_id) return null
        return <p key={JSON.stringify([link, ref])}>
          {[link.pending_review && uiText('待语义复核'), source.excerpt, english ? link.forward_en : link.forward,
            target.excerpt].filter(Boolean).join(' · ')}
        </p>
      }) ?? [])}
      {holding && row.outcome && <Button type="link" onClick={() => locate(row.outcome!)}
        style={evidenceButtonStyle}>
        {(row.judgments?.transfer?.pending_review || row.judgments?.event?.pending_review) && uiText('暂缓') + ' · '}
        {holding}
      </Button>}
      {row.features?.map((item, k) => feature(item, row, k, uiText('待核对')))}
      {participants.map(({ person, active, stage, reference, sources }, j) => {
        const owner = person.identity_id
        const label = person.name + '（' + [stage, person.role, ...(person.additional_roles ?? [])].filter(Boolean).join(' · ') + '）'
        if (!person.identity_id) return <div key={j}>{label}</div>
        return <div key={j}>
          <Button type="link" disabled={!active} onClick={() => locate(person)}>
            {label} · {person.start + 1}–{person.end}
          </Button>
          {person.reference_issue && <div>
            {uiText(person.reference_issue)} · {person.excerpt}
            {person.features?.map((item, k) => feature(item, row, k, uiText('待核对')))}
          </div>}
          {active && matches(owner, person.role_id) && person.features?.map((item, k) =>
            feature(item, row, k, person.role_id && !stage ? uiText('待核对') : stage || person.name))}
          {person.states?.map((state, k) => <div key={k}>
            <Button type="link" disabled={!active || !valid(state)} onClick={() => locate(state)}
              style={evidenceButtonStyle}>
              {person.name} · {uiText(changes[state.change])} · {state.value} · {state.excerpt}
            </Button>
            {active && valid(state) && state.change === 'ended' && uiText('结束前曾成立，起点未定')}
          </div>)}
          {reference && <div>{[uiText(reference.origin), reference.origin === '模型推断' && uiText('间接支持'),
            reference.origin === '原文明示' && uiText('直接支持'), reference.reason].filter(Boolean).join(' · ')}</div>}
          {reference && notes.get(reference.row)?.map((note, k) =>
            <div key={k}>{uiText('补充解释')} · {note}</div>)}
          {sources.map((item, k) => <div key={k}>
            {item.group && uiText('依据组 {{group}}', { group: item.group }) + ' · '}
            {item.purpose && uiText(item.purpose) + ' · '}
            {uiText('引用依据：')} <Button type="link" disabled={!valid(item)} onClick={() => locate(item)}
              style={evidenceButtonStyle}>
              {item.excerpt} · {item.start + 1}–{item.end}
            </Button>
          </div>)}
        </div>
      })}
      <div>{row.start + 1}–{row.end} · {row.excerpt}</div>
      {current && row.restriction && <div>{uiText('揭示限制')} · {row.restriction}</div>}
      {current && subjects.map(subject => {
        const part = subject === 'event' ? row : row[subject]
        if (!part) return null
        const label = [row.action, row.layer, row.story_time, 'stance' in part && part.stance,
          'channel' in part && part.channel, 'excerpt' in part ? part.excerpt : holding].filter(Boolean).join(' · ')
        return <RelationDecision key={subject} subject={subject} actions={factActions} evidence={[row]} label={label} />
      })}
      {details.map((q, index) => <Button key={index} type="link" disabled={!current || !valid(q)}
        style={evidenceButtonStyle}
        onClick={() => locate(q)}>{q.label} · {q.excerpt}</Button>)}
    </section>)}
  </>
}
