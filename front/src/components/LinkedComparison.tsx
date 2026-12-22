import { useState } from 'react'
import { Button, Input, Space } from 'antd'
import { ListComparison } from './ListComparison'

type Choice = 'before' | 'after'
type Group = {
  id: string
  items: readonly { id: string; subject: string; before: string; after: string }[]
  allowed: readonly Choice[]
  blocked?: string
  manual?: { label: string; open: () => void }
}
type Decision = { id: string; choice: Choice; values: { id: string; value: string }[] }
type Props = {
  groups: readonly Group[]
  labels: Record<Choice | 'filter' | 'pending' | 'submit' | 'change' | 'keep' | 'accept', string>
  onSubmit: (decisions: Decision[]) => void
}

/** Mount with a new key for each review round. Groups are independently applicable. */
export function LinkedComparison({ groups, labels, onSubmit }: Props) {
  const [filter, setFilter] = useState('')
  const [choices, setChoices] = useState(new Map<string, Choice>())
  const decisions: Decision[] = []
  const sections = groups.map(group => {
    const scope = group.items.map(item => item.subject).join('、')
    const choice = group.blocked ? undefined : choices.get(group.id)
    const decision = choice && group.allowed.includes(choice) ? {
      id: group.id, choice,
      values: group.items.map(item => ({ id: item.id, value: item[choice] })),
    } : undefined
    if (decision) decisions.push(decision)
    const visible = group.items.filter(item => item.subject.includes(filter.trim()))
    return <section key={group.id} aria-label={scope}>
      <p>{scope} · {decision ? labels[decision.choice === 'before' ? 'keep' : 'accept'] : group.blocked || labels.pending}</p>
      {visible.length > 0 && <>
        <ListComparison scope={scope} beforeLabel={labels.before} afterLabel={labels.after}
          groups={visible.map(item => ({
            ...item, change: labels.change,
            before: [{ location: item.subject, content: item.before }],
            after: [{ location: item.subject, content: item.after }],
          }))} />
        <Space wrap>{!group.blocked && group.allowed.map(action =>
          <Button key={action} aria-pressed={choice === action}
            onClick={() => setChoices(new Map(choices).set(group.id, action))}>
            {labels[action === 'before' ? 'keep' : 'accept']}
          </Button>)}
          {group.manual && <Button onClick={group.manual.open}>{group.manual.label}</Button>}
        </Space>
      </>}
      {decision?.values.map((entry, index) =>
        <p key={entry.id} style={{ whiteSpace: 'pre-wrap' }}>{group.items[index].subject} · {entry.value}</p>)}
    </section>
  })
  return <div style={{ overflowWrap: 'anywhere' }}>
    <label>{labels.filter}<Input value={filter} onChange={event => setFilter(event.target.value)} /></label>
    <p role="status">{decisions.length} / {groups.length}</p>
    {sections}
    <Button disabled={!decisions.length} onClick={() => onSubmit(decisions)}>{labels.submit}</Button>
  </div>
}
