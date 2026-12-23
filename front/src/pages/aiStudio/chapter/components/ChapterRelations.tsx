import { Button, Space } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReferenceEvidence, SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { AutomaticReading } from './ReferenceReader'

export type ChapterRelation = ReferenceEvidence & {
  source: string
  target: string
  forward: string
  backward: string
  forward_en: string
  backward_en: string
  qualifiers: Record<string, string>
  scope: string
  restriction: string
  pending_review?: boolean
}

/** 正反读法共享一条判断，姓名只作展示。同名身份标出各自原文位置。 */
export function ChapterRelations({ identities, reading, raw, locate }: {
  identities: SourceIdentity[]
  reading?: AutomaticReading | null
  raw: string
  locate: (span: SourceSpan) => void
}) {
  const uiText = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const [selected, select] = useState<string>()
  if (!reading?.relations?.length) return null
  const text = Array.from(raw)
  const valid = (row: ReferenceEvidence) =>
    !row.needs_review && text.slice(row.start, row.end).join('') === row.excerpt
  const people = [...identities, ...(reading.identity_reading?.identities ?? [])].filter(valid)
  const names = new Map(people.map(person => [person.id, people.some(item =>
    item.name === person.name && item.id !== person.id)
    ? person.name + ' · ' + uiText('第 {{start}}–{{end}} 字', { start: person.start + 1, end: person.end })
    : person.name]))
  const rows = reading.relations.filter(row => valid(row) && names.has(row.source) && names.has(row.target))
  const ids = [...new Set(rows.flatMap(row => [row.source, row.target]))]
  const current = selected && ids.includes(selected) ? selected : ids[0]
  return <section aria-label={uiText('对象关系')}>
    <strong>{uiText('对象关系')}</strong>
    {rows.length < reading.relations.length && <p>{uiText('待核对')}</p>}
    <Space wrap>{ids.map(id => <Button key={id} aria-label={names.get(id)} size="small" aria-pressed={id === current}
      type={id === current ? 'primary' : 'default'} onClick={() => select(id)}>{names.get(id)}</Button>)}</Space>
    {rows.filter(row => row.source === current || row.target === current).map(row => {
      const forward = row.source === current
      const predicate = forward ? (english ? row.forward_en : row.forward) : (english ? row.backward_en : row.backward)
      const other = forward ? row.target : row.source
      return <div key={JSON.stringify(row)}>
        {row.pending_review && <strong>{uiText('待语义复核')}</strong>}
        <p>{[names.get(current), predicate, names.get(other)].join(' · ')}</p>
        <p>{[row.scope, ...Object.values(row.qualifiers), row.restriction].filter(Boolean).join(' · ')}</p>
        <Button type="link" onClick={() => locate({ start: row.start, end: row.end })}>{row.excerpt}</Button>
      </div>
    })}
  </section>
}
