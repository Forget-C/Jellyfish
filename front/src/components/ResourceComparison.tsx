import type { ReactElement } from 'react'
import './TextComparison.css'

type Reference =
  | { removed: string }
  | { error: string; action?: ReactElement }
  | ({ id: string; name: string } & (
    | { unavailable: string; action?: ReactElement }
    | { preview: ReactElement }
  ))

type Props = {
  location: string
  beforeLabel: string
  afterLabel: string
  before: Reference
  after: Reference
}

function Target({ label, value }: { label: string; value: Reference }) {
  if ('removed' in value) return <div>{label}<p>{value.removed}</p></div>
  if ('error' in value) return <div>{label}<p role="alert">{value.error}</p>{value.action}</div>
  return <div key={value.id}>
    <p>{label} · {value.name} · {value.id}</p>
    {'preview' in value ? value.preview : <><p>{value.unavailable}</p>{value.action}</>}
  </div>
}

/** Callers supply localized reasons, permitted recovery actions and their existing read-only preview. */
export function ResourceComparison({ location, beforeLabel, afterLabel, before, after }: Props) {
  return <section aria-label={location} style={{ overflowWrap: 'anywhere' }}>
    <h3>{location}</h3>
    <div className="text-comparison">
      <Target label={beforeLabel} value={before} />
      <Target label={afterLabel} value={after} />
    </div>
  </section>
}
