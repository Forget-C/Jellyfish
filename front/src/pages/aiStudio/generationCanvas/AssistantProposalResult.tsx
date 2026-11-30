import type { ReactNode } from 'react'
import type { CanvasAssistantApprovalAudit, CanvasAssistantExchange } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { groupIsPending } from './AssistantProposal'

const outcomeLabels = {
  approved: '已批准，等待执行',
  applied: '已写入画布',
  rejected: '建议已拒绝',
  partial: '部分建议已写入',
  conflict: '与当前画布冲突',
  failed: '执行失败',
  blocked: '执行受阻',
  manual_required: '等待人工审批',
} as const

/** Keep the result anchored to the original proposal while decisions and receipts arrive. */
export function AssistantProposalResult({ turn, undone, children }: {
  turn: CanvasAssistantExchange
  undone: string[]
  children: ReactNode
}) {
  const uiText = useUiText()
  const { proposal, approval_audit: audit } = turn
  if (!proposal) return null

  const groups = proposal.groups?.length ? proposal.groups : [{ id: '', state: proposal.state, edits: [proposal] }]
  const outcomes = new Map<string, Set<string>>()
  const audits = [...(audit ?? [])].reverse()
  const legacyDecision = !proposal.groups?.length && audits.find(entry => entry.outcome !== 'manual_required')
  const isPending = !legacyDecision && groups.some(group => groupIsPending(group, audit))
  for (const group of groups) {
    const entry = audits.find(item => item.outcome !== 'manual_required'
      && (item.group_ids?.includes(group.id) || !proposal.groups?.length))
    const fallback = { applied: 'applied', rejected: 'rejected', superseded: 'superseded', pending: 'pending' } as const
    const outcome = group.state === 'applied' && undone.includes(turn.request_id + ':' + group.id)
      ? 'undone' : entry?.outcome ?? fallback[group.state ?? 'pending']
    if (outcome === 'pending') continue
    const cards = outcomes.get(outcome) ?? new Set<string>()
    for (const edit of group.edits) cards.add(edit.card_id)
    outcomes.set(outcome, cards)
  }

  const segments = [
    ['applied', '已写入 {{count}} 张'],
    ['conflict', '{{count}} 张待处理冲突'],
    ['rejected', '已拒绝 {{count}} 张'],
    ['undone', '{{count}} 张曾写入，后已撤销'],
    ['failed', '{{count}} 张执行失败'],
    ['blocked', '{{count}} 张执行受阻'],
    ['partial', '部分建议已写入'],
    ['approved', '已批准，正在写入'],
    ['superseded', '建议已被修订替代'],
  ].flatMap(([outcome, label]) => {
    const count = outcomes.get(outcome)?.size
    return count ? [uiText(label, { count })] : []
  })
  if (!segments.length && audit?.some(item => item.outcome === 'manual_required')) segments.push(uiText('等待人工审批'))

  return <>
    {isPending && children}
    {(segments.length > 0 || !isPending) && <div className="canvas-assistant-proposal-result" role="status"
      aria-label={uiText('画布执行结果')}>
      <p>{segments.join(' · ') || uiText('助手已停止')}</p>
      <details className="canvas-assistant-evidence">
        <summary>{uiText('查看详情')}</summary>
        {!isPending && children}
        {audit?.map((entry, index) => <ApprovalAuditDetail key={index} entry={entry} />)}
      </details>
    </div>}
  </>
}

function ApprovalAuditDetail({ entry }: { entry: CanvasAssistantApprovalAudit }) {
  const uiText = useUiText()
  return <div>
    <small>{uiText(entry.mode === 'automatic' ? '自动审批明确请求' : '人工审批')} · {uiText(outcomeLabels[entry.outcome])}</small>
    {entry.review && <details><summary>{uiText('独立审批复核')}</summary>
      <p>{entry.review.reason}</p>
      <small>{[entry.review.policy, entry.review.reviewer_model_id, entry.group_ids?.join('、')].filter(Boolean).join(' · ')}</small>
    </details>}
  </div>
}
