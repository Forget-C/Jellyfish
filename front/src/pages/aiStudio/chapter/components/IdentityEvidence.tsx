import { Button } from 'antd'
import type { ChapterRelationDecision, ReferenceEvidence, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export type Feature = {
  purpose: string
  kind: string; detail: string; duration: string; change?: string; condition?: string; exception?: string
}
type Summary = {
  names: string[]; mentions: number[]; conflicts: number[]; events?: number[]; features?: Record<string, number[]>
}
export type EvidenceReading = {
  summaries?: Record<string, Summary>
  mentions?: (ReferenceEvidence & {
    name: string; identity_id: string; target?: string; question?: string; conditions?: string; evidence?: string
    clues?: (SourceSpan & { kind: string; quote: string; condition: string })[]
  })[]
  features?: (Feature & ReferenceEvidence & { passage_start: number; story_time: string; layer: string })[]
  events?: (ReferenceEvidence & {
    features?: Feature[]
    judgments?: Partial<Record<NonNullable<ChapterRelationDecision['subject']>,
      Pick<ChapterRelationDecision, 'action' | 'reason'> & { pending_review: boolean }>>
    reference_issue?: string
    action: string; story_time: string; nature: string; layer: string; audience: string; restriction?: string
    participants: ({ name: string; role: string; additional_roles?: string[]; states?: (ReferenceEvidence & { change: string; value: string })[]; features?: Feature[] } & ({ identity_id?: undefined } | (ReferenceEvidence & { identity_id: string; role_id?: string; reference_issue?: string })))[]
    steps?: ReferenceEvidence[]
    reception?: ReferenceEvidence & {
      channel: string; basis: ReferenceEvidence; understanding?: ReferenceEvidence
    }
    cognition?: ReferenceEvidence & {
      scope: string; stance: string; basis: ReferenceEvidence; truth: boolean | null
    }
    statement?: ReferenceEvidence & {
      channel: string; scope: string; stance: string; intent?: string; intent_basis?: ReferenceEvidence
    }
    transfer?: { ended: string; started: string; item: string }
    outcome?: ReferenceEvidence
    causes?: (ReferenceEvidence & {
      meaning: string; sources: (ReferenceEvidence & { action: string })[]
    })[]
    time_links?: (ReferenceEvidence & { action: string; relation: string })[]
    accounts?: (ReferenceEvidence & { viewpoint: string; told_at?: string })[]
    relations?: { subject: string; kind: string; target: string; status: string }[]
    beliefs?: { character: string; belief: string }[]
  })[]
}

/** 索引只在同一次分析内有效，原文跳转前再核对摘录和字符位置。 */
export function IdentityEvidence({ reading, raw, locate, query }: {
  reading: EvidenceReading; raw: string; locate: (span: SourceSpan) => void; query: string
}) {
  const uiText = useUiText()
  const text = Array.from(raw)
  const { summaries = {}, mentions = [], features = [], events = [] } = reading
  const entries = Object.entries(summaries)
  const source = (row: SourceSpan, excerpt: string) => <Button type="link"
    disabled={text.slice(row.start, row.end).join('') !== excerpt}
    onClick={() => locate(row)}>{excerpt}</Button>
  const feature = (item: Feature) => <div>
    {[item.kind, item.detail, item.duration, item.change, item.condition].filter(Boolean).join(' · ')}
    {item.exception && <div>{uiText('例外')} · {item.exception}</div>}
  </div>
  const linkedFeatures = new Set(entries.flatMap(([, entry]) => Object.values(entry.features ?? {}).flat()))
  const linkedEvents = new Set(entries.flatMap(([, entry]) => entry.events ?? []))
  const remainingFeatures = features.flatMap((row, i) => !row.needs_review && !linkedFeatures.has(i) ? [i] : [])
  const remainingEvents = events.flatMap((row, i) => !row.needs_review && !linkedEvents.has(i) ? [i] : [])
  if (remainingFeatures.length || remainingEvents.length) {
    entries.push(['', { names: [uiText('未关联身份的特征与事件')], mentions: [], conflicts: [],
      features: { '': remainingFeatures }, events: remainingEvents }])
  }
  const matches = entries.filter(([, entry]) => entry.names.some(name => name.toLowerCase().includes(query)))
  return matches.map(([id, entry]) => <details key={id} className="chapter-classification chapter-identity-evidence">
    <summary>
      <strong>{entry.names.join(' · ')}</strong>
      <div className="chapter-editor-meta">{[uiText('身份摘要'), ...Object.keys(entry.features ?? {}),
        entry.conflicts.length ? uiText('反证与疑问 {{count}}', { count: entry.conflicts.length }) : '',
        entry.events?.length ? uiText('剧情事件 {{count}}', { count: entry.events.length }) : ''].filter(Boolean).join(' · ')}</div>
    </summary>
    {[...new Set([...entry.conflicts, ...entry.mentions])].map(index => {
      const row = mentions[index]
      return row && <section key={index}>
        <strong>{entry.conflicts.includes(index) ? uiText('反证与疑问') : uiText('原文提及')}</strong>
        {source(row, row.excerpt)}
        {row.conditions && <div>{row.conditions}</div>}
        {row.question && <div>{row.question}</div>}
        {!row.clues?.length && row.evidence && <blockquote>{row.evidence}</blockquote>}
        {row.clues?.map((clue, i) => <div key={i}>{clue.kind} · {clue.condition}{source(clue, clue.quote)}</div>)}
      </section>
    })}
    {Object.values(entry.features ?? {}).flat().map(index => {
      const row = features[index]
      return row && <section key={index}>
        <strong>{row.story_time} · {row.layer}</strong>
        {feature(row)}
        {source({ start: row.passage_start, end: row.passage_start + Array.from(row.excerpt).length }, row.excerpt)}
      </section>
    })}
    {entry.events?.map(index => {
      const row = events[index]
      return row && <section key={index}>
        <strong>{row.action}</strong>
        <div>{row.story_time} · {row.layer} · {row.nature}</div>
        {row.participants.map((person, i) => <div key={i}>{person.name} · {person.role}
          {person.features?.map((item, j) => <div key={j}>{feature(item)}</div>)}</div>)}
        {row.relations?.map((link, i) => <div key={i}>{[link.subject, link.kind, link.target, link.status].join(' · ')}</div>)}
        {row.beliefs?.map((belief, i) => <div key={i}>{belief.character} · {belief.belief}</div>)}
        <div>{uiText('观众可知')} · {row.audience}</div>
        {row.restriction && <div>{uiText('暂不揭示')} · {row.restriction}</div>}
        {source(row, row.excerpt)}
      </section>
    })}
  </details>)
}
