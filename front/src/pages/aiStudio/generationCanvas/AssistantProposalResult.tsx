import { Input } from 'antd'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantEditGroup, CanvasAssistantExchange, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { groupIsPending } from './AssistantProposal'

type Retry = (sourceId: string, groupId: string, decisionId: string, cardId?: string, feedback?: string) => Promise<void>
type KeepCurrent = (sourceId: string, groupId: string, decisionId: string) => Promise<boolean>
type WriteConflict = { turn: CanvasAssistantExchange; entry: CanvasAssistantApprovalAudit }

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
export function AssistantProposalResult({ turn, undone, document, keepCurrent, retryConflict, children, linkedTurns = [], showResult = true, versionDetails }: {
  turn: CanvasAssistantExchange
  undone: string[]
  document: CanvasDocument
  keepCurrent?: KeepCurrent
  retryConflict?: Retry
  children: ReactNode
  linkedTurns?: CanvasAssistantExchange[]
  showResult?: boolean
  versionDetails: (version: CanvasAssistantExchange) => ReactNode
}) {
  const uiText = useUiText()
  const { proposal, approval_audit: audit } = turn
  if (!proposal) return null

  const groups = proposal.groups?.length ? proposal.groups : [{ id: '', state: proposal.state, edits: [proposal] }]
  const outcomes = new Map<string, Set<string>>()
  const audits = [...(audit ?? [])].reverse()
  const legacyDecision = !proposal.groups?.length && audits.find(entry => entry.outcome !== 'manual_required')
  const isPending = !legacyDecision && groups.some(group => groupIsPending(group, audit))
  const resolvedByRetry = new Set(linkedTurns.flatMap(version => {
    const reference = version.conflict_retry
    const outcomes = version.approval_audit?.map(entry => entry.outcome) ?? []
    if (!reference || version.stopped || outcomes.some(outcome => ['rejected', 'failed', 'blocked'].includes(outcome))
      || (version.proposal?.state === 'superseded' && !outcomes.includes('conflict'))) return []
    return [conflictIdentity(reference.source_id, reference.group_id, reference.decision_id)]
  }))
  const awaitingReapproval = linkedTurns.some(version => version.conflict_retry && !version.stopped
    && version.proposal?.groups?.some(group => groupIsPending(group, version.approval_audit)))
  const pendingConflicts: WriteConflict[] = []
  if (showResult) {
    for (const [index, version] of [turn, ...linkedTurns].entries()) {
      const versionGroups = version.request_id === turn.request_id ? groups : version.proposal?.groups ?? []
      const evidence = [...(version.approval_audit ?? [])].reverse()
      const versionConflicts = writeConflicts(evidence)
      const superseded = index < linkedTurns.length
      collectOutcomes(version, versionGroups, evidence, versionConflicts, undone, outcomes, superseded, resolvedByRetry)
      for (const [groupId, entry] of versionConflicts) {
        if (!entry.kept_current && entry.decision_id
            && !resolvedByRetry.has(conflictIdentity(version.request_id, groupId, entry.decision_id))) {
          pendingConflicts.push({ turn: version, entry })
        }
      }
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
  if (awaitingReapproval) segments.push(uiText('写入冲突待重新批准'))
  if (!segments.length && audit?.some(item => item.outcome === 'manual_required')) segments.push(uiText('等待人工审批'))

  return <>
    {isPending && children}
    {showResult && (segments.length > 0 || !isPending && !linkedTurns.some(version => version.proposal?.state === 'pending')) && <div className="canvas-assistant-proposal-result" role="status"
      aria-label={uiText('画布执行结果')}>
      <p>{segments.join(' · ') || uiText('助手已停止')}</p>
      <details className="canvas-assistant-evidence">
        <summary>{uiText('查看详情')}</summary>
        {!isPending && children}
        {[turn, ...linkedTurns].filter(version => version.approval_audit?.length).map(version =>
          <div key={version.request_id}>
            {version.request_id !== turn.request_id && versionDetails(version)}
            {version.approval_audit?.map((entry, index) => <ApprovalAuditDetail key={index} entry={entry} />)}
          </div>)}

      </details>
    </div>}
    {showResult && keepCurrent && <AssistantWriteConflicts document={document}
      conflicts={pendingConflicts} keepCurrent={keepCurrent} retryConflict={retryConflict} />}
  </>
}

function conflictIdentity(sourceId: string, groupId: string, decisionId?: string | null) {
  return JSON.stringify([sourceId, groupId, decisionId])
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
  undone: string[], outcomes: Map<string, Set<string>>, hideSuperseded: boolean, resolvedByRetry: Set<string>) {
  for (const group of groups) {
    const entry = audits.find(item => item.outcome !== 'manual_required'
      && (item.group_ids?.includes(group.id) || !turn.proposal?.groups?.length))
    const fallback = { applied: 'applied', rejected: 'rejected', superseded: 'superseded', pending: 'pending' } as const
    const conflict = conflicts.get(group.id)
    const outcome = group.state === 'applied' && undone.includes(turn.request_id + ':' + group.id)
      ? 'undone' : conflict?.kept_current ? 'kept_current' : entry?.outcome ?? fallback[group.state ?? 'pending']
    if (outcome === 'pending' || (hideSuperseded && outcome === 'superseded')) continue
    if (outcome === 'conflict' && resolvedByRetry.has(conflictIdentity(turn.request_id, group.id, conflict?.decision_id))) continue
    if (turn.conflict_retry && ['rejected', 'failed', 'blocked'].includes(outcome)) continue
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


function AssistantWriteConflicts({ document, conflicts, keepCurrent, retryConflict }: {
  document: CanvasDocument
  conflicts: WriteConflict[]
  keepCurrent: KeepCurrent
  retryConflict?: Retry
}) {
  const uiText = useUiText()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ key: string; text: string }>()
  const [error, setError] = useState(false)
  if (!conflicts.length) return null

  async function handle(operation: () => Promise<boolean | void>) {
    setBusy(true)
    setError(false)
    try {
      setError(await operation() === false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <WorkbenchChatDecision title={uiText('处理写入冲突')} meta={uiText('{{count}} 组待处理', { count: conflicts.length })}>
    <div className="canvas-assistant-conflicts">
      {conflicts.map(({ turn, entry }) => {
        const [groupId] = entry.group_ids ?? []
        if (!groupId || !entry.decision_id) return null
        const decisionId = entry.decision_id
        const group = turn.proposal?.groups?.find(item => item.id === groupId)
        const multipleEdits = (group?.edits.length ?? 0) > 1
        const key = conflictIdentity(turn.request_id, groupId, decisionId)
        return <section key={key}>
          <strong>{group?.title}</strong>
          {entry.conflicts?.map((conflict, index) => {
            const edit = group?.edits.find(item => item.card_id === conflict.card_id
              && JSON.stringify(item.target) === JSON.stringify(conflict.target))
            const card = document.cards?.find(item => item.id === conflict.card_id)
            const name = document.display_titles?.['card:' + conflict.card_id] || (card && 'name' in card && card.name)
              || edit?.card_name || group?.edits.find(item => item.card_id === conflict.card_id)?.card_name || conflict.card_id
            const removed = !card && conflict.target.kind !== 'add_canvas_card'
            return <div key={index} className="canvas-assistant-conflict-values">
              <strong>{name}</strong>
              <dl>
                <dt>{uiText('原值')}</dt><dd>{conflict.original ?? edit?.before ?? '—'}</dd>
                <dt>{uiText('画布当前值')}</dt><dd>{removed ? uiText('已删除') : conflict.current ?? '—'}</dd>
                <dt>{uiText('建议值')}</dt><dd>{conflict.suggested ?? edit?.after ?? '—'}</dd>
              </dl>
            </div>
          })}
          {multipleEdits && <p>{uiText('保留当前值将结束整个改动组的处理。')}</p>}
          <WorkbenchButton variant="quiet" disabled={busy} onClick={() => void handle(() => keepCurrent(turn.request_id, groupId, decisionId))}>
            {uiText('保留当前值')}
          </WorkbenchButton>
          <WorkbenchButton variant="secondary" disabled={busy || !retryConflict}
            onClick={() => retryConflict && void handle(() => retryConflict(turn.request_id, groupId, decisionId))}>
            {uiText('仍采用建议值')}
          </WorkbenchButton>
          {entry.conflicts?.filter((item, index, values) =>
            values.findIndex(other => other.card_id === item.card_id) === index).map(item => {
            const field = key + ':' + item.card_id
            if (!group?.edits.some(edit => edit.card_id === item.card_id)) return null
            return <div key={field}>
              {feedback?.key === field ? <form onSubmit={event => {
                event.preventDefault()
                if (!retryConflict || !feedback.text.trim()) return
                void handle(() => retryConflict(turn.request_id, groupId, decisionId, item.card_id, feedback.text.trim()))
              }}>
                <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('修订意见')} value={feedback.text}
                  onChange={event => setFeedback({ key: field, text: event.target.value })} />
                <WorkbenchButton htmlType="submit" variant="secondary" disabled={busy || !retryConflict || !feedback.text.trim()}>
                  {uiText('提交修订意见')}
                </WorkbenchButton>
              </form> : <WorkbenchButton variant="quiet" disabled={busy || !retryConflict}
                onClick={() => setFeedback({ key: field, text: '' })}>{uiText('输入修订意见')}</WorkbenchButton>}
            </div>
          })}
        </section>
      })}
      {error && <p role="alert">{uiText('未能处理写入冲突，请重试。')}</p>}
    </div>
  </WorkbenchChatDecision>
}
