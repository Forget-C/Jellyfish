import { TextComparison } from './TextComparison'

type Entry = { location: string; content: string }
type Props = {
  navigate?: boolean
  compact?: boolean
  scope: string
  beforeLabel: string
  afterLabel: string
  groups: readonly {
    id: string
    subject: string
    change: string
    before: readonly Entry[]
    after: readonly Entry[]
  }[]
}

function describe(entries: readonly Entry[]) {
  return entries.map(entry => entry.location + '\n' + entry.content).join('\n\n')
}

/** Business supplies stable groups and localized change labels. Unmatched sets stay unpaired. */
export function ListComparison({ navigate, compact, scope, beforeLabel, afterLabel, groups }: Props) {
  return <div style={{ overflowWrap: 'anywhere' }}>
    <p>{scope}</p>
    {groups.map(group => <TextComparison navigate={navigate} compact={compact} key={group.id} subject={group.subject}
      title={group.change} beforeLabel={beforeLabel} afterLabel={afterLabel}
      state={{ before: describe(group.before), after: describe(group.after) }} />)}
  </div>
}
