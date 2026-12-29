import type { CanvasAssistantConfirmationOutcome } from '../../../services/generated'
import { useUiText } from '../../../uiText'

const labels = {
  applied: '已写入 {{count}} 张',
  rejected: '已拒绝 {{count}} 张',
  retained: '{{count}} 张保留画布当前值',
  already_satisfied: '{{count}} 张当前已符合建议',
  pending_confirmation: '{{count}} 张需要重新确认',
  failed: '{{count}} 张执行失败',
  processing: '{{count}} 张正在处理',
  undone: '{{count}} 张曾写入，后已撤销',
} as const

export function AssistantConfirmationResult({ outcomes, undone, approvedGroups }: {
  approvedGroups: ReadonlySet<string>
  outcomes: CanvasAssistantConfirmationOutcome[]
  undone: string[]
}) {
  const uiText = useUiText()
  const counts = new Map<keyof typeof labels, Set<string>>()
  const rows = outcomes.map(outcome => {
    const status = outcome.status === 'applied' && undone.includes(outcome.source_id + ':' + outcome.group_id)
      ? 'undone' : outcome.status
    return { ...outcome, status } as const
  })
  for (const { status, card_ids } of rows) {
    const cards = counts.get(status) ?? new Set<string>()
    for (const id of card_ids) cards.add(id)
    counts.set(status, cards)
  }
  const approved = rows.filter(row => approvedGroups.has(row.source_id + ':' + row.group_id)).length
  return <div role="status" aria-label={uiText('画布执行结果')}>
    {approved > 0 && <small>{uiText('原提案已批准 {{count}} 组', { count: approved })}</small>}
    <p>{Array.from(counts, ([status, cards]) => uiText(labels[status], { count: cards.size })).join(' · ')}</p>
    <details className="canvas-assistant-evidence">
      <summary>{uiText('查看详情')}</summary>
      <ul>{rows.map(outcome => <li key={JSON.stringify([outcome.source_id, outcome.group_id])}>
        {uiText(outcome.title)} · {uiText(labels[outcome.status], { count: outcome.card_ids.length })}
        {outcome.reason && outcome.status !== 'undone' && <> · {uiText(outcome.reason)}</>}
      </li>)}</ul>
    </details>
  </div>
}
