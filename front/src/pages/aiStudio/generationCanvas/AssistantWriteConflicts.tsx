import { WarningOutlined } from '@ant-design/icons'
import { useLayoutEffect, useRef, useState } from 'react'
import { WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantConflictConfirmationChoice, CanvasAssistantEditConflict, CanvasAssistantEditGroup, CanvasAssistantReadContext, CanvasDocument } from '../../../services/generated'
import { currentText } from './AssistantProposal'
import { confirmationGroupScope } from './assistantConfirmationScope'
import { useUiText } from '../../../uiText'
import { AssistantConfirmationOptions, type ConfirmationAction } from './AssistantConfirmationOptions'
import { readConfirmationDraft, writeConfirmationDraft } from './assistantConfirmationDraft'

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

export function AssistantWriteConflicts({ document, cardTitles, placement, storageKey, conflicts, cardOrder, onBatchReady,
  onReviewScopeChange, retryBlockedReason }: {
  document: CanvasDocument
  cardTitles: Readonly<Record<string, string>>
  storageKey: string
  conflicts: WriteConflict[]
  cardOrder: string[]
  onBatchReady: (selection: ConflictBatchSelection) => void
  onReviewScopeChange?: (scope?: ConflictReviewScope) => void
  retryBlockedReason?: string
  placement: WorkbenchChatDecisionPlacement
}) {
  const uiText = useUiText()
  const draftKey = storageKey + ':forward'
  const [savedDraft, setSavedDraft] = useState(() => readConfirmationDraft<CanvasAssistantConflictConfirmationChoice>(draftKey))
  const presented = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const visible = placement.open && !!placement.target
  const draft = savedDraft
  const waitingForChoices = conflicts.filter(conflict => !conflict.waiting)
  const actionable = draft.scope ? waitingForChoices.filter(conflict => draft.scope!.includes(conflict.identity)) : waitingForChoices
  const byCard = new Map<string, WriteConflict[]>()
  const proposedNames = new Map<string, string>()
  for (const conflict of actionable) {
    for (const edit of conflict.group.edits) {
      proposedNames.set(edit.card_id, conflict.context?.display_titles?.['card:' + edit.card_id] || edit.card_name)
    }
    const ids = new Set([...conflict.group.review_cards, ...conflict.fields.map(field => field.card_id)])
    const anchor = cardOrder.find(id => ids.has(id))
    if (anchor) byCard.set(anchor, [...(byCard.get(anchor) ?? []), conflict])
  }
  const cardIds = cardOrder.filter(id => byCard.has(id))
  const { choices, reviewed } = draft
  const unreviewed = cardIds.find(id => !reviewed.includes(id) || byCard.get(id)?.some(group => !choices[group.identity]))
  const needsNewFinalChoice = !unreviewed && !!cardIds.length && !draft.summary
  const currentId = draft.summary ? undefined : unreviewed ?? cardIds[cardIds.length - 1]
  const currentGroups = currentId ? byCard.get(currentId) ?? [] : []
  const progressIndex = currentId ? cardIds.indexOf(currentId) : -1
  const feedback = draft.feedback
  const note = feedback && currentId === feedback.cardId ? feedback.text : undefined
  const editingNote = note !== undefined

  useLayoutEffect(() => {
    if (!visible || draft.summary || !waitingForChoices.length) return
    if (!draft.scope) setSavedDraft(previous => ({ ...previous, scope: waitingForChoices.map(group => group.identity) }))
    else if (!actionable.length) setSavedDraft({ choices: {}, reviewed: [], scope: waitingForChoices.map(group => group.identity) })
  }, [visible, draft.summary, draft.scope, waitingForChoices, actionable.length])
  useLayoutEffect(() => {
    if (visible && currentId && !editingNote) heading.current?.focus()
  }, [visible, currentId, editingNote])
  useLayoutEffect(() => {
    writeConfirmationDraft(draftKey, draft)
  }, [draftKey, draft])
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
  useLayoutEffect(() => {
    if (!visible || !draft.summary || !draft.submissionId || presented.current) return
    const chosen = Object.values(choices)
    if (!chosen.length) return
    presented.current = true
    onBatchReady({
      submissionId: draft.submissionId,
      groupIds: Object.keys(choices),
      conflictChoices: chosen,
      lines: Object.entries(choices).map(([identity, choice]) => {
        const group = conflicts.find(item => item.identity === identity)
        const names = group ? [...confirmationGroupScope(group, document.edges ?? [], cardName).affected.values()].map(name => uiText(name)).join('、') : choice.group_id
        return uiText('{{name}}：{{reason}}', { name: names, reason: [uiText(conflictActionLabels[choice.action]), choice.feedback].filter(Boolean).join(' · ') })
      }),
      reopen: () => {
        presented.current = false
        setSavedDraft({ ...draft, choices: {}, reviewed: [], summary: false, submissionId: undefined })
      },
      complete: () => {
        presented.current = false
        setSavedDraft({ choices: {}, reviewed: [] })
        writeConfirmationDraft(draftKey, { choices: {}, reviewed: [] })
      },
    })
  })

  function cardName(id: string) {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.['card:' + id] || (card && 'name' in card && card.name)
      || proposedNames.get(id) || (card?.type && cardTitles[card.type]) || id
  }

  function displayedValue(conflict: WriteConflict, field: CanvasAssistantEditConflict) {
    const edit = conflict.group.edits.find(item => item.card_id === field.card_id
      && JSON.stringify(item.target) === JSON.stringify(field.target))
    const current = edit && currentText(document, edit)
    if (current !== undefined) return { label: uiText('画布当前值'), value: current || '—' }
    if (edit && edit.target.kind !== 'add_canvas_card' && !document.cards?.some(card => card.id === edit.card_id)) {
      return { label: uiText('画布当前值'), value: uiText('已删除') }
    }
    return { label: uiText('冲突发生时的值'), value: field.current ?? '—' }
  }

  function choose(action: ConfirmationAction, feedback?: string) {
    if (!currentId || retryBlockedReason || !currentGroups.length) return
    const actionableIds = new Set(actionable.map(group => group.identity))
    const next = Object.fromEntries(Object.entries(choices).filter(([id]) => actionableIds.has(id)))
    for (const group of currentGroups) {
      const { identity, sourceId, groupId, decisionId } = group
      next[identity] = {
        source_id: sourceId, group_id: groupId, decision_id: decisionId,
        action: action === 'approve' ? 'repreview' : action === 'reject' ? 'abandon' : 'revise',
        ...(action === 'reject' ? { pending_version_ids: [] } : {}),
        ...(action === 'revise' ? { card_id: group.group.edits.some(edit => edit.card_id === currentId)
          ? currentId : group.group.edits[0].card_id, feedback } : {}),
      }
    }
    const completed = [...new Set([...reviewed, currentId])]
    const summary = cardIds.every(id => completed.includes(id))
    setSavedDraft({ ...draft, choices: next, reviewed: completed, feedback: undefined,
      summary, submissionId: summary ? crypto.randomUUID() : undefined })
  }

  if (!waitingForChoices.length && !draft.summary) return null
  return <WorkbenchChatDecisionEntry title={uiText('写入冲突')} placement={placement}>
    {currentId && <WorkbenchChatDecision key={currentId} title={uiText(cardName(currentId))} headingRef={heading}
      ariaLabel={uiText('写入冲突')}
      kind={{ label: uiText('写入冲突'), icon: <WarningOutlined aria-hidden="true" /> }}
      meta={uiText('第 {{step}} / {{total}} 张', { step: progressIndex + 1, total: cardIds.length })}>
      <div className="canvas-assistant-conflicts">
        {currentGroups.map(conflict => {
          const { group, fields } = conflict
          const { affected, links } = confirmationGroupScope(conflict, document.edges ?? [], cardName)
          return <section key={conflict.identity} className="canvas-assistant-confirmation-content">
            <strong>{uiText('当前问题')}</strong>
            <p>{uiText(group.title)} · {uiText('当前画布与原建议有冲突。')}</p>
            {fields.map((field, index) => {
              const current = displayedValue(conflict, field)
              return <p className="canvas-assistant-conflict-comparison" key={index}>
                {current.label} {current.value} · {uiText('建议值')} {field.suggested ?? '—'}
              </p>
            })}
            <strong>{uiText('模型建议')}</strong>
            <p>{uiText('基于当前画布重新预演所示改动。')}</p>
            {group.suggestion && <p>{group.suggestion}</p>}
            <strong>{uiText('影响范围')}</strong>
            <p>{[...affected.values()].map(name => uiText(name)).join('、')}</p>
            {links.size > 0 && <ul>{[...links].map(([id, { from, to, ports }]) => <li key={id}>
              <span>{uiText(from)}{to && ' → ' + uiText(to)}</span>
              {ports && <small>{' · ' + ports}</small>}
            </li>)}</ul>}
            {group.edits.some(edit => edit.target.kind === 'delete_card') && <p>{uiText('包含删除卡片')}</p>}
            {group.edits.some(edit => edit.target.kind === 'disconnect_cards') && <p>{uiText('包含断开连线')}</p>}
            {conflict.failureReason && <p role="status">{uiText(conflict.failureReason)}</p>}
            <details>
              <summary>{uiText('查看冲突明细')}</summary>
              {fields.map((field, index) => <div className="canvas-assistant-conflict-values" key={index}><dl>
                <dt>{uiText('原值')}</dt><dd>{field.original ?? '—'}</dd>
                <dt>{uiText('冲突发生时的值')}</dt><dd>{field.current ?? '—'}</dd>
                <dt>{uiText('建议值')}</dt><dd>{field.suggested ?? '—'}</dd>
              </dl></div>)}
            </details>
          </section>
        })}
      </div>
      <small>{uiText('拒绝会保留画布当前值。')}</small>
      {needsNewFinalChoice && <small>{uiText('待确认范围已变化，请重新核对最后一张卡。')}</small>}
      <AssistantConfirmationOptions count={cardIds.length}
        last={cardIds.every(id => id === currentId || reviewed.includes(id) && byCard.get(id)?.every(group => !!choices[group.identity]))}
        disabled={!!retryBlockedReason} note={note}
        onNote={text => setSavedDraft({ ...draft, feedback: text === undefined ? undefined : { cardId: currentId, text } })}
        onChoose={choose} />
      {retryBlockedReason && <small>{retryBlockedReason}</small>}
    </WorkbenchChatDecision>}
  </WorkbenchChatDecisionEntry>
}
