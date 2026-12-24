import { useTranslation } from 'react-i18next'
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react'
import { Button, Input } from 'antd'
import type { SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { evidenceButtonStyle } from './ChapterStoryFacts'
import { OutlineComparison } from './OutlineComparison'
import type { AutomaticReading } from './ReferenceReader'

/** 展开一项时只读当次所引事实，原文定位复用编辑器的选区恢复。 */
export function ChapterOutline({ reading, identities, locate, draft, disabled, onEdit }: {
  draft?: AutomaticReading['outline']
  disabled: boolean
  onEdit: (next: NonNullable<AutomaticReading['outline']>) => void
  reading: AutomaticReading; identities: SourceIdentity[]; locate: (row: SourceSpan) => void
}) {
  const uiText = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const people = [...identities, ...(reading.identity_reading?.identities ?? [])]
  const [editing, setEditing] = useState(false)
  const outline = draft ?? reading.outline
  const editButton = useRef<ComponentRef<typeof Button>>(null)
  const reviewButton = useRef<ComponentRef<typeof Button>>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    ;(reviewButton.current ?? editButton.current)?.focus()
  }, [outline])
  if (!outline) return null
  const source = (row: SourceSpan, label: string) =>
    <Button type="link" style={evidenceButtonStyle} onClick={() => locate(row)}>{label}</Button>
  const events = (rows: AutomaticReading['events']) => rows?.map((event, index) =>
    <div key={index}>
      {source(event, event.action)}
      {event.participants.map((person, i) => {
        if (!person.identity_id) return null
        const id = person.identity_id
        const owner = people.find(item => item.id === id)
        const role = (reading.story_roles?.[id]?.roles ?? reading.identity_reading?.identities.find(item => item.id === id)?.roles)?.find(item => item.id === person.role_id)
        return <div key={i}>
          {source(person, person.role)}
          {owner && source(owner, owner.name)}
          {role && source(role, role.name)}
          {person.states?.map((state, k) => <span key={k}>{source(state, state.value)}</span>)}
        </div>
      })}
    </div>)
  const relations = (rows: AutomaticReading['relations']) => rows?.map((row, index) => {
    const from = people.find(person => person.id === row.source)
    const to = people.find(person => person.id === row.target)
    return <div key={index}>
      {from && source(from, from.name)}
      {english ? row.forward_en : row.forward}
      {to && source(to, to.name)}
      {source(row, row.excerpt)}
      {[...(row.joint_sources ?? []), ...(row.event_links ?? [])].map((quote, i) =>
        <span key={i}>{source({ ...quote, end: quote.start + Array.from(quote.excerpt).length }, quote.excerpt)}</span>)}
    </div>
  })
  const status = (row: Pick<typeof outline, 'needs_review' | 'proposal' | 'previous_text'>) => row.needs_review
    ? <div role="status">{uiText('依据已变化，待核对')}
      {row.proposal && <p>{uiText('更新建议')} · {row.proposal.summary ?? row.proposal.text}</p>}
      {row.proposal?.events?.map((event, i) => <span key={i}>{source(event, event.excerpt)}</span>)}
      {relations(row.proposal?.relations)}
    </div>
    : row.previous_text
      ? <p>{uiText('更新前，待核对')} · {row.previous_text}</p>
      : <small>{uiText('沿用已有依据')}</small>
  return <section>
    <Button ref={editButton} disabled={disabled} onClick={() => setEditing(!editing)}>
      {uiText(editing ? '预览大纲' : '编辑大纲')}
    </Button>
    {(draft || editing) && <p>{uiText('编辑仅改变大纲表述。要修改设定，请通过下方依据核对原文或剧情事实。')}</p>}
    <small>{uiText(outline.manual ? '人工编辑' : '自动生成')}</small>
    {editing ? <Input.TextArea aria-label={uiText('大纲概述')} autoSize disabled={disabled}
      value={outline.summary} onChange={e => onEdit({ ...outline, summary: e.target.value, manual: true })} />
      : <p>{outline.summary}</p>}
    {status(outline)}
    {!outline.needs_review && <>{events(outline.events)}{relations(outline.relations)}</>}
    {outline.items?.map((item, i) => <div key={i}>
      <strong>{uiText(item.kind)}</strong> <small>{uiText(item.manual ? '人工编辑' : '自动生成')}</small>
      {editing ? <Input.TextArea aria-label={uiText(item.kind) + ' ' + (i + 1)} autoSize disabled={disabled}
        value={item.text} onChange={e => onEdit({ ...outline, items: outline.items?.map((row, index) =>
          index === i ? { ...row, text: e.target.value, manual: true } : row) })} />
        : <span>{item.text}</span>}
      {status(item)}
      {!item.needs_review && <>{events(item.events)}{relations(item.relations)}</>}
    </div>)}
    <OutlineComparison key={JSON.stringify(outline)} outline={outline} disabled={disabled}
      reviewButton={reviewButton} onEdit={next => {
        restoreFocus.current = true
        onEdit(next)
      }} />
  </section>
}
