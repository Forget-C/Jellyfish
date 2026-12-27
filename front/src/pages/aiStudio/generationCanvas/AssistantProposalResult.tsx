import { TextComparison } from '../../../components/TextComparison'
import { reviewKey } from './assistantConfirmationDraft'
import type { ReactNode } from 'react'
import type { WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantConfirmationIssue, CanvasAssistantEditGroup, CanvasAssistantExchange, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { groupIsPending } from './AssistantProposal'
import { AssistantWriteConflicts, type ConflictBatchSelection, type ConflictReviewScope, type WriteConflict } from './AssistantWriteConflicts'
import type { ConfirmationFeedbackState, SubmitConfirmationFeedback } from './AssistantConfirmationOptions'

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
export function AssistantProposalResult({ turn, undone, document, cardTitles, conflictPlacement, onConflictBatchReady, onConflictReviewScopeChange, retryBlockedReason, failures, children, linkedTurns = [], showResult = true, hasConfirmationBubble, versionDetails, onFeedback, feedbackState }: {
  turn: CanvasAssistantExchange
  undone: string[]
  document: CanvasDocument
  cardTitles: Readonly<Record<string, string>>
  conflictPlacement: WorkbenchChatDecisionPlacement
  onConflictBatchReady?: (selection: ConflictBatchSelection) => void
  onConflictReviewScopeChange?: (scope?: ConflictReviewScope) => void
  retryBlockedReason?: string
  failures?: CanvasAssistantConfirmationIssue[]
  children: ReactNode
  linkedTurns?: CanvasAssistantExchange[]
  showResult?: boolean
  hasConfirmationBubble?: boolean
  versionDetails: (version: CanvasAssistantExchange) => ReactNode
  onFeedback?: SubmitConfirmationFeedback
  feedbackState?: ConfirmationFeedbackState
}) {
  const uiText = useUiText()
  const { proposal, approval_audit: audit } = turn
  if (!proposal) return null

  const groups = proposal.groups?.length ? proposal.groups : [{ id: '', title: proposal.card_name, state: proposal.state, edits: [proposal], review_cards: [proposal.card_id] }]
  const change = groups.length === 1 && groups[0].edits.length === 1 ? groups[0].edits[0] : undefined
  if (proposal.state === 'superseded' && change?.target.kind === 'model_prompt_segment' &&
    !change.prompt_preview && turn.proposal_issues?.length && !audit?.length) {
    const card = document.cards?.find(item => item.id === change.card_id)
    const parts = card && 'prompt' in card && card.prompt?.segments
    const text = parts && parts.length === 1 && parts[0].kind === 'text' ? parts[0].text : undefined
    return <section>
      <strong>{uiText('候选已过期，请重新核对')}</strong>
      <dl><dt>{uiText('发起时正文')}</dt><dd>{change.before || '—'}</dd></dl>
      <TextComparison navigate title={uiText('正文差异')} beforeLabel={uiText('当前正文')}
        afterLabel={uiText('候选正文')} state={{ before: text ?? '—', after: change.after }} />
    </section>
  }
  const outcomes = new Map<string, Set<string>>()
  const audits = [...(audit ?? [])].reverse()
  const legacyDecision = !proposal.groups?.length && audits.find(entry => entry.outcome !== 'manual_required')
  const isPending = !legacyDecision && groups.some(group => groupIsPending(group, audit))
  const retries = new Map<string, CanvasAssistantExchange>()
  for (const version of linkedTurns) {
    const reference = version.conflict_retry
    const outcomes = version.approval_audit?.map(entry => entry.outcome) ?? []
    if (!reference || version.stopped || outcomes.some(outcome => ['rejected', 'failed', 'blocked'].includes(outcome))
      || (version.proposal?.state === 'superseded' && !outcomes.includes('conflict'))) continue
    retries.set(conflictIdentity(reference.source_id, reference.group_id, reference.decision_id), version)
  }
  const awaitingReapproval = linkedTurns.some(version => version.conflict_retry && !version.stopped
    && version.proposal?.groups?.some(group => groupIsPending(group, version.approval_audit)))
  const pendingConflicts: WriteConflict[] = []
  const cardOrder = new Set<string>()
  const conflictCardIds = new Set<string>()
  if (showResult) {
    for (const [index, version] of [turn, ...linkedTurns].entries()) {
      const versionGroups = version.request_id === turn.request_id ? groups : version.proposal?.groups ?? []
      const evidence = [...(version.approval_audit ?? [])].reverse()
      const versionConflicts = writeConflicts(evidence)
      const superseded = index < linkedTurns.length
      collectOutcomes(version, versionGroups, evidence, versionConflicts, undone, outcomes, superseded, retries)
      for (const group of versionGroups) {
        for (const id of group.review_cards) cardOrder.add(id)
        for (const { card_id } of group.edits) cardOrder.add(card_id)
        const entry = versionConflicts.get(group.id)
        if (!entry?.decision_id || !entry.conflicts?.length) continue
        for (const { card_id } of entry.conflicts) {
          cardOrder.add(card_id)
          conflictCardIds.add(card_id)
        }
        for (const id of group.review_cards) conflictCardIds.add(id)
        if (entry.kept_current || entry.already_satisfied || entry.abandoned) continue

        const sourceId = version.request_id
        const decisionId = entry.decision_id
        const identity = conflictIdentity(sourceId, group.id, decisionId)
        const retry = retries.get(identity)
        const needsApproval = retry?.proposal?.groups?.some(item => groupIsPending(item, retry.approval_audit))
        const retryAudit = retry?.approval_audit ?? []
        const writing = retryAudit[retryAudit.length - 1]?.outcome === 'approved'
        if (retry && !needsApproval && !writing) continue
        pendingConflicts.push({
          identity, sourceId, decisionId, groupId: group.id, fields: entry.conflicts, group,
          context: version.context,
          failureReason: failures?.slice().reverse().find(issue => issue.source_id === sourceId && issue.group_id === group.id
            && issue.decision_id === decisionId)?.reason,
          waiting: retry ? { requestId: retry.request_id, writing,
            pendingGroup: retry.proposal?.groups?.find(item => item.id === group.id) } : undefined,
        })
      }
    }
  }

  const segments = [
    ['applied', '已写入 {{count}} 张'],
    ['conflict', '{{count}} 张待处理冲突'],
    ['kept_current', '{{count}} 张保留画布当前值'],
    ['already_satisfied', '{{count}} 张当前已符合建议'],
    ['abandoned', '{{count}} 张已放弃，保留画布当前值'],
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
  if (awaitingReapproval) segments.push(uiText('写入冲突待重新批准'))
  if (!segments.length && audit?.some(item => item.outcome === 'manual_required')) segments.push(uiText('等待人工审批'))

  return <>
    {isPending && children}
    {showResult && (segments.length > 0 || !isPending && !linkedTurns.some(version => version.proposal?.state === 'pending')) &&
      <div className="canvas-assistant-proposal-result" role={hasConfirmationBubble ? undefined : 'status'}
        aria-label={hasConfirmationBubble ? undefined : uiText('画布执行结果')}>
      {!hasConfirmationBubble && <p>{segments.join(' · ') || uiText('助手已停止')}</p>}
      <details className="canvas-assistant-evidence">
        <summary>{uiText(hasConfirmationBubble ? '查看原提案和回执' : '查看详情')}</summary>
        {!isPending && children}
        {[turn, ...linkedTurns].filter(version => version.approval_audit?.length).map(version =>
          <div key={version.request_id}>
            {version.request_id !== turn.request_id && versionDetails(version)}
            {version.approval_audit?.map((entry, index) => <ApprovalAuditDetail key={index} entry={entry} />)}
          </div>)}

      </details>
    </div>}
    {showResult && onConflictBatchReady && pendingConflicts.some(group => !group.waiting) &&
      <AssistantWriteConflicts document={document} cardTitles={cardTitles}
      placement={conflictPlacement}
      storageKey={reviewKey(document.project_id || '', document.id, 'conflict', turn.request_id)}
      conflicts={pendingConflicts} cardOrder={[...cardOrder].filter(id => conflictCardIds.has(id))}
      onBatchReady={onConflictBatchReady}
      onFeedback={onFeedback} feedbackState={feedbackState}
      onReviewScopeChange={onConflictReviewScopeChange} retryBlockedReason={retryBlockedReason} />}
  </>
}

function conflictIdentity(sourceId: string, groupId: string, decisionId?: string | null) {
  return JSON.stringify([sourceId, groupId, decisionId])
}

function writeConflicts(audit: CanvasAssistantApprovalAudit[]) {
  const conflicts = new Map<string, CanvasAssistantApprovalAudit>()
  for (const entry of audit) {
    const groupId = entry.group_ids?.[0]
    if (entry.outcome === 'conflict' && groupId && (entry.kept_current || entry.already_satisfied || entry.abandoned || !conflicts.has(groupId))) {
      conflicts.set(groupId, entry)
    }
  }
  return conflicts
}

function collectOutcomes(turn: CanvasAssistantExchange, groups: Pick<CanvasAssistantEditGroup, 'id' | 'state' | 'edits'>[],
  audits: CanvasAssistantApprovalAudit[], conflicts: Map<string, CanvasAssistantApprovalAudit>,
  undone: string[], outcomes: Map<string, Set<string>>, hideSuperseded: boolean, retries: Map<string, CanvasAssistantExchange>) {
  for (const group of groups) {
    const entry = audits.find(item => item.outcome !== 'manual_required'
      && (item.group_ids?.includes(group.id) || !turn.proposal?.groups?.length))
    const fallback = { applied: 'applied', rejected: 'rejected', superseded: 'superseded', pending: 'pending' } as const
    const conflict = conflicts.get(group.id)
    const outcome = group.state === 'applied' && undone.includes(turn.request_id + ':' + group.id)
      ? 'undone' : conflict?.abandoned ? 'abandoned' : conflict?.already_satisfied ? 'already_satisfied' : conflict?.kept_current ? 'kept_current'
        : entry?.outcome ?? fallback[group.state ?? 'pending']
    if (outcome === 'pending' || (hideSuperseded && outcome === 'superseded')) continue
    if (outcome === 'conflict' && retries.has(conflictIdentity(turn.request_id, group.id, conflict?.decision_id))) continue
    if (turn.conflict_retry && ['rejected', 'failed', 'blocked', 'superseded'].includes(outcome)) continue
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
    {entry.already_satisfied && <p>{uiText('当前已符合建议')}</p>}
    {entry.abandoned && <p>{uiText('已放弃，保留画布当前值')}</p>}
    {entry.review && <details><summary>{uiText('独立审批复核')}</summary>
      <p>{entry.review.reason}</p>
      <small>{[entry.review.policy, entry.review.reviewer_model_id, entry.group_ids?.join('、')].filter(Boolean).join(' · ')}</small>
    </details>}
  </div>
}
