import { Input } from 'antd'
import { WarningOutlined } from '@ant-design/icons'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatChoice, WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantConflictConfirmationChoice, CanvasAssistantEditConflict, CanvasAssistantEditGroup, CanvasAssistantReadContext, CanvasDocument, GenerationCanvasEdge } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { AssistantCardSummary } from './AssistantCardSummary'
import { confirmationGroupBasis } from './AssistantProposal'
import { readConfirmationDraft, reconcileConfirmationDraft, writeConfirmationDraft } from './assistantConfirmationDraft'

export type ConflictReviewScope = {
  active: boolean
  disabled: boolean
  choose?: (action: 'approve' | 'revise', text?: string) => boolean
}

export type ConflictBatchSelection = {
  groupIds: string[]
  conflictChoices: CanvasAssistantConflictConfirmationChoice[]
  previewAll?: boolean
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
  group: Pick<CanvasAssistantEditGroup, 'title' | 'edits' | 'review_cards'>
  context?: CanvasAssistantReadContext | null
  failureReason?: string
  waiting?: { requestId: string; writing: boolean; pendingGroup?: CanvasAssistantEditGroup }
}

export function AssistantWriteConflicts({ document, cardTitles, placement, storageKey, conflicts, cardOrder, onBatchReady, onBatchInvalidated, onReviewScopeChange, retryBlockedReason,
  openApproval, focusResult }: {
  document: CanvasDocument
  cardTitles: Readonly<Record<string, string>>
  placement: WorkbenchChatDecisionPlacement
  storageKey: string
  conflicts: WriteConflict[]
  cardOrder: string[]
  onBatchReady: (selection: ConflictBatchSelection) => void
  onBatchInvalidated?: () => void
  onReviewScopeChange?: (scope?: ConflictReviewScope) => void
  retryBlockedReason?: string
  openApproval: (requestId: string) => void
  focusResult: () => void
}) {
  const uiText = useUiText()
  const [savedDraft, setSavedDraft] = useState(() => readConfirmationDraft<CanvasAssistantConflictConfirmationChoice>(storageKey))
  const [reviewing, setReviewing] = useState(() => {
    if (savedDraft.summary) return false
    try { return localStorage.getItem(storageKey) === '1' } catch { return false }
  })
  const [selectedId, setSelectedId] = useState<string>()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const presentedSummary = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const abandonButton = useRef<HTMLButtonElement>(null)
  const previewButton = useRef<HTMLButtonElement>(null)
  const choiceButtons = useRef(new Map<string, HTMLButtonElement>())
  const returnToCard = useRef<string | undefined>(undefined)
  const moveFocus = useRef(false)
  const returnAction = useRef<'repreview' | 'abandon'>()
  const visible = placement.open && !!placement.target

  const byCard = new Map<string, WriteConflict[]>()
  const proposedNames = new Map<string, string>()
  for (const conflict of conflicts) {
    for (const { card_id, card_name } of conflict.group.edits) {
      proposedNames.set(card_id, conflict.context?.display_titles?.['card:' + card_id] || card_name)
    }
    for (const id of new Set([...conflict.group.review_cards, ...conflict.fields.map(field => field.card_id)])) {
      const groups = byCard.get(id) ?? []
      groups.push(conflict)
      byCard.set(id, groups)
    }
  }
  const cardIds = cardOrder.filter(id => byCard.has(id))
  const basis = Object.fromEntries(conflicts.filter(group => !group.waiting).map(group => [group.identity,
    JSON.stringify([group.fields, confirmationGroupBasis(document, group.group)]),
  ]))
  const draft = reconcileConfirmationDraft(savedDraft, basis,
    identity => cardIds.filter(id => byCard.get(id)?.some(group => group.identity === identity)))
  const { choices, reviewed, notes: feedback } = draft
  const actionable = cardIds.filter(id => byCard.get(id)?.some(group => !group.waiting))
  const previousPosition = selectedId ? cardOrder.indexOf(selectedId) : -1
  const unreviewed = actionable.filter(id => !reviewed.includes(id))
  const first = unreviewed.find(id => cardOrder.indexOf(id) > previousPosition) ?? unreviewed[0] ?? actionable[0] ?? cardIds[0]
  const currentId = reviewing ? (selectedId && byCard.has(selectedId) ? selectedId : first) : undefined
  const currentGroups = currentId ? byCard.get(currentId) ?? [] : []
  const progressIndex = currentId ? actionable.indexOf(currentId) : -1

  useLayoutEffect(() => {
    const active = currentGroups.filter(group => !group.waiting)
    const unresolved = active.filter(group => !choices[group.identity])
    const group = active.length === 1 ? active[0] : unresolved.length === 1 ? unresolved[0] : undefined
    onReviewScopeChange?.({
      active: visible && !!currentId,
      disabled: !!retryBlockedReason,
      choose: currentId && active.length ? (action, text) => {
        if (!group || (action === 'revise' && !group.group.edits.some(edit => edit.card_id === currentId))) return false
        choose(group, action === 'approve' ? 'repreview' : 'revise', text)
        return true
      } : undefined,
    })
    return () => onReviewScopeChange?.()
  })

  const showReview = useCallback((value: boolean, id?: string) => {
    if (value) returnToCard.current = id
    moveFocus.current = true
    setSelectedId(id)
    setReviewing(value)
    try { localStorage.setItem(storageKey, value ? '1' : '0') } catch { /* Keep the current view in memory. */ }
  }, [storageKey])

  useLayoutEffect(() => {
    const advanced = currentId && selectedId !== currentId
    if (advanced) setSelectedId(currentId)
    const focused = window.document.activeElement
    if (reviewing && selectedId && !currentId) {
      if (focused === window.document.body) focusResult()
      showReview(false)
      return
    }
    if (visible && (moveFocus.current || (advanced && selectedId &&
      (focused === window.document.body || heading.current?.closest('section')?.contains(focused))))) {
      moveFocus.current = false
      if (currentId) heading.current?.focus()
      else (choiceButtons.current.get(returnToCard.current ?? '') ?? startButton.current)?.focus()
    }
    if (visible && returnAction.current) {
      const target = returnAction.current === 'abandon' ? abandonButton : previewButton
      returnAction.current = undefined
      target.current?.focus()
    }
  }, [currentId, selectedId, reviewing, focusResult, showReview, visible])

  useLayoutEffect(() => {
    if (draft !== savedDraft) {
      setSavedDraft(draft)
      if (savedDraft.summary) {
        presentedSummary.current = false
        onBatchInvalidated?.()
        if (actionable.length) showReview(true)
      }
    }
    writeConfirmationDraft(storageKey, { ...draft, basis })
  }, [draft, savedDraft, basis, storageKey, onBatchInvalidated, actionable.length, showReview])

  useLayoutEffect(() => {
    if (draft.summary && !presentedSummary.current && actionable.length) {
      presentBatch(choices, reviewed[reviewed.length - 1])
    }
  })

  function cardName(id: string) {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.['card:' + id] || (card && 'name' in card && card.name)
      || proposedNames.get(id) || (card?.type && cardTitles[card.type]) || id
  }

  function choose(conflict: WriteConflict, action: CanvasAssistantConflictConfirmationChoice['action'], draft?: string) {
    const { identity, sourceId, groupId, decisionId } = conflict
    const selection = { ...choices, [identity]: {
      source_id: sourceId, group_id: groupId, decision_id: decisionId, action,
      ...(draft ? { card_id: currentId, feedback: draft } : {}),
    } }
    advance(selection)
  }

  function advance(selection: Record<string, CanvasAssistantConflictConfirmationChoice>) {
    if (!currentId) return
    const next = { ...draft, choices: selection, basis, summary: false }
    if (currentGroups.some(group => !group.waiting && !selection[group.identity])) {
      setSavedDraft(next)
      return
    }
    const review = new Set([...reviewed, currentId])
    const pending = actionable.filter(id => !review.has(id))
    if (pending.length) {
      setSavedDraft({ ...next, reviewed: [...review] })
      moveFocus.current = true
      setSelectedId(pending.find(id => cardOrder.indexOf(id) > cardOrder.indexOf(currentId)) ?? pending[0])
      return
    }
    setSelectedId(undefined)
    setReviewing(false)
    setSavedDraft({ ...next, reviewed: [...review], summary: true })
    presentBatch(selection, currentId)
  }

  function presentBatch(selection: Record<string, CanvasAssistantConflictConfirmationChoice>, reopenCard?: string, previewAll = false) {
    const abandoning = Object.values(selection).some(choice => choice.action === 'abandon')
    const chosen = conflicts.filter(group => selection[group.identity]
      && (!group.waiting || ((previewAll || abandoning) && !group.waiting.writing)))
    if (!chosen.length) return
    presentedSummary.current = true
    onBatchReady({
      groupIds: chosen.map(group => group.identity),
      conflictChoices: chosen.map(group => selection[group.identity]),
      previewAll,
      lines: chosen.map(group => {
        const value = selection[group.identity]
        const label = uiText(conflictActionLabels[value.action])
        const edges = document.edges ?? []
        const scopes = abandoning ? [groupScope(group, edges, cardName)] : []
        const pendingGroup = group.waiting?.pendingGroup
        if (abandoning && pendingGroup) scopes.push(groupScope({ ...group, group: pendingGroup }, edges, cardName))
        const affected = abandoning ? scopes.flatMap(scope => [...scope.affected.values()]) : group.group.review_cards.map(cardName)
        const names = [...new Set([...affected, ...group.fields.map(field => cardName(field.card_id))]
          .map(name => uiText(name)))]
        const links = new Set(scopes.flatMap(scope => [...scope.links.values()].map(({ from, to, ports }) =>
          uiText(from) + (to ? ' → ' + uiText(to) : '') + (ports ? ' · ' + ports : ''))))
        return uiText('{{name}}：{{reason}}', { name: names.join('、') + ' · ' + uiText(group.group.title),
          reason: [label, ...links, value.feedback].filter(Boolean).join(' · ') })
      }),
      reopen: () => {
        presentedSummary.current = false
        if (!reopenCard) {
          returnAction.current = abandoning ? 'abandon' : 'repreview'
          return
        }
        setSavedDraft(previous => ({ ...previous, summary: false }))
        showReview(true, reopenCard)
      },
      complete: () => {
        presentedSummary.current = false
        if (reopenCard && previewAll) return
        setSavedDraft({ choices: {}, reviewed: [], basis: {}, notes: {} })
        if (storageKey) {
          try { localStorage.setItem(storageKey, '0') } catch { /* Keep the current view in memory. */ }
        }
      },
    })
  }

  const previewable = conflicts.filter(group => !group.waiting?.writing)

  function chooseRemaining(action: 'repreview' | 'abandon') {
    const selected = Object.fromEntries(previewable.map(group => [group.identity, {
      source_id: group.sourceId, group_id: group.groupId, decision_id: group.decisionId, action,
      ...(action === 'abandon' ? { pending_version_ids: group.waiting ? [group.waiting.requestId] : [] } : {}),
    }]))
    presentBatch(selected, undefined, action === 'repreview')
  }

  function updateFeedback(key: string, text: string) {
    setSavedDraft({ ...draft, notes: { ...feedback, [key]: text } })
  }

  if (!cardIds.length) return null

  const summary = <AssistantCardSummary names={cardIds.map(cardName)} showSingleCount={false} />
  return <WorkbenchChatDecisionEntry title={uiText('处理写入冲突')} summary={summary} placement={placement}>
    <WorkbenchChatDecision key={currentId ?? 'overview'} title={currentId ? uiText(cardName(currentId)) : uiText('处理写入冲突')}
      ariaLabel={uiText('处理写入冲突')} headingRef={currentId ? heading : undefined}
      kind={currentId ? { label: uiText('写入冲突'), icon: <WarningOutlined aria-hidden="true" /> } : undefined}
      meta={currentId ? progressIndex < 0 ? undefined
        : uiText('第 {{step}} / {{total}} 张', { step: progressIndex + 1, total: actionable.length })
        : uiText('{{count}} 张卡待处理', { count: cardIds.length })}>
      {currentId ? <>
        <div className="canvas-assistant-conflicts">
          {currentGroups.map(conflict => {
            const { identity: key, group, fields, waiting } = conflict
            const fieldKey = JSON.stringify([key, currentId])
            const note = feedback[fieldKey] ?? feedback[key]
            const selection = choices[key]
            const { affected, links } = groupScope(conflict, document.edges ?? [], cardName)
            const wholeGroup = affected.size > 1 || links.size > 0
            const currentFields = fields.filter(field => field.card_id === currentId)
            return <section key={key}>
              <strong>{uiText(group.title)}</strong>
              {(currentFields.length ? currentFields : fields).map((field, index) => {
                const edit = group.edits.find(item => item.card_id === field.card_id
                  && JSON.stringify(item.target) === JSON.stringify(field.target))
                const removed = field.target.kind !== 'add_canvas_card' && !document.cards?.some(card => card.id === field.card_id)
                return <div key={index} className="canvas-assistant-conflict-values">
                  <dl>
                    <dt>{uiText('原值')}</dt><dd>{field.original ?? edit?.before ?? '—'}</dd>
                    <dt>{uiText('画布当前值')}</dt><dd>{removed ? uiText('已删除') : field.current ?? '—'}</dd>
                    <dt>{uiText('建议值')}</dt><dd>{field.suggested ?? edit?.after ?? '—'}</dd>
                  </dl>
                </div>
              })}
              {!waiting && selection && <small>{uiText('已选择 {{choice}}', { choice: uiText(conflictActionLabels[selection.action]) })}</small>}
              {wholeGroup && <div className="canvas-assistant-conflict-scope">
                <small>{uiText('整组影响范围')}</small>
                <p>{[...affected.values()].map(name => uiText(name)).join('、')}</p>
                {links.size > 0 && <ul>{[...links].map(([id, { from, to, ports }]) => <li key={id}>
                  <span>{uiText(from)}{to && ' → ' + uiText(to)}</span>
                  {ports && <small>{' · ' + ports}</small>}
                </li>)}</ul>}
              </div>}
              {!wholeGroup && group.edits.length > currentFields.length && <small>{uiText('此决定适用于整个改动组。')}</small>}
              {waiting ? <div className="wb-chat-decision-actions">
                <small>{uiText(waiting.writing ? '正在写入' : '待重新批准')}</small>
                {!waiting.writing && <WorkbenchButton variant="secondary" onClick={() => openApproval(waiting.requestId)}>
                  {uiText('查看新差异')}
                </WorkbenchButton>}
              </div> : <div className="wb-chat-decision-choices">
                <WorkbenchChatChoice selected={selection?.action === 'keep_current'} onChoose={() => choose(conflict, 'keep_current')}>
                  {uiText(wholeGroup ? '整组保留当前值' : '保留当前值')}
                </WorkbenchChatChoice>
                <WorkbenchChatChoice disabled={!!retryBlockedReason} selected={selection?.action === 'repreview'}
                  onChoose={() => choose(conflict, 'repreview')}>
                  {uiText(wholeGroup ? '重新预演整组' : '仍采用建议值')}
                </WorkbenchChatChoice>
                {note === undefined && group.edits.some(edit => edit.card_id === currentId) &&
                  <WorkbenchChatChoice disabled={!!retryBlockedReason}
                    onChoose={() => updateFeedback(fieldKey, '')}>{uiText('输入修订意见')}</WorkbenchChatChoice>}
              </div>}
              {!waiting && note !== undefined && <form className="canvas-assistant-conflict-feedback" onSubmit={event => {
                event.preventDefault()
                if (retryBlockedReason || !note.trim()) return
                choose(conflict, 'revise', note.trim())
              }}>
                <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('修订意见')} value={note}
                  onChange={event => updateFeedback(fieldKey, event.target.value)} />
                <WorkbenchButton htmlType="submit" variant="secondary" disabled={!!retryBlockedReason || !note.trim()}>
                  {uiText('记录修订意见')}
                </WorkbenchButton>
              </form>}
              {!waiting && conflict.failureReason && <>
                <p role="status">{uiText(conflict.failureReason)}</p>
                <div className="wb-chat-decision-actions">
                  <WorkbenchButton variant="secondary" disabled={!!retryBlockedReason} onClick={() => presentBatch({
                    [key]: { source_id: conflict.sourceId, group_id: conflict.groupId, decision_id: conflict.decisionId, action: 'repreview' },
                  }, currentId, true)}>
                    {uiText('重新预演此组')}
                  </WorkbenchButton>
                </div>
              </>}
              {!waiting && retryBlockedReason && <small>{retryBlockedReason}</small>}
            </section>
          })}
        </div>
        <div className="wb-chat-decision-actions">
          {currentGroups.some(group => !group.waiting) && currentGroups.every(group => group.waiting || choices[group.identity]) &&
            <WorkbenchButton variant="secondary" onClick={() => advance(choices)}>{uiText('继续核对')}</WorkbenchButton>}
          {progressIndex > 0 && <WorkbenchButton variant="quiet" onClick={() => {
            moveFocus.current = true
            setSelectedId(actionable[progressIndex - 1])
          }}>{uiText('上一张卡')}</WorkbenchButton>}
          <WorkbenchButton variant="quiet" onClick={() => showReview(false)}>{uiText('返回总览')}</WorkbenchButton>
        </div>
      </> : <>
        {summary}
        <details className="canvas-assistant-approval-details" open={detailsOpen}>
          <summary onClick={event => { event.preventDefault(); setDetailsOpen(open => !open) }}>
            {uiText('查看冲突明细')}
          </summary>
          <div className="wb-chat-decision-choices">
            {cardIds.map(id => {
              const groups = byCard.get(id) ?? []
              const statuses = new Set(groups.map(({ identity, waiting, failureReason }) => {
                if (waiting) return waiting.writing ? '正在写入' : '待重新批准'
                return choices[identity] ? '已选择' : failureReason ? '处理失败' : '待处理'
              }))
              return <WorkbenchChatChoice key={id} buttonRef={element => {
                if (element) choiceButtons.current.set(id, element)
                else choiceButtons.current.delete(id)
              }} description={[...statuses].map(status => uiText(status)).join(' · ')}
                onChoose={() => showReview(true, id)}>{uiText(cardName(id))}</WorkbenchChatChoice>
            })}
          </div>
        </details>
        <div className="wb-chat-decision-choices">
          <WorkbenchChatChoice buttonRef={startButton} onChoose={() => showReview(true)}>{uiText('逐卡处理')}</WorkbenchChatChoice>
          {!!previewable.length && <>
            <small>{uiText('本次可重新预演 {{count}} 组', { count: previewable.length })}</small>
            <WorkbenchChatChoice buttonRef={previewButton} disabled={!!retryBlockedReason} onChoose={() => chooseRemaining('repreview')}>
              {uiText('全部重新预演')}
            </WorkbenchChatChoice>
            <WorkbenchChatChoice buttonRef={abandonButton} onChoose={() => chooseRemaining('abandon')}>
              {uiText('放弃剩余改动')}
            </WorkbenchChatChoice>
          </>}
        </div>
      </>}
    </WorkbenchChatDecision>
  </WorkbenchChatDecisionEntry>
}

