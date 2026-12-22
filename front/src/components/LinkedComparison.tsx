import { useState } from 'react'
import { Button, Input, Space } from 'antd'
import { ListComparison } from './ListComparison'

type Choice = 'before' | 'after'
type Group = {
  id: string
  items: readonly { id: string; subject: string; before: string; after: string }[]
  allowed: readonly Choice[]
  initial?: Choice
  batch?: boolean
  separate?: string
  blocked?: string
  manual?: { label: string; open: () => void }
}
type Decision = { id: string; choice: Choice; values: { id: string; value: string }[] }
type Props = {
  batch?: Record<'scope' | 'excluded' | 'preview' | 'cancel' | 'submit', string>
  groups: readonly Group[]
  labels: Record<Choice | 'filter' | 'pending' | 'submit' | 'change' | 'keep' | 'accept', string>
  onSubmit: (decisions: Decision[]) => void
}

/** Mount with a new key for each review round. Groups are independently applicable. */
export function LinkedComparison({ groups, labels, batch, onSubmit }: Props) {
  const [filter, setFilter] = useState('')
  const [choices, setChoices] = useState(new Map<string, Choice>())
  const [trial, setTrial] = useState<string[]>()
  const matches = (item: Group['items'][number]) => item.subject.includes(filter.trim())
  const name = (group: Group) => group.items.map(item => item.subject).join('、')
  const eligible = groups.filter(group => group.batch && !group.separate && !group.blocked &&
    group.allowed.includes('after') && group.items.length &&
    (trial ? trial.includes(group.id) : group.items.some(matches)))
  const excluded = groups.filter(group => !eligible.includes(group))
  const decisions: Decision[] = []
  const sections = groups.map(group => {
    const scope = name(group)
    const choice = trial ? (eligible.includes(group) ? 'after' : undefined)
      : group.blocked ? undefined : choices.get(group.id) ?? (group.separate ? undefined : group.initial)
    const decision = choice && group.allowed.includes(choice) ? {
      id: group.id, choice,
      values: group.items.map(item => ({ id: item.id, value: item[choice] })),
    } : undefined
    if (decision) decisions.push(decision)
    const visible = group.items.filter(matches)
    return <section key={group.id} aria-label={scope}>
      <p>{scope} · {decision ? labels[decision.choice === 'before' ? 'keep' : 'accept'] : group.blocked || group.separate || labels.pending}</p>
      {visible.length > 0 && <>
        <ListComparison scope={scope} beforeLabel={labels.before} afterLabel={labels.after}
          groups={visible.map(item => ({
            ...item, change: labels.change,
            before: [{ location: item.subject, content: item.before }],
            after: [{ location: item.subject, content: item.after }],
          }))} />
        {!trial && <Space wrap>{!group.blocked && group.allowed.map(action =>
          <Button key={action} aria-pressed={choice === action}
            onClick={() => setChoices(new Map(choices).set(group.id, action))}>
            {labels[action === 'before' ? 'keep' : 'accept']}
          </Button>)}
          {group.manual && <Button onClick={group.manual.open}>{group.manual.label}</Button>}
        </Space>}
      </>}
      {decision?.values.map((entry, index) =>
        <p key={entry.id} style={{ whiteSpace: 'pre-wrap' }}>{group.items[index].subject} · {entry.value}</p>)}
    </section>
  })
  return <div style={{ overflowWrap: 'anywhere' }}>
    <label>{labels.filter}<Input value={filter} onChange={event => setFilter(event.target.value)} /></label>
    <p role="status">{decisions.length} / {groups.length}</p>
    {batch && <>
      <p>{batch.scope} {eligible.length} · {eligible.map(name).join(' / ')}</p>
      <p>{batch.excluded} {excluded.length} · {excluded.map(name).join(' / ')}</p>
      {trial ? <Button onClick={() => setTrial(undefined)}>{batch.cancel}</Button>
        : <Button disabled={!eligible.length} onClick={() => setTrial(eligible.map(group => group.id))}>
          {batch.preview}
        </Button>}
    </>}
    {sections}
    <Button disabled={!decisions.length} onClick={() => onSubmit(decisions)}>{trial && batch ? batch.submit : labels.submit}</Button>
  </div>
}
