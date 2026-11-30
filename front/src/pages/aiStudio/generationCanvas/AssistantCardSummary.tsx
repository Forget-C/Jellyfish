import { useUiText } from '../../../uiText'

export function AssistantCardSummary({ names, showSingleCount = true }: {
  names: readonly string[]
  showSingleCount?: boolean
}) {
  const uiText = useUiText()
  const counts = new Map<string, number>()
  let remaining = 0
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
    remaining++
  }
  const visible = Array.from(counts).slice(0, 2)
  for (const [, count] of visible) remaining -= count

  return <div className="canvas-assistant-card-summary">
    {visible.map(([name, count]) => <small key={name}>
      <span title={uiText(name)}>{uiText(name)}</span>{(showSingleCount || count > 1) && ' × ' + count}
    </small>)}
    {remaining > 0 && <small>{uiText('其余 {{count}} 张', { count: remaining })}</small>}
  </div>
}
