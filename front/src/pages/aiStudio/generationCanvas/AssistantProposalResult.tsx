import { useState } from 'react'
import type { ReactNode } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantEditGroup, CanvasAssistantExchange, CanvasDocument } from '../../../services/generated'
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
export function AssistantProposalResult({ turn, undone, document, keepCurrent, children, linkedTurns = [], showResult = true }: {
  turn: CanvasAssistantExchange
  undone: string[]
  document: CanvasDocument
  keepCurrent?: (groupId: string, decisionId: string) => Promise<boolean>
  children: ReactNode
  linkedTurns?: CanvasAssistantExchange[]
  showResult?: boolean
}) {
  const uiText = useUiText()
  const { proposal, approval_audit: audit } = turn
  if (!proposal) return null

  const groups = proposal.groups?.length ? proposal.groups : [{ id: '', state: proposal.state, edits: [proposal] }]
  const outcomes = new Map<string, Set<string>>()
  const audits = [...(audit ?? [])].reverse()
  const conflicts = writeConflicts(audit ?? [])
  const legacyDecision = !proposal.groups?.length && audits.find(entry => entry.outcome !== 'manual_required')
  const isPending = !legacyDecision && groups.some(group => groupIsPending(group, audit))
  if (showResult) {
    collectOutcomes(turn, groups, audits, conflicts, undone, outcomes, linkedTurns.length > 0)
    for (const [index, version] of linkedTurns.entries()) {
      if (!version.proposal?.groups) continue
      const evidence = [...(version.approval_audit ?? [])].reverse()
      collectOutcomes(version, version.proposal.groups, evidence, writeConflicts(evidence), undone, outcomes,
        index < linkedTurns.length - 1)
    }
  }

  const segments = [
    ['applied', '已写入 {{count}} 张'],
    ['conflict', '{{count}} 张待处理冲突'],
    ['kept_current', '{{count}} 张保留画布当前值'],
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
    {(isPending || !showResult) && children}
    {showResult && (segments.length > 0 || !isPending && !linkedTurns.some(version => version.proposal?.state === 'pending')) && <div className="canvas-assistant-proposal-result" role="status"
      aria-label={uiText('画布执行结果')}>
      <p>{segments.join(' · ') || uiText('助手已停止')}</p>
      <details className="canvas-assistant-evidence">
        <summary>{uiText('查看详情')}</summary>
        {!isPending && children}
        {[turn, ...linkedTurns].flatMap(version => version.approval_audit?.map((entry, index) =>
          <ApprovalAuditDetail key={version.request_id + ':' + index} entry={entry} />) ?? [])}
      </details>
    </div>}
    {keepCurrent && <AssistantWriteConflicts turn={turn} document={document}
      conflicts={[...conflicts.values()].filter(entry => !entry.kept_current && entry.decision_id)}
      keepCurrent={keepCurrent} />}
  </>
}

function writeConflicts(audit: CanvasAssistantApprovalAudit[]) {
  const conflicts = new Map<string, CanvasAssistantApprovalAudit>()
  for (const entry of audit) {
    const groupId = entry.group_ids?.[0]
    if (entry.outcome === 'conflict' && groupId && (entry.kept_current || !conflicts.has(groupId))) {
      conflicts.set(groupId, entry)
    }
  }
  return conflicts
}

function collectOutcomes(turn: CanvasAssistantExchange, groups: Pick<CanvasAssistantEditGroup, 'id' | 'state' | 'edits'>[],
  audits: CanvasAssistantApprovalAudit[], conflicts: Map<string, CanvasAssistantApprovalAudit>,
  undone: string[], outcomes: Map<string, Set<string>>, hideSuperseded: boolean) {
  for (const group of groups) {
    const entry = audits.find(item => item.outcome !== 'manual_required'
      && (item.group_ids?.includes(group.id) || !turn.proposal?.groups?.length))
    const fallback = { applied: 'applied', rejected: 'rejected', superseded: 'superseded', pending: 'pending' } as const
    const conflict = conflicts.get(group.id)
    const outcome = group.state === 'applied' && undone.includes(turn.request_id + ':' + group.id)
      ? 'undone' : conflict?.kept_current ? 'kept_current' : entry?.outcome ?? fallback[group.state ?? 'pending']
    if (outcome === 'pending' || (hideSuperseded && outcome === 'superseded')) continue
    const cards = outcomes.get(outcome) ?? new Set<string>()
    for (const item of conflict?.conflicts?.length ? conflict.conflicts : group.edits) cards.add(item.card_id)
    outcomes.set(outcome, cards)
  }
}

function ApprovalAuditDetail({ entry }: { entry: CanvasAssistantApprovalAudit }) {
  const uiText = useUiText()
  return <div>
    <small>{uiText(entry.mode === 'automatic' ? '自动审批明确请求' : '人工审批')} · {uiText(outcomeLabels[entry.outcome])}</small>
    {entry.kept_current && <p>{uiText('已保留画布当前值')}</p>}
    {entry.review && <details><summary>{uiText('独立审批复核')}</summary>
      <p>{entry.review.reason}</p>
      <small>{[entry.review.policy, entry.review.reviewer_model_id, entry.group_ids?.join('、')].filter(Boolean).join(' · ')}</small>
    </details>}
  </div>
}


function AssistantWriteConflicts({ turn, document, conflicts, keepCurrent }: {
  turn: CanvasAssistantExchange
  document: CanvasDocument
  conflicts: CanvasAssistantApprovalAudit[]
  keepCurrent: (groupId: string, decisionId: string) => Promise<boolean>
}) {
  const uiText = useUiText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  if (!conflicts.length) return null

  async function keep(groupId: string, decisionId: string) {
    setBusy(true)
    setError(false)
    try {
      setError(!await keepCurrent(groupId, decisionId))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <WorkbenchChatDecision title={uiText('处理写入冲突')} meta={uiText('{{count}} 组待处理', { count: conflicts.length })}>
    <div className="canvas-assistant-conflicts">
      {conflicts.map(entry => {
        const [groupId] = entry.group_ids ?? []
        if (!groupId || !entry.decision_id) return null
        const decisionId = entry.decision_id
        const group = turn.proposal?.groups?.find(item => item.id === groupId)
        const multipleEdits = (group?.edits.length ?? 0) > 1
        return <section key={groupId}>
          <strong>{group?.title}</strong>
          {entry.conflicts?.map((conflict, index) => {
            const edit = group?.edits.find(item => item.card_id === conflict.card_id
              && JSON.stringify(item.target) === JSON.stringify(conflict.target))
            const card = document.cards?.find(item => item.id === conflict.card_id)
            const name = document.display_titles?.['card:' + conflict.card_id] || (card && 'name' in card && card.name)
              || edit?.card_name || group?.edits.find(item => item.card_id === conflict.card_id)?.card_name || conflict.card_id
            const removed = !card && conflict.target.kind !== 'add_canvas_card'
            return <dl key={index}>
              <dt className="canvas-assistant-conflict-card-name">{name}</dt>
              <dd><small>{uiText('原值')}</small><span>{conflict.original ?? edit?.before ?? '—'}</span></dd>
              <dd><small>{uiText('画布当前值')}</small><span>{removed ? uiText('已删除') : conflict.current ?? '—'}</span></dd>
              <dd><small>{uiText('建议值')}</small><span>{conflict.suggested ?? edit?.after ?? '—'}</span></dd>
            </dl>
          })}
          {multipleEdits && <p>{uiText('保留当前值将结束整个改动组的处理。')}</p>}
          <WorkbenchButton variant="quiet" disabled={busy} onClick={() => void keep(groupId, decisionId)}>
            {uiText('保留当前值')}
          </WorkbenchButton>
        </section>
      })}
      {error && <p role="alert">{uiText('未能处理写入冲突，请重试。')}</p>}
    </div>
  </WorkbenchChatDecision>
}
