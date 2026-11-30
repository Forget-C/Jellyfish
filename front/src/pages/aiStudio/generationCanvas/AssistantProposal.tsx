import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { readConfirmationDraft, writeConfirmationDraft } from './assistantConfirmationDraft'
import { buildFileDownloadUrl } from '../assets/utils'
import { Alert } from 'antd'
import { AuditOutlined } from '@ant-design/icons'
import { WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantChange, CanvasAssistantConfirmationChoice, CanvasAssistantEditGroup, CanvasAssistantProposal, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { confirmationScopeSummary } from './assistantConfirmationScope'
import { AssistantCardSummary } from './AssistantCardSummary'
import { AssistantConfirmationOptions, type ConfirmationFeedbackState, type SubmitConfirmationFeedback, type ConfirmationAction } from './AssistantConfirmationOptions'

type Decision = 'approve' | 'reject'

export type CardReviewScope = {
  disabled: boolean
  choose?: (action: 'approve' | 'revise', text?: string) => boolean
}

const movementFields = {
  movement_type: '运镜类型', movement_start: '运动起点', movement_trigger: '运动触发',
  movement_path: '运动路径', movement_speed: '运动速度', end_frame: '结束画面',
} as const

/** A stored edit preview with explicit apply and reject actions. */
export function AssistantProposal({ proposal, undone, current, editDisabled, revise, decide, placement, onFeedback, feedbackState, reviewStorageKey }: {
  proposal: CanvasAssistantProposal
  undone: boolean
  current: () => Record<string, unknown>
  editDisabled: boolean
  revise: (feedback: string) => Promise<void>
  decide: (action: Decision) => Promise<boolean>
  placement?: WorkbenchChatDecisionPlacement
  onFeedback?: (text: string, requestId: string) => ReturnType<SubmitConfirmationFeedback>
  feedbackState?: ConfirmationFeedbackState
  reviewStorageKey?: string
}) {
  const uiText = useUiText()
  const [busy, setBusy] = useState<ConfirmationAction>()
  const [error, setError] = useState(false)
  const [feedback, setFeedback] = useState(() => readConfirmationDraft(reviewStorageKey).feedback)
  const pending = (proposal.state ?? 'pending') === 'pending'
  useLayoutEffect(() => {
    if (reviewStorageKey) writeConfirmationDraft(reviewStorageKey, { choices: {}, reviewed: [], feedback: pending ? feedback : undefined })
  }, [reviewStorageKey, pending, feedback])
  const confirm = async (action: ConfirmationAction, feedback?: string) => {
    setBusy(action)
    setError(false)
    try {
      if (action === 'revise' && feedback) await revise(feedback)
      else if (action !== 'revise') setError(!await decide(action))
    } catch {
      setError(true)
    } finally {
      setBusy(undefined)
    }
  }
  const latest = currentText(current(), proposal)
  const field = fieldLabel(proposal.target, uiText)

  const decision = <WorkbenchChatDecision title={uiText(pending ? proposal.card_name : '修改建议')}
    ariaLabel={uiText('修改建议')} meta={pending ? uiText('第 {{step}} / {{total}} 张', { step: 1, total: 1 })
      : <>{uiText(proposal.card_name)} · {field}</>}>
    {pending ? <section className="canvas-assistant-confirmation-content">
      <strong>{uiText('当前问题')}</strong>
      <p>{latest !== undefined && latest !== proposal.before && uiText('画布内容已变化') + ' · '}{field}</p>
      <strong>{uiText('模型建议')}</strong><p>{proposalSuggestion([proposal], uiText)}</p>
      <strong>{uiText('影响范围')}</strong><p>{confirmationScopeSummary(
        [{ group: { edits: [proposal], review_cards: [proposal.card_id] } }], proposal.card_id, current() as CanvasDocument, uiText)}</p>
    </section> : <dl>
      <dt>{uiText('原值')}</dt><dd>{proposal.before || '—'}</dd>
      {latest !== proposal.before && <><dt>{uiText('当前值')}</dt><dd>{latest ?? '—'}</dd></>}
      <dt>{uiText('拟议值')}</dt><dd>{proposal.after}</dd>
    </dl>}
    {pending && <AssistantConfirmationOptions count={1} last disabled={editDisabled || !!busy}
      note={feedback?.text} submission={feedback?.submission}
      onNote={(text, submission) => setFeedback(text === undefined ? undefined : { cardId: proposal.card_id, text, submission })}
      onChoose={(action, text) => void confirm(action, text)}
      onFeedback={onFeedback} feedbackState={feedbackState} feedbackKey={proposal.card_id} />}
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

function primaryCard(group: CanvasAssistantEditGroup) {
  const directEdit = group.edits.find(edit => !('card' in edit.target) && !('source_card' in edit.target)
    && group.review_cards.includes(edit.card_id))
  return directEdit?.card_id ?? group.review_cards[0]
}

function reviewableCards(groups: CanvasAssistantEditGroup[]) {
  const cards = new Map<string, CanvasAssistantEditGroup[]>()
  for (const group of groups) {
    const id = primaryCard(group)
    cards.set(id, [...(cards.get(id) ?? []), group])
  }
  return [...cards.entries()]
}

export type ApprovalBatchSelection = {
  submissionId: string
  groupIds: string[]
  choices: CanvasAssistantConfirmationChoice[]
  lines: string[]
  complete: () => void
}

/** Select independent groups while preserving a single save and undo for the chosen set. */
export function AssistantEditGroups({ groups, undone, current, editDisabled, placement,
  readOnly = false, historical = false, audit, cardTitles, generationCount = 0, reviewStorageKey, onReviewScopeChange, onBatchReady, onFeedback, feedbackState }: {
  groups: CanvasAssistantEditGroup[]
  undone: string[]
  audit?: CanvasAssistantApprovalAudit[] | null
  readOnly?: boolean
  historical?: boolean
  reviewStorageKey?: string
  onReviewScopeChange?: (scope?: CardReviewScope) => void
  cardTitles?: Readonly<Record<string, string>>
  generationCount?: number
  current: () => Record<string, unknown>
  editDisabled: boolean
  onBatchReady?: (selection: ApprovalBatchSelection) => void
  placement?: WorkbenchChatDecisionPlacement
  onFeedback?: (cardId: string, groupIds: string[], text: string, requestId: string) => ReturnType<SubmitConfirmationFeedback>
  feedbackState?: ConfirmationFeedbackState
}) {
  const uiText = useUiText()
  const [firstGroupId] = useState(() => groups.find(group => groupIsPending(group, audit))?.id)
  const [savedDraft] = useState(() => readConfirmationDraft(onBatchReady && reviewStorageKey ? reviewStorageKey + ':forward' : undefined))
  const [currentBatch, setBatchDraft] = useState(savedDraft)
  const [cardFeedback, setCardFeedback] = useState(savedDraft.feedback)
  const reviewHeading = useRef<HTMLHeadingElement | null>(null)
  const currentDraft = current()
  const document = currentDraft as CanvasDocument
  const pending = useMemo(() => groups.filter(group => groupIsPending(group, audit)), [groups, audit])
  const batchReview = !!onBatchReady && pending.length > 0
  const scopedGroups = currentBatch.scope ? pending.filter(group => currentBatch.scope!.includes(group.id)) : pending
  const reviewCards = readOnly ? [] : batchReview
    ? reviewableCards(scopedGroups)
    : reviewableCards(groups)
  const availableCards = reviewCards.filter(([, cardGroups]) => cardGroups.some(group => pending.includes(group)))
  const { choices: batchChoices, reviewed: batchCards } = currentBatch
  const unreviewedCard = availableCards.find(([id, items]) =>
    !batchCards.includes(id) || items.some(group => !batchChoices[group.id]))
  const needsNewFinalChoice = !unreviewedCard && !!availableCards.length && !currentBatch.summary
  const currentBatchCard = unreviewedCard?.[0] ?? availableCards[availableCards.length - 1]?.[0]
  const presentedSummary = useRef(false)
  useLayoutEffect(() => {
    if (onBatchReady && reviewStorageKey) {
      writeConfirmationDraft(reviewStorageKey + ':forward', { ...currentBatch, feedback: cardFeedback })
    }
  }, [currentBatch, onBatchReady, reviewStorageKey, cardFeedback])
  const reviewIndex = availableCards.findIndex(([id]) => id === currentBatchCard)
  const activeReview = batchReview && !currentBatch.summary && availableCards[reviewIndex]
  const visible = !placement || (placement.open && !!placement.target)
  useLayoutEffect(() => {
    if (!visible || !batchReview || currentBatch.summary) return
    if (!currentBatch.scope) {
      setBatchDraft(previous => ({ ...previous, scope: pending.map(group => group.id) }))
    } else if (!scopedGroups.length && pending.length) {
      setBatchDraft({ choices: {}, reviewed: [], scope: pending.map(group => group.id) })
      setCardFeedback(undefined)
    }
  }, [visible, batchReview, currentBatch.summary, currentBatch.scope, scopedGroups.length, pending])
  useLayoutEffect(() => {
    if (visible && currentBatchCard && !currentBatch.summary && cardFeedback?.cardId !== currentBatchCard) reviewHeading.current?.focus()
  }, [currentBatchCard, currentBatch.summary, visible, cardFeedback?.cardId])
  const activeGroups = activeReview ? activeReview[1].filter(group => pending.includes(group)) : []
  const activeFeedback = cardFeedback && activeReview && cardFeedback.cardId === activeReview[0] ? cardFeedback : undefined
  useLayoutEffect(() => {
    if (!activeReview || !visible) return
    onReviewScopeChange?.({ disabled: editDisabled || !!activeFeedback,
      choose: (action, text) => {
        if (editDisabled || activeFeedback) return false
        chooseBatchCard(action, text)
        return true
      },
    })
    return () => onReviewScopeChange?.()
  })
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

  function presentBatch(choices: Record<string, CanvasAssistantConfirmationChoice>) {
    const chosenGroups = groups.filter(group => choices[group.id])
    if (!chosenGroups.length) return
    onBatchReady?.({
      submissionId: currentBatch.submissionId!,
      groupIds: chosenGroups.map(group => group.id),
      choices: chosenGroups.map(group => choices[group.id]),
      lines: chosenGroups.map(group => {
        const { action, feedback } = choices[group.id]
        const name = uiText(cardName(primaryCard(group)))
        const operation = uiText(group.title)
        return uiText(action === 'approve' ? '{{name}}：批准' : action === 'reject' ? '{{name}}：拒绝' : '{{name}}：修订 · {{feedback}}', {
          name: name === operation ? name : name + ' · ' + operation, feedback: feedback ?? '',
        })
      }),
      complete: () => {
        presentedSummary.current = false
        if (reviewStorageKey) writeConfirmationDraft(reviewStorageKey + ':forward', { choices: {}, reviewed: [] })
        // A failed or stale group may still be pending after independent groups finished.
        setBatchDraft({ choices: {}, reviewed: [] })
      },
    })
  }

  useLayoutEffect(() => {
    if (visible && batchReview && currentBatch.summary && currentBatch.submissionId && !presentedSummary.current) {
      presentedSummary.current = true
      presentBatch(batchChoices)
    }
  })

  function chooseBatchCard(action: ConfirmationAction, feedback?: string) {
    if (!activeReview || editDisabled || !activeGroups.length) return
    const actionableIds = new Set(scopedGroups.map(group => group.id))
    const choices = Object.fromEntries(Object.entries(batchChoices).filter(([id]) => actionableIds.has(id)))
    for (const group of activeGroups) {
      choices[group.id] = { group_id: group.id, action,
        ...(action === 'revise' ? { card_id: activeReview[0], feedback } : {}) }
    }
    const reviewed = [...new Set([...batchCards, activeReview[0]])]
    const summary = availableCards.every(([id]) => reviewed.includes(id))
    setBatchDraft({ ...currentBatch, choices, reviewed, summary,
      submissionId: summary ? crypto.randomUUID() : undefined })
    setCardFeedback(undefined)
  }

  function groupHasChanged(group: CanvasAssistantEditGroup) {
    return group.edits.some(edit => {
      const { target } = edit
      return (target.kind === 'card_text' || target.kind === 'card_display_title' || target.kind === 'reference_name' || target.kind === 'video_duration' || 'movement_card_id' in target || 'field' in target || 'field_name' in target || 'segment_id' in target)
        && !newCards.has(edit.card_id) && currentText(currentDraft, edit) !== edit.before
    })
  }

  const groupDetails = (batchReview && placement ? [] : groups).map(group => {
    const isPending = pending.includes(group)
    const outcome = [...(audit ?? [])].reverse().find(entry => entry.group_ids?.includes(group.id))?.outcome
    const conflict = isPending && groupHasChanged(group)
    return <div key={group.id} className="canvas-assistant-edit-group">
      <details key={activeReview ? activeReview[0] : undefined}
        open={!batchReview && (outcome === 'conflict' || (isPending && (group.id === firstGroupId || conflict)))}>
        <summary>{isPending ? readOnly ? uiText(group.title) : conflict ? uiText('与当前画布冲突') : uiText('查看差异')
          : <>{uiText(group.title)} · <span>{uiText(group.state === 'applied' ? (undone.includes(group.id) ? '曾写入，后已撤销' : '已写入画布')
            : outcome === 'approved' ? '已批准，等待执行'
            : outcome === 'failed' ? '执行失败' : outcome === 'blocked' ? '执行受阻'
            : outcome === 'conflict' ? '与当前画布冲突'
            : group.state === 'rejected' ? '建议已拒绝' : '建议已被修订替代')}</span></>}</summary>
        {group.edits.map(edit => {
          const { target } = edit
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
              {!removal && <><dt>{uiText('拟议值')}</dt><dd>{edit.after}</dd></>}
            </dl>
          </div>
        })}
      </details>
    </div>
  })
  if (historical) return <>{groupDetails}</>
  const kind = { label: uiText('修改审批'), icon: <AuditOutlined aria-hidden="true" /> }
  const overviewTitle = uiText(readOnly ? '修改预演' : '修改建议')
  const summary = !!pending.length && <div aria-label={uiText(readOnly ? '候选改动差异概览' : '待审批差异概览')}>
    {!onlyLinks && <AssistantCardSummary names={[...affectedCards.values()]} />}
    {!!operationCounts.length && <small>{operationCounts.join(' · ')}</small>}
  </div>
  if (batchReview && placement) return <WorkbenchChatDecisionEntry title={overviewTitle} placement={placement}>
    {activeReview && <WorkbenchChatDecision title={uiText(cardName(activeReview[0]))} kind={kind}
      ariaLabel={uiText('修改建议')} headingRef={element => {
        reviewHeading.current = element
        if (element) element.dataset.approvalReviewHeading = ''
      }} meta={uiText('第 {{step}} / {{total}} 张', { step: reviewIndex + 1, total: availableCards.length })}>
      <section className="canvas-assistant-confirmation-content">
        <strong>{uiText('当前问题')}</strong>
        <p className="canvas-assistant-confirmation-summary">{activeGroups.some(groupHasChanged) && uiText('画布内容已变化') + ' · '}
          {uiText(activeGroups[0].title)}
          {activeGroups.length > 1 && ' · ' + uiText('共 {{count}} 组改动', { count: activeGroups.length })}</p>
        <strong>{uiText('模型建议')}</strong>
        <p className="canvas-assistant-confirmation-summary">{activeGroups.find(group => group.suggestion)?.suggestion
          || proposalSuggestion(activeGroups.flatMap(group => group.edits), uiText)}</p>
        <strong>{uiText('影响范围')}</strong>
        <p>{confirmationScopeSummary(activeGroups.map(group => ({ group })), activeReview[0], document, uiText, generationCount)}</p>
      </section>
      {needsNewFinalChoice && <small>{uiText('待确认范围已变化，请重新核对最后一张卡。')}</small>}
      <AssistantConfirmationOptions key={activeReview[0]} count={availableCards.length}
        feedbackKey={JSON.stringify([activeReview[0], ...activeGroups.map(group => group.id)])}
        last={availableCards.every(([id, items]) => id === currentBatchCard || batchCards.includes(id) && items.every(group => !!batchChoices[group.id]))}
        disabled={editDisabled} note={activeFeedback?.text} submission={activeFeedback?.submission}
        onNote={(text, submission) => setCardFeedback(current => text === undefined
          ? current?.cardId === activeReview[0] ? undefined : current : { cardId: activeReview[0], text, submission })}
        onChoose={chooseBatchCard} feedbackState={feedbackState}
        onFeedback={onFeedback && ((text, requestId) => onFeedback(activeReview[0], activeGroups.map(group => group.id), text, requestId))} />
      {editDisabled && <small>{uiText('请完成当前编辑并取得画布编辑权后再确认。')}</small>}
    </WorkbenchChatDecision>}
  </WorkbenchChatDecisionEntry>
  return <WorkbenchChatDecision title={overviewTitle}
    meta={!!pending.length && uiText('{{count}} 组候选改动', { count: pending.length })}>
    {summary}
    {groupDetails}
  </WorkbenchChatDecision>
}

function proposalSuggestion(edits: CanvasAssistantChange[], uiText: ReturnType<typeof useUiText>) {
  const actions = new Set(edits.map(({ target }) => {
    switch (target.kind) {
      case 'add_canvas_card': return uiText('新增卡片')
      case 'delete_card': return uiText('删除卡片')
      case 'connect_cards': return uiText('建立候选连线')
      case 'disconnect_cards': return uiText('断开连线')
      case 'release_binding': return uiText('取消素材采用')
      case 'adopt_first_frame':
      case 'adopt_video_input': return uiText('调整素材绑定')
      default: return uiText('更新{{field}}', { field: fieldLabel(target, uiText) })
    }
  }))
  return uiText('建议{{actions}}。', { actions: [...actions].join('、') })
}

function fieldLabel(target: CanvasAssistantChange['target'], uiText: ReturnType<typeof useUiText>) {
  if (target.kind === 'card_display_title') return uiText('卡面标题')
  if (target.kind === 'reference_name') return uiText('参考名称')
  if (target.kind === 'video_duration') return uiText('时长（秒）')
  if ('field' in target) return uiText(movementFields[target.field])
  if ('field_name' in target) return target.field_name
  return target.kind === 'card_text' ? uiText('文本内容') : uiText('提示词')
}

export function currentText(draft: Record<string, unknown>, edit: CanvasAssistantChange) {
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
