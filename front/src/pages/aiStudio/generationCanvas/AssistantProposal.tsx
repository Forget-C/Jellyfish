import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { readConfirmationDraft, reconcileConfirmationDraft, writeConfirmationDraft } from './assistantConfirmationDraft'
import { buildFileDownloadUrl } from '../assets/utils'
import { Alert, Input } from 'antd'
import { AuditOutlined } from '@ant-design/icons'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatChoice, WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantChange, CanvasAssistantConfirmationChoice, CanvasAssistantEditGroup, CanvasAssistantProposal, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { AssistantCardSummary } from './AssistantCardSummary'

type Decision = 'approve' | 'reject'

export type CardReviewScope = {
  cardId: string
  groupIds: string[]
  reviewCard?: string
  disabled: boolean
  choose?: (action: 'approve' | 'revise', text?: string) => boolean
}

const movementFields = {
  movement_type: '运镜类型', movement_start: '运动起点', movement_trigger: '运动触发',
  movement_path: '运动路径', movement_speed: '运动速度', end_frame: '结束画面',
} as const

/** A stored edit preview with explicit apply and reject actions. */
export function AssistantProposal({ proposal, undone, current, editDisabled, revise, decide, placement }: {
  proposal: CanvasAssistantProposal
  undone: boolean
  current: () => Record<string, unknown>
  editDisabled: boolean
  revise: () => void
  decide: (action: Decision) => Promise<boolean>
  placement?: WorkbenchChatDecisionPlacement
}) {
  const uiText = useUiText()
  const [busy, setBusy] = useState<Decision>()
  const [error, setError] = useState(false)
  const pending = (proposal.state ?? 'pending') === 'pending'
  const confirm = async (action: Decision) => {
    setBusy(action)
    setError(false)
    try {
      setError(!await decide(action))
    } catch {
      setError(true)
    } finally {
      setBusy(undefined)
    }
  }
  const latest = currentText(current(), proposal)
  const field = fieldLabel(proposal.target, uiText)

  const decision = <WorkbenchChatDecision title={uiText('修改建议')}
    meta={<>{uiText(proposal.card_name)} · <span title={proposal.card_id}>{proposal.card_id.slice(0, 8)}</span> · {field}</>}>
    <dl>
      <dt>{uiText('原值')}</dt><dd>{proposal.before || '—'}</dd>
      {pending && latest !== proposal.before && <><dt>{uiText('当前值')}</dt><dd>{latest ?? '—'}</dd></>}
      <dt>{uiText('拟议值')}</dt><dd>{proposal.after}</dd>
    </dl>
    {pending && <div className="wb-chat-decision-actions">
      <WorkbenchButton variant="primary" loading={busy === 'approve'} disabled={editDisabled || !!busy}
        onClick={() => void confirm('approve')}>{uiText('确认写入')}</WorkbenchButton>
      <WorkbenchButton variant="secondary" disabled={!!busy} onClick={revise}>{uiText('修订建议')}</WorkbenchButton>
      <WorkbenchButton variant="quiet" loading={busy === 'reject'} disabled={!!busy}
        onClick={() => void confirm('reject')}>{uiText('拒绝建议')}</WorkbenchButton>
    </div>}
    {pending && editDisabled && <small>{uiText('请完成当前编辑并取得画布编辑权后再确认。')}</small>}
    {pending && error && <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
    {!pending && <small>{proposal.state === 'applied' ? uiText(undone ? '曾写入，后已撤销' : '已写入画布') :
      proposal.state === 'rejected' ? uiText('建议已拒绝') : uiText('建议已被修订替代')}</small>}
  </WorkbenchChatDecision>
  return pending && placement ? <WorkbenchChatDecisionEntry title={uiText('修改建议')}
    summary={<span>{uiText(proposal.card_name)} · {field}</span>} placement={placement}>{decision}</WorkbenchChatDecisionEntry> : decision
}

export function groupIsPending(group: Pick<CanvasAssistantEditGroup, 'id' | 'state'>, audit?: CanvasAssistantApprovalAudit[] | null) {
  return (group.state ?? 'pending') === 'pending' &&
    !audit?.some(entry => entry.outcome === 'approved' && entry.group_ids?.includes(group.id))
}

function reviewableCards(groups: CanvasAssistantEditGroup[]) {
  const cards = new Map<string, CanvasAssistantEditGroup[]>()
  for (const group of groups) {
    for (const id of group.review_cards) cards.set(id, [...(cards.get(id) ?? []), group])
  }
  return [...cards.entries()]
}

export type ApprovalBatchSelection = {
  groupIds: string[]
  choices: CanvasAssistantConfirmationChoice[]
  lines: string[]
  reopen: () => void
}

/** Select independent groups while preserving a single save and undo for the chosen set. */
export function AssistantEditGroups({ groups, undone, selected, onSelectionChange, current, editDisabled, revise, reviseField, reviseCard, decide, placement,
  readOnly = false, historical = false, audit, cardTitles, generationCount = 0, reviewStorageKey, resumeCardReview = false, onReviewScopeChange, onBatchReady, onBatchInvalidated }: {
  groups: CanvasAssistantEditGroup[]
  undone: string[]
  selected: string[]
  onSelectionChange?: (ids: string[]) => void
  audit?: CanvasAssistantApprovalAudit[] | null
  readOnly?: boolean
  historical?: boolean
  reviewStorageKey?: string
  resumeCardReview?: boolean
  onReviewScopeChange?: (scope?: CardReviewScope) => void
  cardTitles?: Readonly<Record<string, string>>
  generationCount?: number
  current: () => Record<string, unknown>
  editDisabled: boolean
  revise?: () => void
  reviseField?: (groupId: string, index: number) => void
  reviseCard?: (cardId: string, feedback: string) => Promise<void>
  decide?: (action: Decision, groupIds: string[], reviewCard?: string) => Promise<boolean>
  onBatchReady?: (selection: ApprovalBatchSelection) => void
  onBatchInvalidated?: () => void
  placement?: WorkbenchChatDecisionPlacement
}) {
  const uiText = useUiText()
  const [firstGroupId] = useState(() => groups.find(group => groupIsPending(group, audit))?.id)
  const [busy, setBusy] = useState<Decision>()
  const [error, setError] = useState(false)
  const [savedDraft] = useState(() => readConfirmationDraft(onBatchReady ? reviewStorageKey : undefined))
  const [cardFeedback, setCardFeedback] = useState(savedDraft.feedback)
  const [batchNotes, setBatchNotes] = useState(savedDraft.notes)
  const [revisingCard, setRevisingCard] = useState(false)
  const reviseButton = useRef<HTMLElement>(null)
  const groupReviseButtons = useRef(new Map<string, HTMLButtonElement>())
  const restoreRevisionFocus = useRef<string | true>()
  const reviewHeading = useRef<HTMLHeadingElement | null>(null)
  const startReviewButton = useRef<HTMLButtonElement>(null)
  const moveReviewFocus = useRef(savedDraft.reviewed.length > 0 && !savedDraft.summary && !savedDraft.feedback)
  const [pendingRejection, setPendingRejection] = useState<string[]>()
  const [reviewing, setReviewing] = useState(() => {
    try { return (reviewStorageKey && localStorage.getItem(reviewStorageKey) || (resumeCardReview ? '1' : '0')) === '1' }
    catch { return resumeCardReview }
  })
  const showReview = useCallback((value: boolean) => {
    moveReviewFocus.current = true
    setReviewing(value)
    if (!reviewStorageKey) return
    try {
      localStorage.setItem(reviewStorageKey, value ? '1' : '0')
    } catch { /* Continue reviewing while the panel is open. */ }
  }, [reviewStorageKey])
  const currentDraft = current()
  const document = currentDraft as CanvasDocument
  const pending = useMemo(() => groups.filter(group => groupIsPending(group, audit)), [groups, audit])
  const reviewCards = readOnly ? [] : reviewableCards(groups)
  const batchReview = !!onBatchReady && pending.length > 0
  const awaitingReview = (id: string, group: CanvasAssistantEditGroup) =>
    pending.includes(group) && (batchReview || !group.reviewed_cards?.includes(id))
  const availableCards = reviewCards.filter(([id, cardGroups]) => cardGroups.some(group => awaitingReview(id, group)))
  const basis = useMemo(() => batchReview
    ? Object.fromEntries(pending.map(group => [group.id, confirmationGroupBasis(document, group)])) : {},
  [batchReview, document, pending])
  const reconcile = (draft: typeof savedDraft) => reconcileConfirmationDraft(draft, basis,
    groupId => groups.find(group => group.id === groupId)?.review_cards ?? [])
  const [batchDraft, setBatchDraft] = useState(() => reconcile(savedDraft))
  const restoreStaleReview = useRef(savedDraft.summary && !batchDraft.summary && !savedDraft.overview)
  const currentBatch = reconcile(batchDraft)
  const { choices: batchChoices, reviewed: batchCards } = currentBatch
  const [batchCard, setBatchCard] = useState<string>()
  const currentBatchCard = availableCards.some(([id]) => id === batchCard) ? batchCard
    : availableCards.find(([id]) => !batchCards.includes(id))?.[0] ?? availableCards[0]?.[0]
  const presentedSummary = useRef(false)
  useLayoutEffect(() => {
    if (currentBatch !== batchDraft) {
      setBatchDraft(currentBatch)
      if (batchDraft.summary) {
        onBatchInvalidated?.()
        if (batchReview) showReview(!batchDraft.overview)
      }
    }
    if (onBatchReady && reviewStorageKey) {
      writeConfirmationDraft(reviewStorageKey, { ...currentBatch, basis,
        notes: { ...currentBatch.notes, ...batchNotes }, feedback: cardFeedback })
    }
  }, [currentBatch, batchDraft, onBatchReady, reviewStorageKey, onBatchInvalidated, batchReview, showReview, basis,
    batchNotes, cardFeedback])
  const reviewIndex = availableCards.findIndex(([id]) => !batchReview || id === currentBatchCard)
  const activeReview = reviewing && availableCards[reviewIndex]
  const visible = !placement || (placement.open && !!placement.target)
  useLayoutEffect(() => {
    if (visible && moveReviewFocus.current) {
      moveReviewFocus.current = false
      const target = activeReview ? reviewHeading.current : startReviewButton.current ?? reviewHeading.current
      target?.focus()
    }
  }, [activeReview, visible])
  const activeGroups = activeReview ? activeReview[1].filter(group => awaitingReview(activeReview[0], group)) : []
  const activeGroupIds = activeGroups.map(group => group.id)
  const activeFeedback = cardFeedback && activeReview && cardFeedback.cardId === activeReview[0]
    && (!cardFeedback.groupId || activeGroups.some(group => group.id === cardFeedback.groupId)) ? cardFeedback : undefined
  useLayoutEffect(() => {
    if (!activeFeedback && restoreRevisionFocus.current) {
      const groupId = restoreRevisionFocus.current
      restoreRevisionFocus.current = undefined
      const button = groupId === true ? reviseButton.current : groupReviseButtons.current.get(groupId)
      button?.focus()
    }
  }, [activeFeedback])
  const activeDependents = activeGroups.filter(group => group.review_cards.length > 1)
  const reviewCard = activeReview && activeDependents.length ? activeReview[0] : undefined
  useLayoutEffect(() => {
    if (!activeReview || !visible) return
    onReviewScopeChange?.({ cardId: activeReview[0], groupIds: activeGroupIds, reviewCard, disabled: editDisabled || !!busy || !!activeFeedback,
      choose: batchReview ? (action, text) => {
        const unresolved = activeGroups.filter(group => !batchChoices[group.id])
        const group = activeGroups.length === 1 ? activeGroups[0] : unresolved.length === 1 ? unresolved[0] : undefined
        if (!group) return false
        chooseBatchGroup(group.id, action, text)
        return true
      } : undefined })
    return () => onReviewScopeChange?.()
  })
  const hasProgress = pending.length < groups.length || pending.some(group => !!group.reviewed_cards?.length)
  const pendingCardCount = reviewCards.filter(([id, cardGroups]) => cardGroups.some(group => awaitingReview(id, group))).length
  const edits = pending.flatMap(group => group.edits)
  const proposedNames = new Map(groups.flatMap(group => group.edits).filter(edit => edit.target.kind !== 'connect_cards')
    .map(edit => [edit.card_id, edit.target.kind === 'reference_name' ? edit.after : edit.card_name]))
  const cardName = (id: string) => {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.[`card:${id}`] || (card && 'name' in card ? card.name : undefined)
      || proposedNames.get(id) || (card?.type && cardTitles?.[card.type]) || id
  }
  const newCards = new Set<string>()
  const affectedCards = new Map<string, string>()
  const connecting = new Set<string>()
  const disconnecting = new Set<string>()
  const deleting = new Set<string>()
  let onlyLinks = true
  for (const { card_id, target } of edits) {
    affectedCards.set(card_id, cardName(card_id))
    if (target.kind === 'add_canvas_card') newCards.add(card_id)
    if ('reference_card_id' in target) {
      newCards.add(target.reference_card_id)
      affectedCards.set(target.reference_card_id, '图片内容卡')
    }
    if ('movement_card_id' in target) {
      affectedCards.set(target.movement_card_id, cardName(target.movement_card_id))
      if (target.copy_card_id) {
        newCards.add(target.copy_card_id)
        affectedCards.set(target.copy_card_id, '运镜卡')
      }
    }
    if ('use' in target) affectedCards.set(target.use.source_card, cardName(target.use.source_card))
    if ('source_card' in target) {
      connecting.add(target.connection_id)
      affectedCards.set(target.source_card, cardName(target.source_card))
      affectedCards.set(target.target_card, cardName(target.target_card))
    } else if (target.kind === 'disconnect_cards' && 'edge_id' in target) {
      disconnecting.add(target.edge_id)
      const edge = document.edges?.find(item => item.id === target.edge_id)
      if (edge) {
        affectedCards.set(edge.source_card, cardName(edge.source_card))
        affectedCards.set(edge.target_card, cardName(edge.target_card))
      }
    } else {
      onlyLinks = false
    }
    if (target.kind === 'delete_card') deleting.add(card_id)
  }
  const operationCounts = [
    ...(onlyLinks && connecting.size ? [uiText('新增 {{count}} 条连线', { count: connecting.size })] : []),
    ...(disconnecting.size ? [uiText('断开 {{count}} 条连线', { count: disconnecting.size })] : []),
    ...(deleting.size ? [uiText('删除 {{count}} 张卡片', { count: deleting.size })] : []),
    ...(generationCount ? [uiText('提交生成 {{count}} 次', { count: generationCount })] : []),
  ]
  const selectedPending = pending.filter(group => selected.includes(group.id)).map(group => group.id)

  function presentBatch(choices: Record<string, CanvasAssistantConfirmationChoice>, reopenCard?: string) {
    const chosenGroups = pending.filter(group => choices[group.id])
    onBatchReady?.({
      groupIds: chosenGroups.map(group => group.id),
      choices: chosenGroups.map(group => choices[group.id]),
      lines: chosenGroups.map(group => {
        const { action, feedback } = choices[group.id]
        const line = uiText(action === 'approve' ? '{{name}}：批准' : action === 'reject' ? '{{name}}：拒绝' : '{{name}}：修订 · {{feedback}}', {
          name: uiText(group.title || cardName(group.review_cards[0])), feedback: feedback ?? '',
        })
        if (action !== 'reject' || reopenCard || group.review_cards.length < 2) return line
        const { names, links } = groupImpact(group)
        return [line, uiText('整组影响范围') + ' ' + names, ...links].join(' · ')
      }),
      reopen: () => {
        if (!reopenCard) onSelectionChange?.(chosenGroups.map(group => group.id))
        setBatchDraft(previous => ({ ...previous, summary: false, overview: false,
          ...(reopenCard ? {} : { choices: {}, reviewed: [] }) }))
        presentedSummary.current = false
        setBatchCard(reopenCard)
        showReview(!!reopenCard)
      },
    })
  }

  useLayoutEffect(() => {
    if (batchReview && currentBatch.summary && !presentedSummary.current) {
      presentedSummary.current = true
      presentBatch(batchChoices, currentBatch.overview ? undefined : availableCards[availableCards.length - 1]?.[0])
    } else if (batchReview && restoreStaleReview.current) {
      restoreStaleReview.current = false
      showReview(true)
    }
  })

  function advanceBatchCard(choices: Record<string, CanvasAssistantConfirmationChoice>) {
    const next = { ...currentBatch, choices, basis }
    if (!activeReview || activeGroups.some(group => !choices[group.id])) {
      setBatchDraft(next)
      return
    }
    const reviewed = [...new Set([...batchCards, activeReview[0]])]
    const complete = availableCards.every(([id]) => reviewed.includes(id))
    setBatchDraft({ ...next, reviewed, summary: complete })
    setBatchCard(undefined)
    if (!complete) {
      moveReviewFocus.current = true
      return
    }
    presentedSummary.current = true
    showReview(false)
    presentBatch(choices, activeReview[0])
  }

  function chooseBatchGroup(groupId: string, action: CanvasAssistantConfirmationChoice['action'], feedback?: string) {
    if (!activeReview) return
    const choice: CanvasAssistantConfirmationChoice = { group_id: groupId, action }
    if (action === 'revise') {
      choice.card_id = activeReview[0]
      choice.feedback = feedback
    }
    const choices = { ...batchChoices, [groupId]: choice }
    setCardFeedback(undefined)
    setPendingRejection(undefined)
    advanceBatchCard(choices)
  }

  const rejectionGroups = pendingRejection ? pending.filter(group =>
    pendingRejection.includes(group.id) && group.review_cards.length > 1) : []

  async function confirm(action: Decision, ids = selectedPending, reviewCard?: string) {
    if (action === 'reject' && (activeReview || !batchReview) && ids !== pendingRejection &&
      pending.some(group => ids.includes(group.id) && group.review_cards.length > 1)) {
      setPendingRejection(ids)
      return
    }
    if (batchReview && activeReview && ids.length === 1) {
      chooseBatchGroup(ids[0], action)
      return
    }
    if (batchReview && !activeReview) {
      const choices = Object.fromEntries(ids.map(group_id => [group_id, { group_id, action }]))
      setBatchDraft({ ...currentBatch, choices, basis, reviewed: [], summary: true, overview: true })
      presentedSummary.current = true
      presentBatch(choices)
      return
    }
    setPendingRejection(undefined)
    setBusy(action)
    setError(false)
    try {
      if (await decide?.(action, ids, reviewCard)) onSelectionChange?.([])
      else setError(true)
    } catch {
      setError(true)
    } finally {
      setBusy(undefined)
    }
  }

  function groupImpact(group: CanvasAssistantEditGroup) {
    const links = new Map<string, string>()
    for (const { target } of group.edits) {
      if ('source_card' in target) {
        links.set(target.connection_id, uiText(cardName(target.source_card)) + ' → ' + uiText(cardName(target.target_card)))
      } else if (target.kind === 'disconnect_cards' && 'edge_id' in target) {
        const edge = document.edges?.find(item => item.id === target.edge_id)
        if (edge) links.set(edge.id, uiText(cardName(edge.source_card)) + ' → ' + uiText(cardName(edge.target_card)))
      }
    }
    return { names: group.review_cards.map(id => uiText(cardName(id))).join('、'), links: [...links.values()] }
  }

  function groupImpactDetail(group: CanvasAssistantEditGroup) {
    const { names, links } = groupImpact(group)
    return <>{names}{links.map((label, index) => <small key={index}>{' · '}{label}</small>)}</>
  }

  const rejectionNotice = !!rejectionGroups.length && <div role="group" aria-label={uiText('拒绝影响')}>
    <Alert type="warning" message={uiText('拒绝后，以下整组改动将暂不写入。')} />
    <ul>
      {rejectionGroups.map(group => <li key={group.id}>{groupImpactDetail(group)}</li>)}
    </ul>
    <div className="wb-chat-decision-actions">
      <WorkbenchButton variant="quiet" disabled={!!busy}
        onClick={() => pendingRejection && void confirm('reject', pendingRejection)}>{uiText('确认拒绝')}</WorkbenchButton>
      <WorkbenchButton variant="quiet" disabled={!!busy} onClick={() => setPendingRejection(undefined)}>{uiText('取消')}</WorkbenchButton>
    </div>
  </div>

  function batchControls(group: CanvasAssistantEditGroup) {
    const choice = batchChoices[group.id]
    return <>
      {group.review_cards.length > 1 && <div className="canvas-assistant-dependency-note">{groupImpactDetail(group)}</div>}
      <div className="wb-chat-decision-choices">
        {choice && <small>{uiText(choice.action === 'approve' ? '已选批准' : choice.action === 'reject' ? '已选拒绝' : '已选修订')}</small>}
        <WorkbenchChatChoice disabled={editDisabled || !!activeFeedback} selected={choice?.action === 'approve'}
          onChoose={() => chooseBatchGroup(group.id, 'approve')}>{uiText('批准本卡')}</WorkbenchChatChoice>
        <WorkbenchChatChoice buttonRef={button => {
          if (button) groupReviseButtons.current.set(group.id, button)
          else groupReviseButtons.current.delete(group.id)
        }} disabled={editDisabled || !!activeFeedback} selected={choice?.action === 'revise'}
          onChoose={() => activeReview && setCardFeedback({ cardId: activeReview[0], groupId: group.id,
            text: batchNotes[group.id] ?? currentBatch.notes[group.id] ?? choice?.feedback ?? '' })}>{uiText('修订本卡')}</WorkbenchChatChoice>
        <WorkbenchChatChoice disabled={!!activeFeedback} selected={choice?.action === 'reject'}
          onChoose={() => void confirm('reject', [group.id])}>{uiText('拒绝本卡')}</WorkbenchChatChoice>
      </div>
    </>
  }

  const groupDetails = (activeReview ? pending.filter(group => activeGroupIds.includes(group.id)) : groups).map(group => {
    const isPending = pending.includes(group)
    const checked = selectedPending.includes(group.id)
    const outcome = [...(audit ?? [])].reverse().find(entry => entry.group_ids?.includes(group.id))?.outcome
    const conflict = isPending && group.edits.some(edit => {
      const { target } = edit
      return (target.kind === 'card_text' || target.kind === 'card_display_title' || target.kind === 'reference_name' || target.kind === 'video_duration' || 'movement_card_id' in target || 'field' in target || 'field_name' in target || 'segment_id' in target)
        && !newCards.has(edit.card_id) && currentText(currentDraft, edit) !== edit.before
    })
    return <div key={group.id} className="canvas-assistant-edit-group"
      role={batchReview && activeReview && activeGroups.length > 1 ? 'group' : undefined}
      aria-label={batchReview && activeReview && activeGroups.length > 1 ? uiText(group.title) : undefined}>
      {batchReview && activeReview && activeGroups.length > 1 && <strong>{uiText(group.title)}</strong>}
      {isPending && !readOnly && !activeReview && <WorkbenchChatChoice disabled={!!busy} checked={checked}
        onChoose={() => onSelectionChange?.(checked ? selectedPending.filter(id => id !== group.id) : [...selectedPending, group.id])}>
        {uiText(group.title)}
      </WorkbenchChatChoice>}
      <details open={!!activeReview || outcome === 'conflict' || (isPending && (group.id === firstGroupId || conflict))}>
        <summary>{isPending ? readOnly ? uiText(group.title) : conflict ? uiText('与当前画布冲突') : uiText('查看差异')
          : <>{uiText(group.title)} · <span>{uiText(group.state === 'applied' ? (undone.includes(group.id) ? '曾写入，后已撤销' : '已写入画布')
            : outcome === 'approved' ? '已批准，等待执行'
            : outcome === 'failed' ? '执行失败' : outcome === 'blocked' ? '执行受阻'
            : outcome === 'conflict' ? '与当前画布冲突'
            : group.state === 'rejected' ? '建议已拒绝' : '建议已被修订替代')}</span></>}</summary>
        {group.edits.map((edit, index) => {
          const { target } = edit
          if (activeReview && edit.card_id !== activeReview[0] &&
            !('source_card' in target && target.source_card === activeReview[0]) &&
            !('copy_card_id' in target && target.copy_card_id === activeReview[0]) &&
            !('reference_card_id' in target && target.reference_card_id === activeReview[0])) return null
          if ('use' in target) return <dl key={target.identity}>
            <dt>{uiText(target.use.kind === 'use_video_text' ? '采用文本描述' : '采用角色主体图')}</dt>
            <dd>{target.use.source_card} → {target.use.target_card}</dd>
            {target.use.kind === 'use_video_character' && <dd>{target.file_id && <img width={56} height={56}
              loading="lazy" alt={target.use.subject_name} src={buildFileDownloadUrl(target.file_id)} />} {target.use.subject_name}</dd>}
            <dt>{uiText('原生成正文')}</dt><dd>{edit.before || '—'}</dd>
            <dt>{uiText('采用后的生成正文')}</dt><dd>{edit.after || '—'}</dd>
          </dl>
          if ('movement_card_id' in target) return <dl key={target.connection_id}>
            <dt>{uiText('已采用运镜')} · {uiText(movementFields[target.movement_field])}</dt>
            <dd title={target.movement_card_id}>{target.movement_card_id}</dd>
            <dt>{uiText('连线目标')}</dt><dd title={edit.card_id}>{edit.card_id} · {target.binding_id}</dd>
            {target.copy_card_id && <>
              <dt>{uiText('新建专属运镜')}</dt><dd title={target.copy_card_id}>{target.copy_card_id.slice(0, 8)}</dd>
              <dt>{uiText('保留原运镜的卡片')}</dt><dd>{target.other_consumer_ids.join('、')}</dd>
            </>}
            <dt>{uiText('原值')}</dt><dd>{edit.before || '—'}</dd>
            {(isPending || outcome === 'conflict') && currentText(currentDraft, edit) !== edit.before &&
              <><dt>{uiText('当前值')}</dt><dd>{currentText(currentDraft, edit) ?? '—'}</dd></>}
            <dt>{uiText('拟议值')}</dt><dd>{edit.after}</dd>
          </dl>
          if ('reference_card_id' in target) return <dl key={target.edge_id}>
            <dt>{uiText('参考素材')}</dt><dd>{target.file_name}</dd>
            <dt>{uiText('新建卡片')}</dt><dd>{uiText('图片内容卡')} · {target.reference_card_id.slice(0, 8)}</dd>
            <dt>{uiText('连线目标')}</dt><dd>{uiText(edit.card_name)} · <span title={edit.card_id}>{edit.card_id.slice(0, 8)}</span></dd>
            <dt>{uiText('采用用途')}</dt><dd>{uiText('首帧')}</dd>
            {edit.before && <><dt>{uiText('原参考卡')}</dt><dd title={edit.before}>{edit.before.slice(0, 8)}</dd></>}
          </dl>
          if ('source_card' in target) return <dl key={target.connection_id}>
            <dt>{uiText('建立候选连线')}</dt>
            <dd><span title={target.source_card}>{uiText(cardName(target.source_card))}</span>
              {' · '}{target.source_port} → <span title={target.target_card}>{uiText(cardName(target.target_card))}</span> · {target.target_port}</dd>
          </dl>
          if (target.kind === 'disconnect_cards' && 'edge_id' in target) {
            const edge = document.edges?.find(item => item.id === target.edge_id)
            if (edge) return <dl key={target.edge_id}>
              <dt>{uiText('断开连线')}</dt>
              <dd>{uiText(cardName(edge.source_card))} · {edge.source_port} → {uiText(cardName(edge.target_card))} · {edge.target_port}</dd>
            </dl>
          }
          if ('card' in target) return <dl key={edit.card_id}>
            <dt>{uiText('新建卡片')}</dt><dd>{uiText(edit.card_name)} · {edit.card_id.slice(0, 8)}</dd>
            {edit.copy_of && <><dt>{uiText('副本来源')}</dt><dd>{edit.copy_of}</dd></>}
            {edit.after && <><dt>{uiText('拟议值')}</dt><dd>{edit.after}</dd></>}
          </dl>
          const currentValue = currentText(currentDraft, edit)
          const removal = ['delete_card', 'release_binding', 'disconnect_cards'].includes(edit.target.kind)
          const changed = !removal && (isPending || outcome === 'conflict') && !newCards.has(edit.card_id) && currentValue !== edit.before
          return <div className="canvas-assistant-field-diff" key={edit.card_id + JSON.stringify(edit.target)}>
            <strong>{uiText(edit.card_name)} · {edit.card_id.slice(0, 8)} · {removal ? uiText(edit.after)
              : fieldLabel(edit.target, uiText)}</strong>
            <dl>
              <dt>{uiText(removal ? '影响范围' : '原值')}</dt><dd>{edit.before || '—'}</dd>
              {changed && <><dt>{uiText('当前值')}</dt><dd>{currentValue ?? '—'}</dd></>}
              {!removal && <><dt>{uiText('拟议值')}</dt><dd><span>{edit.after}</span>
                {isPending && !newCards.has(edit.card_id) && reviseField && <WorkbenchButton variant="quiet" disabled={!!busy}
                  onClick={() => reviseField(group.id, index)}>{uiText('修订此字段')}</WorkbenchButton>}
              </dd></>}
            </dl>
          </div>
        })}
      </details>
      {batchReview && activeReview && batchControls(group)}
    </div>
  })
  if (historical) return <>{groupDetails}</>
  const kind = { label: uiText('修改审批'), icon: <AuditOutlined aria-hidden="true" /> }
  const overviewTitle = uiText(readOnly ? '修改预演' : '修改建议')
  const summary = !!pending.length && <div aria-label={uiText(readOnly ? '候选改动差异概览' : '待审批差异概览')}>
    {!onlyLinks && <AssistantCardSummary names={[...affectedCards.values()]} />}
    {!!operationCounts.length && <small>{operationCounts.join(' · ')}</small>}
  </div>
  const pendingIds = pending.map(group => group.id)
  const decision = activeReview ? <WorkbenchChatDecision title={uiText(cardName(activeReview[0]))} kind={kind}
    ariaLabel={uiText('修改建议')} headingRef={element => {
      reviewHeading.current = element
      if (element) element.dataset.approvalReviewHeading = ''
    }} meta={uiText('第 {{step}} / {{total}} 张', { step: reviewIndex + 1, total: availableCards.length })}>
    {!!activeDependents.length && <small>
      {batchReview ? uiText('关联卡片共用整组选择，统一提交后处理。')
        : activeDependents.some(group => group.reviewed_cards?.length)
          ? uiText('已核对部分卡片，等待核对 {{name}}', { name: cardName(activeReview[0]) })
          : uiText('本卡与关联卡片和连线将在整组核对通过后一起写入。')}
    </small>}
    {groupDetails}
    {rejectionNotice}
    {activeFeedback && <form onSubmit={async event => {
      event.preventDefault()
      if (!activeFeedback.text.trim() || revisingCard) return
      if (batchReview && activeFeedback.groupId) {
        chooseBatchGroup(activeFeedback.groupId, 'revise', activeFeedback.text.trim())
        return
      }
      if (!reviseCard) return
      setRevisingCard(true)
      try { await reviseCard(activeFeedback.cardId, activeFeedback.text.trim()) }
      finally { setRevisingCard(false) }
    }}>
      <Input.TextArea autoFocus aria-label={uiText('本卡修订意见')} value={activeFeedback.text} rows={2} maxLength={16000}
        onChange={event => {
          const text = event.target.value
          const groupId = activeFeedback.groupId
          if (groupId) setBatchNotes(notes => ({ ...notes, [groupId]: text }))
          setCardFeedback({ ...activeFeedback, text })
        }} />
      <div className="wb-chat-decision-actions">
        <WorkbenchButton htmlType="submit" loading={revisingCard} disabled={!activeFeedback.text.trim() || editDisabled}
          variant="primary">{uiText('提交修订意见')}</WorkbenchButton>
        <WorkbenchButton variant="quiet" disabled={revisingCard}
          onClick={() => {
            restoreRevisionFocus.current = activeFeedback.groupId ?? true
            setCardFeedback(undefined)
          }}>{uiText('取消修订')}</WorkbenchButton>
      </div>
    </form>}
    <div className="wb-chat-decision-actions">
      {!batchReview && <>
        <WorkbenchButton variant="primary" loading={busy === 'approve'} disabled={editDisabled || !!busy || !!activeFeedback}
          onClick={() => void confirm('approve', activeGroupIds, reviewCard)}>{uiText('批准本卡')}</WorkbenchButton>
        {reviseCard && !activeFeedback && <WorkbenchButton ref={reviseButton} variant="quiet" disabled={editDisabled || !!busy}
          onClick={() => setCardFeedback({ cardId: activeReview[0], text: '' })}>{uiText('修订本卡')}</WorkbenchButton>}
        <WorkbenchButton variant="quiet" loading={busy === 'reject'} disabled={!!busy || !!activeFeedback}
          onClick={() => void confirm('reject', activeGroupIds)}>{uiText('拒绝本卡')}</WorkbenchButton>
      </>}
      {batchReview && activeGroups.every(group => batchChoices[group.id]) && <WorkbenchButton variant="secondary" disabled={!!activeFeedback}
        onClick={() => advanceBatchCard(batchChoices)}>{uiText('继续核对')}</WorkbenchButton>}
      {batchReview && reviewIndex > 0 && <WorkbenchButton variant="quiet" disabled={!!busy || !!activeFeedback}
        onClick={() => {
          moveReviewFocus.current = true
          setBatchCard(availableCards[reviewIndex - 1][0])
        }}>{uiText('上一张卡')}</WorkbenchButton>}
      <WorkbenchButton variant="quiet" disabled={!!busy}
        onClick={() => { setCardFeedback(undefined); setPendingRejection(undefined); setBatchCard(undefined); showReview(false) }}>{uiText('返回总览')}</WorkbenchButton>
    </div>
    {editDisabled && <small>{uiText('请完成当前编辑并取得画布编辑权后再确认。')}</small>}
    {error && <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
  </WorkbenchChatDecision> : <WorkbenchChatDecision title={overviewTitle} kind={readOnly ? undefined : kind} headingRef={reviewHeading}
    meta={!!pending.length && uiText(readOnly ? '{{count}} 组候选改动' : '{{count}} 组待审批', { count: pending.length })}>
    {summary}
    {!readOnly && !!pending.length ? <details className="canvas-assistant-approval-details">
      <summary>{uiText('查看修改明细')}</summary>
      {groupDetails}
      {!!onSelectionChange && <div className="wb-chat-decision-actions">
        <WorkbenchButton variant="secondary" loading={busy === 'approve'} disabled={editDisabled || !!busy || !selectedPending.length}
          onClick={() => void confirm('approve')}>{uiText('写入所选 {{count}} 组', { count: selectedPending.length })}</WorkbenchButton>
        <WorkbenchButton variant="quiet" loading={busy === 'reject'} disabled={!!busy || !selectedPending.length}
          onClick={() => void confirm('reject')}>{uiText('拒绝所选')}</WorkbenchButton>
      </div>}
    </details> : groupDetails}
    {rejectionNotice}
    {!readOnly && !!pending.length && <div className="wb-chat-decision-choices">
      <WorkbenchChatChoice disabled={editDisabled || !!busy}
        onChoose={() => void confirm('approve', pendingIds)}>{hasProgress && !onlyLinks
          ? uiText('同意剩余 {{count}} 张', { count: pendingCardCount }) : uiText('同意全部')}</WorkbenchChatChoice>
      {reviewIndex >= 0 && <WorkbenchChatChoice buttonRef={startReviewButton} disabled={!!busy}
        onChoose={() => showReview(true)}>{uiText('逐卡审批')}</WorkbenchChatChoice>}
      {revise && <WorkbenchChatChoice disabled={!!busy} onChoose={revise}>
        {uiText(hasProgress ? '修订剩余建议' : '修订建议')}</WorkbenchChatChoice>}
      <WorkbenchChatChoice disabled={!!busy}
        onChoose={() => void confirm('reject', pendingIds)}>{hasProgress && !onlyLinks
          ? uiText('拒绝剩余 {{count}} 张', { count: pendingCardCount }) : uiText('拒绝全部')}</WorkbenchChatChoice>
    </div>}
    {!readOnly && !!pending.length && editDisabled && <small>{uiText('请完成当前编辑并取得画布编辑权后再确认。')}</small>}
    {error && <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
  </WorkbenchChatDecision>
  return placement && !readOnly && pending.length ? <WorkbenchChatDecisionEntry title={overviewTitle}
    summary={summary} placement={placement}>{decision}</WorkbenchChatDecisionEntry> : decision
}

function fieldLabel(target: CanvasAssistantChange['target'], uiText: ReturnType<typeof useUiText>) {
  if (target.kind === 'card_display_title') return uiText('卡面标题')
  if (target.kind === 'reference_name') return uiText('参考名称')
  if (target.kind === 'video_duration') return uiText('时长（秒）')
  if ('field' in target) return uiText(movementFields[target.field])
  if ('field_name' in target) return target.field_name
  return target.kind === 'card_text' ? uiText('文本内容') : uiText('提示词')
}

function currentText(draft: Record<string, unknown>, edit: CanvasAssistantChange) {
  const { target } = edit
  const document = draft as CanvasDocument
  const cardId = 'movement_card_id' in target ? target.movement_card_id : edit.card_id
  const card = document.cards?.find(item => item.id === cardId)
  if (target.kind === 'card_display_title') return card ? document.display_titles?.[`card:${cardId}`] ?? '' : undefined
  if ('movement_card_id' in target) return card?.type === 'direction.movement' && 'fields' in card
    ? card.fields?.[target.movement_field]?.text : undefined
  if (target.kind === 'video_duration' && card && 'config' in card && 'seconds' in (card.config ?? {})) {
    return String((card.config as { seconds?: number }).seconds ?? '')
  }
  if (target.kind === 'reference_name') return card && 'name' in card ? card.name : undefined
  if (target.kind === 'card_text') return card && 'text' in card ? card.text : undefined
  if ('field' in target || 'field_name' in target) {
    if (!card) return undefined
    const fields = ('fields' in card ? card.fields : card) as Record<string, { text?: string }> | undefined
    return fields?.['field' in target ? target.field : target.field_name]?.text
  }
  if ('segment_id' in target && card && 'prompt' in card) {
    const part = card.prompt?.segments?.find(item => 'id' in item && item.id === target.segment_id)
    return part && 'text' in part ? part.text : undefined
  }
}

/** Compare the current values and graph objects on which the displayed group depends. */
export function confirmationGroupBasis(document: CanvasDocument, group: Pick<CanvasAssistantEditGroup, 'edits'>) {
  const card = (id: string) => document.cards?.find(item => item.id === id)
  const edge = (id: string) => document.edges?.find(item => item.id === id)
  const connected = (id: string) => document.edges?.filter(item => item.source_card === id || item.target_card === id)
  return JSON.stringify(group.edits.map(edit => {
    const { target } = edit
    const scope = { target, id: edit.card_id, before: edit.before, after: edit.after }
    if ('source_card' in target) return [scope, card(target.source_card)?.type, card(target.target_card)?.type,
      document.edges?.filter(item => item.source_card === target.source_card && item.target_card === target.target_card)]
    if ('reference_card_id' in target) return [scope, card(edit.card_id), card(target.reference_card_id), edge(target.edge_id)]
    if ('edge_id' in target) return [scope, edge(target.edge_id)]
    if ('movement_card_id' in target) return [scope, currentText(document, edit),
      connected(edit.card_id), connected(target.movement_card_id)]
    if ('card' in target) return [scope, card(edit.card_id), edit.copy_of ? card(edit.copy_of) : null]
    if (target.kind === 'delete_card' || target.kind === 'release_binding' || target.kind === 'adopt_video_input') {
      const source = 'use' in target ? card(target.use.source_card) : null
      return [scope, card(edit.card_id), connected(edit.card_id), source]
    }
    return [scope, card(edit.card_id)?.type, currentText(document, edit)]
  }))
}
