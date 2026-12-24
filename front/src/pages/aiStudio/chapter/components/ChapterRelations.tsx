import { RelationDecision, type RelationActions } from './RelationDecision'
import { Button, Checkbox, Input, Space } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChapterRelationDecision, ReferenceEvidence, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { changes, evidenceButtonStyle } from './ChapterStoryFacts'
import type { AutomaticReading } from './ReferenceReader'

export type ChapterRelation = ReferenceEvidence & {
  reference_issue?: string
  support_issue?: string
  source: string
  target: string
  forward: string
  backward: string
  forward_en: string
  backward_en: string
  qualifiers: Record<string, string>
  scope: string
  restriction: string
  joint_sources?: { start: number; excerpt: string }[]
  event_links?: { start: number; excerpt: string; action: string; source_start: number; target_start: number }[]
  pending_review?: boolean
  decision?: Pick<ChapterRelationDecision, 'action' | 'reason'>
  review_reason?: string
  conflicting_views?: ReferenceEvidence[]
  basis?: string
  code: string
  period?: { change: string; when: string; until?: string }
  on_date?: string | null
  until_date?: string | null
}

/** 同日观察只支持当天。连续依据不含结束日，未给出结束日不代表延续。 */
function datedOn(row: ChapterRelation, day: string) {
  return row.period && row.on_date && !['ended', 'denied'].includes(row.period.change)
    && (row.on_date === day || (row.on_date < day && row.until_date && day < row.until_date))
}

/** 只把明确结束与后来建立当作分期证据，观察日期不同不能证明不重叠。 */
function comparePeriods(rows: ChapterRelation[]) {
  const day = rows.map(row => row.on_date ?? '').sort().pop()
  if (rows.some(row => row.scope !== rows[0].scope || row.restriction !== rows[0].restriction)) {
    return { question: '叙事范围或限制不同，请分别核对' }
  }
  if (day && rows.every(row => !row.pending_review && datedOn(row, day))) return { day }
  const separate = rows.some(row => row.until_date && rows.some(other =>
    other.period?.change === 'started' && other.on_date && other.on_date >= row.until_date!))
  return { question: separate ? '前一段已结束，不能据此认定持续成立' : '这些关系在剧情中何时同时成立？' }
}

// 每处出处单独失效，同一判断只展示和参与日期核对一次。
export function groupEvidence(rows: ChapterRelation[]) {
  const groups = new Map<string, ChapterRelation[]>()
  for (const row of rows) {
    const key = JSON.stringify([row.code, row.source, row.target, row.scope, row.restriction,
      Object.entries(row.qualifiers).sort(), row.period, row.basis, row.pending_review, row.review_reason])
    const evidence = groups.get(key) ?? []
    evidence.push(row)
    groups.set(key, evidence)
  }
  return Array.from(groups.values())
}

export function jointSources(row: ChapterRelation) {
  return (row.joint_sources ?? []).map(item => ({ ...item, end: item.start + Array.from(item.excerpt).length }))
}