type ScopeEdge = Pick<GenerationCanvasEdge, 'source_card' | 'target_card'> & Partial<Pick<GenerationCanvasEdge, 'source_port' | 'target_port'>>

function groupScope({ group, context }: WriteConflict, currentEdges: GenerationCanvasEdge[], cardName: (id: string) => string) {
  const affected = new Map(group.review_cards.map(id => [id, cardName(id)]))
  const links = new Map<string, { from: string; to?: string; ports?: string }>()
  const historicalEdges = (context?.edges ?? []) as Partial<GenerationCanvasEdge>[]
  const edges = new Map(historicalEdges.filter((edge): edge is GenerationCanvasEdge =>
    typeof edge.id === 'string' && typeof edge.source_card === 'string' && typeof edge.target_card === 'string')
    .map(edge => [edge.id, edge]))
  for (const edge of currentEdges) edges.set(edge.id, edge)

  function addLink(id: string, edge: ScopeEdge) {
    const from = affected.get(edge.source_card) ?? cardName(edge.source_card)
    const to = affected.get(edge.target_card) ?? cardName(edge.target_card)
    affected.set(edge.source_card, from)
    affected.set(edge.target_card, to)
    const ports = edge.source_port && edge.target_port ? edge.source_port + ' → ' + edge.target_port : undefined
    links.set(id, { from, to, ports })
  }

  for (const { card_id, target, before } of group.edits) {
    if (!affected.has(card_id)) affected.set(card_id, cardName(card_id))
    if ('source_card' in target) addLink(target.connection_id, target)
    else if ('reference_card_id' in target) {
      affected.set(target.reference_card_id, '图片内容卡')
      addLink(target.edge_id, { source_card: target.reference_card_id, source_port: 'image', target_card: card_id, target_port: 'first_frame' })
    } else if ('use' in target) addLink(target.identity, target.use)
    else if ('movement_card_id' in target) {
      affected.set(target.movement_card_id, cardName(target.movement_card_id))
      if (target.copy_card_id) affected.set(target.copy_card_id, '运镜卡')
      const edge = edges.get(target.connection_id)
      if (edge) addLink(edge.id, edge)
    } else if ('edge_id' in target) {
      const edge = edges.get(target.edge_id)
      if (edge) addLink(edge.id, edge)
      else links.set(target.edge_id, { from: before || '断开连线' })
    } else if (target.kind === 'delete_card') {
      for (const edge of edges.values()) {
        if (edge.source_card === card_id || edge.target_card === card_id) addLink(edge.id, edge)
      }
    }
  }
  return { affected, links }
}
