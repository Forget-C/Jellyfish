import { Button } from 'antd'
import { useState } from 'react'
import type { ReferenceEvidence, SourceClassification, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { uiText, useUiText } from '../../../../uiText'
import { referenceLabel } from './ReferenceDecision'
import type { AutomaticReading } from './ReferenceReader'

type Citation = ReferenceEvidence & { purpose?: string; condition?: string }
type Judgment = {
  subject: ReferenceEvidence
  label: string
  reason?: string
  suggestion?: string
  evidence?: Citation[]
  identityAnchor?: ReferenceEvidence
  pending?: boolean
}

/** 只索引当前稿可读的判断。人工指向覆盖同位置的自动结果，选段查询仍可查到已确定项。 */
export function reviewIndex(reading: AutomaticReading, identities: SourceIdentity[], classifications: SourceClassification[]) {
  const roster = reading.identity_reading
  const names = [...identities, ...roster?.identities ?? [],
    ...(reading.mentions ?? []).map(item => ({ ...item, id: item.identity_id }))]
  const rows: Judgment[] = []
  for (const subject of [...reading.mentions ?? [], ...classifications]) {
    rows.push({ subject, label: 'category' in subject ? uiText(subject.category) : subject.name,
      reason: subject.question ?? undefined, pending: !!subject.question?.trim() })
  }
  for (const subject of [...reading.events ?? [], ...reading.features ?? []]) {
    rows.push({ subject, label: 'action' in subject ? subject.action : subject.detail })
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
  for (const subject of reading.fact_waits ?? []) {
    const clue = subject.clue
    if (!clue) continue
    const candidates = clue.candidates.map(id => names.find(row => row.id === id)?.name ?? uiText('身份失效'))
    rows.push({ subject, pending: true, label: uiText('身份线索') + ' · ' + subject.anchor.excerpt,
      reason: [subject.reason, uiText(subject.need), clue.impact].join(' · '),
      suggestion: [candidates.length ? uiText('候选') + ' · ' + candidates.join('、') : '',
        clue.counter && uiText('反证') + ' · ' + clue.counter].filter(Boolean).join(' · '),
      identityAnchor: subject.anchor })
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
  for (const { reference, identity } of [...manual, ...automatic.map(reference => ({ reference, identity: undefined }))]) {
    rows.push({ subject: reference, label: referenceLabel({ reference, identity, identities: names }),
      reason: reference.reason, evidence: reference.evidence,
      pending: !!reference.evidence?.some(c => c.needs_review)
        || ['未知', '有倾向', '多候选'].includes(reference.certainty ?? '') })
  }
  return rows
}

export function ReviewNavigation({ rows, span, locate, visible, reviewIdentity }: {
  reviewIdentity: (anchor: SourceSpan) => void
  visible: boolean; rows: Judgment[]; span?: SourceSpan; locate: (span: SourceSpan) => void
}) {
  const t = useUiText()
  const [later, setLater] = useState<string[]>([])
  if (!visible) return null
  const active = (row: Judgment) => !!span && [row.subject, ...row.evidence ?? []]
    .some(c => !c.needs_review && c.start < span.end && c.end > span.start)
  const pending = (row: Judgment) => row.pending || row.subject.needs_review
  const entries = rows.filter(row => pending(row) || active(row)).map(row => {
    const key = JSON.stringify(row)
    return { row, key, rank: later.includes(key) ? 2 : active(row) ? 0 : 1 }
  }).sort((a, b) => a.rank - b.rank || a.row.subject.start - b.row.subject.start)
  const link = (quote: Citation) => quote.needs_review ? <span>{t('依据失效')}</span>
    : <Button type="link" onClick={() => locate(quote)}>
      {quote.purpose && t(quote.purpose) + ' · '}{quote.excerpt}{quote.condition && ' · ' + quote.condition}
    </Button>
  return <>
    {[true, false].map(queue => {
      const group = entries.filter(({ row }) => !!pending(row) === queue)
      if (!group.length) return null
      const title = t(queue ? '当前疑问' : '选段相关判断')
      return <section key={title} aria-label={title}>
        <strong>{title} · {group.length}</strong>
        {group.map(({ row, key, rank }) => <details key={key}>
          <summary>{rank === 2 ? t('暂缓') + ' · ' : active(row) && t('影响当前选段') + ' · '}
            {row.subject.start + 1} · {row.subject.needs_review ? t('依据失效') : row.subject.excerpt} · {row.label}
            {row.reason && ' · ' + row.reason.slice(0, 48)}</summary>
          {row.reason && row.reason.length > 48 && <p>{row.reason}</p>}
          {row.suggestion && <p>{row.suggestion}</p>}
          {link(row.subject)}
          {row.identityAnchor && !row.subject.needs_review &&
            <Button type="link" onClick={() => row.identityAnchor && reviewIdentity(row.identityAnchor)}>
              {t('返回故事身份')}</Button>}
          {row.evidence?.map((quote, i) => <span key={i}>{link(quote)}</span>)}
          {queue && <Button type="link" aria-label={t(rank === 2 ? "继续核对" : "暂缓")} onClick={() => setLater(rank === 2 ? later.filter(id => id !== key) : [...later, key])}>
            {t(rank === 2 ? '继续核对' : '暂缓')}</Button>}
        </details>)}
      </section>
    })}
  </>
}