/** 正反读法共享一条判断，姓名只作展示。同名身份标出各自原文位置。 */
export function ChapterRelations({ actions, review, identities, reading, raw, locate }: {
  actions: RelationActions
  review: (row: ReferenceEvidence) => void
  identities: SourceIdentity[]
  reading?: AutomaticReading | null
  raw: string
  locate: (span: SourceSpan) => void
}) {
  const uiText = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const [selected, select] = useState<string>()
  const [featuresOnly, setFeaturesOnly] = useState(false)
  const [day, setDay] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  if (!reading?.relations?.length) return null
  const text = Array.from(raw)
  const valid = (row: ReferenceEvidence) =>
    !row.needs_review && text.slice(row.start, row.end).join('') === row.excerpt
  const people = [...identities, ...(reading.identity_reading?.identities ?? [])].filter(valid)
  const names = new Map(people.map(person => [person.id, people.some(item =>
    item.name === person.name && item.id !== person.id)
    ? person.name + ' · ' + uiText('第 {{start}}–{{end}} 字', { start: person.start + 1, end: person.end })
    : person.name]))
  const rows = reading.relations.filter(row => valid(row) && jointSources(row).every(valid) && names.has(row.source) && names.has(row.target))
  // 直接读取关系及其分期，不另存特征断言，也不把归属当成佩戴或携带。
  const features = rows.filter(row => ['wears', 'carries', 'holds', 'located'].includes(row.code))
  const filtered = featuresOnly && features.length ? features : rows
  const ids = [...new Set(filtered.flatMap(row => [row.source, row.target]))]
  const current = selected && ids.includes(selected) ? selected : ids[0]
  const related = filtered.filter(row => row.source === current || row.target === current)
  const visible = related.filter(row => !day || ((!row.pending_review || row.code === 'owns') && datedOn(row, day)))
  const grouped = groupEvidence(visible)
  const comparing = grouped.map(([row]) => row).filter(row => checked.includes(JSON.stringify(row)))
  const common = comparePeriods(comparing)
  return <section aria-label={uiText('对象关系')}>
    <strong>{uiText('对象关系')}</strong>
    {!!features.length && <Checkbox checked={featuresOnly} onChange={e => {
      setFeaturesOnly(e.target.checked)
      setChecked([])
    }}>{uiText('仅看特征依据')}</Checkbox>}
    {rows.length < reading.relations.length && <p>{uiText('待核对')}</p>}
    {reading.relations.filter(row => row.support_issue).map((row, index) =>
      <div key={index}>{uiText(row.support_issue!)} · {english ? row.forward_en : row.forward} · {row.excerpt}</div>)}
    {reading.relations.filter(row => row.reference_issue).map((row, index) =>
      <Button key={index} type="link" disabled={text.slice(row.start, row.end).join('') !== row.excerpt}
        style={evidenceButtonStyle}
        onClick={() => locate(row)}>{uiText(row.reference_issue!)} · {row.excerpt}</Button>)}
    {reading.relations.filter(row => row.joint_sources?.length && (!valid(row) || !jointSources(row).every(valid)))
      .map((row, index) => <div key={index}>{uiText('合读依据待核对')} · {english ? row.forward_en : row.forward}
        {' · '}{[row.scope, ...Object.values(row.qualifiers), row.period?.when, row.period?.until].filter(Boolean).join(' · ')}
        {' · '}{[row, ...jointSources(row)]
        .map(item => (item.start + 1) + '–' + item.end).join(' / ')}</div>)}
    <Space wrap>{ids.map(id => <Button key={id} aria-label={names.get(id)} size="small" aria-pressed={id === current}
      type={id === current ? 'primary' : 'default'} onClick={() => { select(id); setChecked([]); setDay('') }}>{names.get(id)}</Button>)}</Space>
    {related.some(row => row.period) && <div>
      <label>{uiText('剧情日期')} <Input type="date" value={day} style={{ width: 160 }}
        onChange={e => { setDay(e.target.value); setChecked([]) }} /></label>
      {day && !visible.some(row => !row.pending_review) && <span>{uiText('当日无已证实的关系')}</span>}
      {comparing.length > 1 && <div>{common.day ? uiText('共同有效日期') + ' · ' + common.day
        : uiText('未证实共同有效日期') + ' · ' + uiText(common.question!)}</div>}
    </div>}
    {grouped.map(evidence => {
      const row = evidence[0]
      // 有参照方向时固定按原方向读，避免把“门左侧”反读为门内。
      const relative = row.code === 'located' && !!row.qualifiers.condition
      const forward = row.source === current || relative
      const predicate = relative && english ? 'relative to' : forward ? (english ? row.forward_en : row.forward) : (english ? row.backward_en : row.backward)
      const other = forward ? row.target : row.source
      return <div key={JSON.stringify(row)}>
        {row.pending_review && <strong>{uiText('待语义复核')}</strong>}
        {row.pending_review && <Button size="small" onClick={() => review(row)}>{uiText('核对关系')}</Button>}
        {row.review_reason === 'exclusive' && <strong>{uiText('排他所有权冲突')}</strong>}
        {!!row.conflicting_views?.length && <strong>{uiText('与误认冲突')}</strong>}
        {row.conflicting_views?.map(view => <Button type="link" key={view.start} onClick={() => locate(view)}>{view.excerpt}</Button>)}
        <p>{[names.get(forward ? row.source : row.target), predicate, names.get(other)].join(' · ')}</p>
        <p>{[row.scope, ...Object.values(row.qualifiers), row.restriction].filter(Boolean).join(' · ')}</p>
        {row.period && <Space wrap>
          <Checkbox checked={checked.includes(JSON.stringify(row))} disabled={row.pending_review}
            onChange={e => {
              const key = JSON.stringify(row)
              setChecked(e.target.checked ? [...checked, key] : checked.filter(k => k !== key))
            }}>{uiText('核对同时有效')}</Checkbox>
          <span>{uiText(changes[row.period.change])} · {row.period.when}</span>
          {row.period.until && <span>{uiText('结束')} · {row.period.until}</span>}
          {(!row.on_date || (row.period.until && !row.until_date)) ? <span>{uiText('时间不确定')}</span>
            : !row.period.until && !['ended', 'denied'].includes(row.period.change) && <span>{uiText('结束时间不明')}</span>}
        </Space>}
        {evidence.map((item, index) => <div key={index}>
          {item.joint_sources?.length && <span>{uiText('需合读')}</span>}
          {[item, ...jointSources(item)].map(span => <Button key={span.start + '-' + span.end}
            style={evidenceButtonStyle} type="link"
            onClick={() => locate({ start: span.start, end: span.end })}>{span.excerpt}</Button>)}
        </div>)}
        <RelationDecision actions={actions} evidence={evidence}
          label={[names.get(forward ? row.source : row.target), predicate, names.get(other)].join(' · ')} />
      </div>
    })}
  </section>
}
