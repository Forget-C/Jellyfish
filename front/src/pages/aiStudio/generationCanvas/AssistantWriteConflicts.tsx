import { WarningOutlined } from '@ant-design/icons'
import { useLayoutEffect, useRef } from 'react'
import { WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantConflictConfirmationChoice, CanvasAssistantEditConflict, CanvasAssistantEditGroup, CanvasAssistantReadContext, CanvasDocument } from '../../../services/generated'
import { confirmationGroupScope, confirmationScopeSummary } from './assistantConfirmationScope'
import { useUiText } from '../../../uiText'
import { AssistantConfirmationOptions, type ConfirmationFeedbackState, type SubmitConfirmationFeedback, type ConfirmationAction } from './AssistantConfirmationOptions'
import { currentText, fieldLabel } from './AssistantProposal'
import { useConfirmationBatch, type ReadyConfirmationBatch } from './useConfirmationBatch'

export type ConflictReviewScope = {
  active: boolean
  disabled: boolean
  choose?: (action: 'approve' | 'revise', text?: string) => boolean
}

export type ConflictBatchSelection = {
  submissionId: string
  groupIds: string[]
  conflictChoices: CanvasAssistantConflictConfirmationChoice[]
  lines: string[]
  reopen: () => void
  complete: () => void
}

const conflictActionLabels = {
  keep_current: '保留当前值', repreview: '重新预演', revise: '修订建议', abandon: '放弃改动，保留画布当前值',
} as const
export type WriteConflict = {
  identity: string
  sourceId: string
  groupId: string
  decisionId: string
  fields: CanvasAssistantEditConflict[]
  group: Pick<CanvasAssistantEditGroup, 'title' | 'edits' | 'review_cards' | 'suggestion'>
  context?: CanvasAssistantReadContext | null
  failureReason?: string
  waiting?: { requestId: string; writing: boolean; pendingGroup?: CanvasAssistantEditGroup }
}
const conflictGroupId = (conflict: WriteConflict) => conflict.identity

