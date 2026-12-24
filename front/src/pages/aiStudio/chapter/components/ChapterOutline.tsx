import { useTranslation } from 'react-i18next'
import { Button } from 'antd'
import type { SourceIdentity, SourceSpan } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { evidenceButtonStyle } from './ChapterStoryFacts'
import type { AutomaticReading } from './ReferenceReader'

/** 展开一项时只读当次所引事实，原文定位复用编辑器的选区恢复。 */
export function ChapterOutline({ reading, identities, locate }: {
  reading: AutomaticReading; identities: SourceIdentity[]; locate: (row: SourceSpan) => void
}) {
  const uiText = useUiText()
  const english = useTranslation().i18n.language.startsWith('en')
  const people = [...identities, ...(reading.identity_reading?.identities ?? [])]
  const outline = reading.outline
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
  return <section>
    <p>{outline.summary}</p>
    {events(outline.events)}
    {relations(outline.relations)}
    {outline.items?.map((item, i) => <div key={i}>
      <strong>{uiText(item.kind)}</strong> <span>{item.text}</span>
      {events(item.events)}
      {relations(item.relations)}
    </div>)}
  </section>
}
