import { type Ref, useState } from 'react'
import { Button, Input, Space } from 'antd'
import { ListComparison } from './ListComparison'

type Choice = 'before' | 'after' | 'custom' | 'clear'
type Group = {
  id: string
  items: readonly { id: string; subject: string; before: string; after: string }[]
  allowed: readonly Choice[]
  initial?: Choice
  batch?: boolean
  separate?: string
  blocked?: string
  note?: string
  manual?: { label: string; open: () => void }
}
type Decision = { id: string; choice: Choice; values: { id: string; value: string }[] }
type Props = {
  navigate?: boolean
  submitRef?: Ref<HTMLButtonElement>
  bulk?: {
    scope: string; excluded: string; keep: string; accept: string; reverse: string; compact: string; reset: string
    filtered: string
    saved?: Map<string, Map<string, string>>
    onDrafts: (value: Map<string, Map<string, string>>) => void
  }
  batch?: Record<'scope' | 'excluded' | 'preview' | 'cancel' | 'submit', string>
  groups: readonly Group[]
  labels: { clear?: string } & Record<Exclude<Choice, 'clear'> | 'filter' | 'pending' | 'submit' | 'change' | 'keep' | 'accept', string>
  deferLabel?: string
  processing?: boolean
  feedback?: string
  onSubmit: (submission: {
    intent: 'submit' | 'batch'
    targets: string[]
    decisions: Decision[]
  }) => void
}

/** 每轮核对使用新 key。目标为已决定的完整组，业务控制提交锁与反馈，失败后保留输入。 */
export function LinkedComparison({ submitRef, navigate, groups, labels, batch, bulk, deferLabel, processing, feedback, onSubmit }: Props) {
  const [filter, setFilter] = useState('')
  const [choices, setChoices] = useState(new Map<string, Choice>())
  const [drafts, setDrafts] = useState(() => bulk?.saved ?? new Map<string, Map<string, string>>())
  const actionLabel = (action: Choice) => labels[action === 'before' ? 'keep' : action === 'after' ? 'accept' : action]
  const [trial, setTrial] = useState<string[]>()
  const matches = (item: Group['items'][number]) => item.subject.includes(filter.trim())
  const name = (group: Group) => group.items.map(item => item.subject).join('、')
  const eligible = groups.filter(group => group.batch && !group.separate && !group.blocked &&
    group.allowed.includes('after') && group.items.length &&
    (trial ? trial.includes(group.id) : group.items.some(matches)))
  const excluded = groups.filter(group => !eligible.includes(group))
  const decisions: Decision[] = []
  const [reverse, setReverse] = useState(false)
  const [compact, setCompact] = useState(false)
  const selectable = eligible.filter(group => group.allowed.includes('before') &&
    !['custom', 'clear'].includes(choices.get(group.id) ?? group.initial ?? ''))
  const omitted = groups.filter(group => !selectable.includes(group))
  function selectVisible(choice: 'before' | 'after') {
    const next = new Map(choices)
    for (const group of selectable) next.set(group.id, choice)
    setChoices(next)
  }
  const sections = (reverse ? [...groups].reverse() : groups).map(group => {
    const scope = name(group)
    const choice = trial ? (eligible.includes(group) ? 'after' : undefined)
      : group.blocked ? undefined : choices.get(group.id) ?? (group.separate ? undefined : group.initial)
    const decision = choice && group.allowed.includes(choice) ? {
      id: group.id, choice,
      values: group.items.map(item => ({ id: item.id, value: choice === 'clear' ? '' : choice === 'custom'
        ? drafts.get(group.id)?.get(item.id) ?? item.after : item[choice] })),
    } : undefined
    if (decision) decisions.push(decision)
    const visible = group.items.filter(matches)
    return <section key={group.id} aria-label={scope}>
      <p>{scope} · {decision ? actionLabel(decision.choice) : group.blocked || group.separate || labels.pending}</p>
      {visible.length > 0 && <>
        {group.note && <p>{group.note}</p>}
        <ListComparison navigate={navigate} compact={compact} scope={scope} beforeLabel={labels.before} afterLabel={labels.after}
          groups={visible.map(item => ({
            ...item, change: labels.change,
            before: [{ location: item.subject, content: item.before }],
            after: [{ location: item.subject, content: item.after }],
          }))} />
        {!trial && <Space wrap>{!group.blocked && group.allowed.map(action =>
          <Button disabled={processing} key={action} aria-pressed={choice === action}
            onClick={() => setChoices(new Map(choices).set(group.id, action))}>
            {actionLabel(action)}
          </Button>)}
          {deferLabel && decision && <Button disabled={processing} onClick={() => {
            const next = new Map(choices)
            next.delete(group.id)
            setChoices(next)
          }}>{deferLabel}</Button>}
          {group.manual && <Button disabled={processing} onClick={group.manual.open}>{group.manual.label}</Button>}
        </Space>}
      </>}
      {decision?.values.map((entry, index) => decision.choice === 'custom' ?
        <label key={entry.id}>{labels.custom}{group.items[index].subject}
          <Input.TextArea disabled={processing} value={entry.value} onChange={event => {
            const values = new Map(drafts.get(group.id)).set(entry.id, event.target.value)
            const next = new Map(drafts).set(group.id, values)
            setDrafts(next)
            bulk?.onDrafts(next)
          }} />
        </label> :
        <p key={entry.id} style={{ whiteSpace: 'pre-wrap' }}>{group.items[index].subject} · {entry.value}</p>)}
    </section>
  })
  return <div style={{ overflowWrap: 'anywhere' }}>
    <label>{labels.filter}<Input value={filter} onChange={event => setFilter(event.target.value)} /></label>
    <p role="status">{decisions.length} / {groups.length}</p>
    {bulk && <>
      <p>{bulk.scope} {selectable.length} · {selectable.map(name).join(' / ')}</p>
      <p>{bulk.excluded} {omitted.length} · {omitted.map(group => {
        const reason = !group.items.some(matches) ? bulk.filtered : group.blocked || group.separate ||
          (!group.allowed.includes('after') ? group.note : actionLabel(choices.get(group.id) ?? group.initial ?? 'before'))
        return name(group) + '（' + reason + '）'
      }).join(' / ')}</p>
      <Space wrap>
        <Button disabled={processing || !selectable.length} onClick={() => selectVisible('before')}>{bulk.keep}</Button>
        <Button disabled={processing || !selectable.length} onClick={() => selectVisible('after')}>{bulk.accept}</Button>
        <Button aria-pressed={reverse} onClick={() => setReverse(!reverse)}>{bulk.reverse}</Button>
        <Button aria-pressed={compact} onClick={() => setCompact(!compact)}>{bulk.compact}</Button>
        <Button disabled={!filter} onClick={() => setFilter('')}>{bulk.reset}</Button>
      </Space>
    </>}
    {batch && <>
      <p>{batch.scope} {eligible.length} · {eligible.map(name).join(' / ')}</p>
      <p>{batch.excluded} {excluded.length} · {excluded.map(name).join(' / ')}</p>
      {trial ? <Button disabled={processing} onClick={() => setTrial(undefined)}>{batch.cancel}</Button>
        : <Button disabled={processing || !eligible.length} onClick={() => setTrial(eligible.map(group => group.id))}>
          {batch.preview}
        </Button>}
    </>}
    {sections}
    <p role="status">{feedback}</p>
    <Button ref={submitRef} disabled={processing || !decisions.length} onClick={() => onSubmit({
      intent: trial ? 'batch' : 'submit', targets: decisions.map(item => item.id), decisions,
    })}>{trial && batch ? batch.submit : labels.submit}</Button>
  </div>
}