export function AssistantWriteConflicts({ document, cardTitles, placement, storageKey, conflicts, cardOrder, onBatchReady,
  onReviewScopeChange, retryBlockedReason, onFeedback, feedbackState }: {
  document: CanvasDocument
  cardTitles: Readonly<Record<string, string>>
  storageKey: string
  conflicts: WriteConflict[]
  cardOrder: string[]
  onBatchReady: (selection: ConflictBatchSelection) => void
  onReviewScopeChange?: (scope?: ConflictReviewScope) => void
  retryBlockedReason?: string
  placement: WorkbenchChatDecisionPlacement
  onFeedback?: SubmitConfirmationFeedback
  feedbackState?: ConfirmationFeedbackState
}) {
  const uiText = useUiText()
  const heading = useRef<HTMLHeadingElement>(null)
  const visible = placement.open && !!placement.target
  const waitingForChoices = conflicts.filter(conflict => !conflict.waiting)
  const batch = useConfirmationBatch<CanvasAssistantConflictConfirmationChoice, WriteConflict>({
    storageKey, visible, pendingGroups: waitingForChoices, groupId: conflictGroupId, reviewCards, onReady: presentBatch,
  })
  const proposedNames = new Map<string, string>()
  for (const conflict of batch.groups) {
    for (const edit of conflict.group.edits) {
      proposedNames.set(edit.card_id, conflict.context?.display_titles?.['card:' + edit.card_id] || edit.card_name)
    }
  }
  const [currentId, currentGroups = []] = batch.card ?? []
  const note = batch.feedback?.text
  const editingNote = note !== undefined

  useLayoutEffect(() => {
    if (visible && currentId && !editingNote) heading.current?.focus()
  }, [visible, currentId, editingNote])
  useLayoutEffect(() => {
    if (!visible || !currentId) return
    onReviewScopeChange?.({
      active: true,
      disabled: !!retryBlockedReason || editingNote,
      choose: (action, text) => {
        if (retryBlockedReason || editingNote) return false
        choose(action, text)
        return true
      },
    })
    return () => onReviewScopeChange?.()
  })
  function reviewCards(groups: WriteConflict[]): [string, WriteConflict[]][] {
    const byCard = new Map<string, WriteConflict[]>()
    for (const conflict of groups) {
      const ids = new Set([...conflict.group.review_cards, ...conflict.fields.map(field => field.card_id)])
      const anchor = cardOrder.find(id => ids.has(id))
      if (anchor) byCard.set(anchor, [...(byCard.get(anchor) ?? []), conflict])
    }
    return cardOrder.flatMap(id => {
      const cardGroups = byCard.get(id)
      return cardGroups ? [[id, cardGroups]] : []
    })
  }

  function presentBatch({ choices, submissionId, reopen, complete }: ReadyConfirmationBatch<CanvasAssistantConflictConfirmationChoice>) {
    onBatchReady({
      submissionId,
      groupIds: Object.keys(choices),
      conflictChoices: Object.values(choices),
      lines: Object.entries(choices).map(([identity, choice]) => {
        const group = conflicts.find(item => item.identity === identity)
        const names = group ? [...confirmationGroupScope(group, document.edges ?? [], cardName).affected.values()].map(name => uiText(name)).join('、') : choice.group_id
        return uiText('{{name}}：{{reason}}', { name: names, reason: [uiText(conflictActionLabels[choice.action]), choice.feedback].filter(Boolean).join(' · ') })
      }),
      reopen,
      complete,
    })
  }

  function cardName(id: string) {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.['card:' + id] || (card && 'name' in card && card.name)
      || proposedNames.get(id) || (card?.type && cardTitles[card.type]) || id
  }

  function choose(action: ConfirmationAction, feedback?: string) {
    if (retryBlockedReason) return
    batch.choose(({ sourceId, groupId, decisionId }, cardId) => ({
      source_id: sourceId, group_id: groupId, decision_id: decisionId,
      action: action === 'approve' ? 'repreview' : action === 'reject' ? 'abandon' : 'revise',
      ...(action === 'reject' ? { pending_version_ids: [] } : {}),
      ...(action === 'revise' ? { card_id: cardId, feedback } : {}),
    }))
  }

  if (!waitingForChoices.length && !batch.summary) return null
  return <WorkbenchChatDecisionEntry title={uiText('写入冲突')} placement={placement}>
    {currentId && <WorkbenchChatDecision key={currentId} title={uiText(cardName(currentId))} headingRef={heading}
      ariaLabel={uiText('写入冲突')}
      kind={{ label: uiText('写入冲突'), icon: <WarningOutlined aria-hidden="true" /> }}
      meta={uiText('第 {{step}} / {{total}} 张', { step: batch.index + 1, total: batch.count })}>
      <section className="canvas-assistant-confirmation-content">
        <strong>{uiText('当前问题')}</strong>
        <p className="canvas-assistant-confirmation-summary">{uiText(currentGroups[0].group.title)} · {uiText('当前画布与原建议有冲突。')}
          {currentGroups.length > 1 && ' · ' + uiText('共 {{count}} 组改动', { count: currentGroups.length })}</p>
        <strong>{uiText('模型建议')}</strong>
        <p>{uiText('按当前画布重新预演，生成新方案后再确认。')}</p>
        {currentGroups.length === 1 && currentGroups[0].group.suggestion &&
          <p className="canvas-assistant-confirmation-summary">{currentGroups[0].group.suggestion}</p>}
        <strong>{uiText('影响范围')}</strong>
        <p>{confirmationScopeSummary(currentGroups, currentId, document, uiText)}</p>
        <details className="canvas-assistant-approval-details">
          <summary>{uiText('查看差异')}</summary>
          {currentGroups.map(conflict => <div key={conflict.identity}>
            {conflict.fields.map((field, index) => {
              const latest = currentText(document, field)
              const hasValues = (field.original ?? field.suggested ?? null) !== null
              return <div className="canvas-assistant-field-diff" key={index}>
                <strong>{uiText(cardName(field.card_id))} · {latest === undefined
                  ? uiText(conflict.group.title) : fieldLabel(field.target, uiText)}</strong>
                {hasValues ? <dl>
                  <dt>{uiText('原值')}</dt><dd>{field.original ?? '—'}</dd>
                  <dt>{uiText('冲突时的值')}</dt><dd>{field.current ?? '—'}</dd>
                  {latest !== undefined && latest !== field.current && <><dt>{uiText('当前值')}</dt><dd>{latest}</dd></>}
                  <dt>{uiText('拟议值')}</dt><dd>{field.suggested ?? '—'}</dd>
                </dl> : <p>{field.current}</p>}
              </div>
            })}
          </div>)}
        </details>
      </section>
      {currentGroups.some(conflict => conflict.failureReason) && <small role="status">{uiText('上次处理失败，此卡仍需确认。')}</small>}
      <small>{uiText('拒绝会保留画布当前值。')}</small>
      {batch.needsNewFinalChoice && <small>{uiText('待确认范围已变化，请重新核对最后一张卡。')}</small>}
      <AssistantConfirmationOptions count={batch.count}
        feedbackKey={JSON.stringify([currentId, ...currentGroups.map(group => group.identity)])}
        last={batch.last}
        disabled={!!retryBlockedReason} note={note} submission={batch.feedback?.submission}
        onNote={batch.setFeedback}
        onChoose={choose} feedbackState={feedbackState}
        onFeedback={onFeedback && ((text, requestId) => onFeedback({ card_id: currentId, groups: currentGroups.map(group => ({
          source_id: group.sourceId, group_id: group.groupId, decision_id: group.decisionId,
        })) }, text, requestId))} />
      {retryBlockedReason && <small>{retryBlockedReason}</small>}
    </WorkbenchChatDecision>}
  </WorkbenchChatDecisionEntry>
}
