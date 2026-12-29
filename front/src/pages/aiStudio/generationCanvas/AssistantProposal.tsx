import { promptSegmentLabel } from './inputBindings'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { readConfirmationDraft, writeConfirmationDraft } from './assistantConfirmationDraft'
import { buildFileDownloadUrl } from '../assets/utils'
import { TextComparison } from '../../../components/TextComparison'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { Alert, Checkbox, Input, Radio } from 'antd'
import { AuditOutlined } from '@ant-design/icons'
import { WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import type { CanvasAssistantApprovalAudit, CanvasAssistantChange, CanvasAssistantConfirmationChoice, CanvasAssistantEditGroup, CanvasAssistantProposal, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { confirmationGroupScope, confirmationScopeSummary } from './assistantConfirmationScope'
import { AssistantCardSummary } from './AssistantCardSummary'
import { AssistantConfirmationOptions, type ConfirmationFeedbackState, type SubmitConfirmationFeedback, type ConfirmationAction } from './AssistantConfirmationOptions'
import { useConfirmationBatch, type ReadyConfirmationBatch } from './useConfirmationBatch'

type DisplayedAmendment = { approveIndex: number; reviseIndex: number; feedback: string }

export function parseDisplayedAmendment(text: string): DisplayedAmendment | undefined {
  const match = /^第一项同意[，,]\s*第二项(改慢(?:些|一点)?)[。！!]?$/.exec(text)
  if (match) return { approveIndex: 0, reviseIndex: 1, feedback: match[1] }
}

type Decision = 'approve' | 'reject'

export type CardReviewScope = {
  approveDisplayed?: (text: string, amendment?: DisplayedAmendment) => boolean
  displayedScope?: () => string | undefined
  disabled: boolean
  choose?: (action: 'approve' | 'revise', text?: string) => boolean
}

const draftLabels: Record<string, string> = {
  seconds: '时长（秒）', ratio: '画幅', target_ratio: '画幅', count: '图片数量', seed: '随机种子',
  audio: '原生声音', resolution: '分辨率', resolution_profile: '分辨率',
  first_frame: '首帧', last_frame: '尾帧', key_frame: '关键帧', image: '参考图',
  subject_image: '主体图片', subject_video: '主体视频', reference_video: '参考视频', base_video: '原视频',
}

/** A partial change or dynamic reference must not be offered as a full editable draft. */
function wholePrompt(edit: CanvasAssistantChange, document: CanvasDocument) {
  const target = edit.target
  if (target.kind !== 'model_prompt_segment' || !('basis_ids' in target) || !target.basis_ids ||
      target.exclude || target.text_source_id || target.match_text || target.requirement_id) return undefined
  const card = document.cards?.find(item => item.id === edit.card_id)
  if (!card || !card.type?.startsWith('model.')) return undefined
  const parts = 'prompt' in card ? card.prompt?.segments || [] : []
  if (!parts.length && !edit.before) return { text: '', editable: false }
  const part = parts[0]
  if (parts.length !== 1 || part.kind !== 'text' || part.id !== target.segment_id) return undefined
  return { text: part.text || '', editable: true }
}

/** 逐段显示原文和候选，保留文字引用的来源。含引用的候选不能作为纯文本编辑。 */
function referencedDraft(edit: CanvasAssistantChange, document: CanvasDocument) {
  const target = edit.target
  if (target.kind !== 'model_prompt_segment' || !('basis_ids' in target) || !target.basis_ids ||
      target.exclude || target.text_source_id || target.match_text || target.requirement_id) return
  const card = document.cards?.find(item => item.id === edit.card_id)
  if (!card || !('prompt' in card) || !('input_bindings' in card)) return
  const parts = card.prompt?.segments ?? []
  if (!parts.some(part => part.kind === 'reference')) return
  let before = '', after = ''
  for (const part of parts) {
    if (part.kind === 'text') {
      before += part.text ?? ''
      after += part.id === target.segment_id ? edit.after : part.text ?? ''
    } else if (part.kind === 'reference') {
      const label = promptSegmentLabel(document, card, part)
      if (!label) return
      before += label
      after += label
    } else return
  }
  if (parts.some(part => part.kind === 'text' && part.id === target.segment_id)) return { before, after }
}

function DraftPreview({ edit, document, changes = [], candidate }: {
  candidate?: string
  edit: CanvasAssistantChange; document: CanvasDocument; changes?: CanvasAssistantChange[]
}) {
  const uiText = useUiText()
  const preview = edit.prompt_preview
  const target = edit.target
  const label = (key: string) => uiText(draftLabels[key] || key)
  const sourceName = (id: string) => {
    const card = document.cards?.find(item => item.id === id)
    return document.display_titles?.[`card:${id}`] || (card && 'name' in card && card.name) || id
  }
  if (target.kind === 'acceptance_requirement' && 'requirement_id' in target) {
    const name = (id: string) => sourceName(id) === id ? id : sourceName(id) + ' · ' + id
    const removed = new Set(changes.flatMap(({ target }) => 'edge_id' in target ? [target.edge_id] : []))
    const linked = [...(document.edges || []).filter(edge => !removed.has(edge.id)),
      ...changes.flatMap(({ target }) => 'source_card' in target ? [target] : [])]
      .filter(edge => edge.target_port === 'check_basis' && edge.target_card === edit.card_id)
    return <p>{edit.after} · {'sources' in target && target.sources?.length
      ? [uiText('已指定材料'), ...target.sources.map(source => name(source.card_id) + ' · ' +
        uiText('输出 {{position}}', { position: source.position + 1 }))].join(' · ')
      : [uiText('适用于全部关联目标'), ...new Set(linked.map(edge => name(edge.source_card)))].join(' · ')}</p>
  }
  if (!['model_prompt_segment', 'video_prompt_segment'].includes(target.kind) || !('segment_id' in target)) return null
  const whole = wholePrompt(edit, document)
  const comparison = whole ? { before: whole.text, after: candidate ?? edit.after } : referencedDraft(edit, document)
  return <>
    {preview?.shot_card_id && <p>{sourceName(preview.shot_card_id)}{preview.segment_index && ' · ' + uiText('第 {{index}} / {{total}} 段', {
      index: preview.segment_index, total: preview.segment_count,
    })}</p>}
    {comparison ? <TextComparison navigate title={uiText('正文差异')} beforeLabel={uiText('当前正文')}
      afterLabel={uiText('候选正文')} state={comparison} />
      : edit.before && <p>{edit.before} → {'exclude' in target && target.exclude ? uiText('仅本段排除') : edit.after}
      {'text_source_id' in target && target.text_source_id && ' · ' + uiText('动态引用 {{source}}', { source: sourceName(target.text_source_id) })}</p>}
    {preview && candidate === undefined && <details>
      <summary>{uiText('实际提交预览')}</summary>
      <p>{preview.text}</p>
      <dl>
        {'basis_ids' in target && !!target.basis_ids?.length && <><dt>{uiText('创作依据')}</dt><dd>{target.basis_ids.map(sourceName).join(' · ')}</dd></>}
        {preview.model_id && <><dt>{uiText('模型')}</dt><dd>{preview.model_id}</dd></>}
        {Object.entries(preview.parameters).map(([key, value]) => <div key={key}><dt>{label(key)}</dt>
          <dd>{typeof value === 'boolean' ? uiText(value ? '开启' : '关闭') : value}</dd></div>)}
        {Object.entries(preview.uses).map(([id, ports]) => <div key={id}><dt>{sourceName(id)}</dt><dd>{ports.map(label).join(' · ')}</dd></div>)}
      </dl>
      {preview.diagnostics.map((message, index) => <p key={index}>{message}</p>)}
    </details>}
  </>
}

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
      <DraftPreview edit={proposal} document={current() as CanvasDocument} />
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

const approvalGroupId = (group: CanvasAssistantEditGroup) => group.id

export type ApprovalBatchSelection = {
  submissionId: string
  groupIds: string[]
  choices: CanvasAssistantConfirmationChoice[]
  lines: string[]
  complete: () => void
}

/** Select independent groups while preserving a single save and undo for the chosen set. */
export function AssistantEditGroups({ onManual, groups, previousGroup, versionOf, undone, current, editDisabled, placement,
  readOnly = false, historical = false, audit, cardTitles, generationCount = 0, reviewStorageKey, onReviewScopeChange, onBatchReady, onFeedback, feedbackState }: {
  onManual?: (groupIds: string[], cardId: string, text: string) => Promise<void>
  groups: CanvasAssistantEditGroup[]
  previousGroup?: CanvasAssistantEditGroup
  versionOf?: (group: CanvasAssistantEditGroup) => string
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
  const reviewHeading = useRef<HTMLHeadingElement | null>(null)
  const reviewContent = useRef<HTMLElement>(null)
  const currentDraft = current()
  const document = currentDraft as CanvasDocument
  const pending = useMemo(() => groups.filter(group => groupIsPending(group, audit)), [groups, audit])
  const batchReview = !!onBatchReady && pending.length > 0
  const visible = !placement || (placement.open && !!placement.target)
  const batch = useConfirmationBatch<CanvasAssistantConfirmationChoice, CanvasAssistantEditGroup>({
    storageKey: onBatchReady ? reviewStorageKey : undefined, visible: visible && batchReview, pendingGroups: pending,
    groupId: approvalGroupId, reviewCards: readOnly ? () => [] : reviewableCards, onReady: presentBatch,
  })
  const activeReview = batchReview ? batch.card : undefined
  const activeCardId = activeReview?.[0]
  const [overview, setOverview] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  // 集中核对只使用同一提案的完整待定组，互斥正文仍须逐卡选择。
  const version = pending.length ? versionOf?.(pending[0]) : undefined
  const canCombine = batch.index === 0 && batch.count > 1 && !generationCount && !batch.feedback && version &&
    batch.groups.length === pending.length && pending.every(group => versionOf?.(group) === version) &&
    reviewableCards(pending).every(([id, items]) => items.filter(group => group.edits.length === 1 &&
      group.edits[0].card_id === id && wholePrompt(group.edits[0], document)).length < 2)
  const scopeKey = canCombine ? JSON.stringify([version, pending.map(group => group.id)]) : undefined
  const combined = !!scopeKey && overview === scopeKey
  const activeGroups = combined ? pending : activeReview?.[1] ?? []
  const [approvalText, setApprovalText] = useState<string>()
  const activeFeedback = batch.feedback
  const [exclusions, setExclusions] = useState<string[]>([])
  const exclusionKey = (group: CanvasAssistantEditGroup) => JSON.stringify([versionOf?.(group), group.id])
  const excluded = (group: CanvasAssistantEditGroup) => exclusions.includes(exclusionKey(group))
  const prompts = activeGroups.filter(group => group.edits.length === 1
    && group.edits[0].card_id === activeCardId && wholePrompt(group.edits[0], document))
  const alternatives = prompts.length > 1
  // 只允许取舍服务端划分的整组。多份正文仍走互斥选择。
  const selectable = !alternatives && (activeGroups.length > 1 || (!!scopeKey && !!exclusions.length) || activeGroups.some(excluded))
  const independent = alternatives ? activeGroups.filter(group => !prompts.includes(group)) : []
  const [included, setIncluded] = useState<string[]>([])
  const [choice, setChoice] = useState<string>()
  const selectedGroups = activeGroups.filter(group => alternatives
    ? group.id === choice || (independent.includes(group) && included.includes(group.id))
    : !selectable || !excluded(group))
  const affected = new Set(selectedGroups.flatMap(group =>
    [...confirmationGroupScope({ group }, document, id => id).affected.keys()]))
  const noneSelected = (alternatives || selectable) && !selectedGroups.length
  const [draft, setDraft] = useState<{ key: string; text: string }>()
  const [applying, setApplying] = useState(false)
  const single = alternatives ? prompts.find(group => group.id === choice)
    : groups.length === 1 && activeGroups[0]?.edits.length === 1 ? activeGroups[0] : undefined
  const edit = single?.edits[0]
  const whole = edit && wholePrompt(edit, document)
  const canEdit = !!onManual && !generationCount && !activeFeedback && whole?.editable && whole.text === edit?.before
  const draftKey = JSON.stringify([single?.id, edit?.card_id, edit?.target, edit?.before, edit?.after])
  const editing = draft?.key === draftKey
  useLayoutEffect(() => {
    if (visible && activeCardId && !activeFeedback) reviewHeading.current?.focus()
  }, [activeCardId, visible, activeFeedback, combined])
  useLayoutEffect(() => {
    const content = reviewContent.current
    if (!combined || !visible || !content) return
    const check = () => setExpanded(!content.querySelector('details:not([open])'))
    check()
    content.addEventListener('toggle', check, true)
    return () => content.removeEventListener('toggle', check, true)
  }, [combined, visible, scopeKey])
  useLayoutEffect(() => {
    if (!activeReview || !visible) return
    onReviewScopeChange?.({ disabled: editDisabled || editing || noneSelected || !!activeFeedback,
      displayedScope: () => {
        const content = reviewContent.current
        const version = versionOf?.(activeGroups[0])
        if (!content || !version || generationCount || batch.needsNewFinalChoice ||
          activeGroups.some(group => versionOf?.(group) !== version || groupHasChanged(group)) ||
          content.querySelector('details:not([open])')) return undefined
        return JSON.stringify([version, activeCardId, activeGroups.map(group => group.id), selectedGroups.map(group => group.id)])
      },
      approveDisplayed,
      choose: (action, text) => {
        if (combined || editDisabled || editing || activeFeedback || noneSelected) return false
        // 简短同意只针对唯一待办，不能替其他卡作选择。
        if (action === 'approve' && text && (pending.length !== 1 || batch.count !== 1)) return false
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

  function presentBatch({ choices, submissionId, complete }: ReadyConfirmationBatch<CanvasAssistantConfirmationChoice>) {
    const chosenGroups = groups.filter(group => choices[group.id])
    if (!chosenGroups.length) return
    onBatchReady?.({
      submissionId,
      groupIds: chosenGroups.map(group => group.id),
      choices: chosenGroups.map(group => choices[group.id]),
      lines: approvalText ? [approvalText] : chosenGroups.map(group => {
        const { action, feedback } = choices[group.id]
        const name = uiText(cardName(primaryCard(group)))
        const operation = uiText(group.title)
        return uiText(action === 'approve' ? '{{name}}：批准' : action === 'reject' ? '{{name}}：拒绝' : '{{name}}：修订 · {{feedback}}', {
          name: name === operation ? name : name + ' · ' + operation, feedback: feedback ?? '',
        })
      }),
      complete,
    })
  }

  function approveDisplayed(text: string, amendment?: DisplayedAmendment) {
    if (!reviewContent.current || !onBatchReady || alternatives || noneSelected || editDisabled || editing || activeFeedback ||
      activeGroups.some(groupHasChanged) || reviewContent.current.querySelector('details:not([open])')) return false
    // 序号绑定集中核对中的原始展示顺序。未提及的组保持待办。
    if (amendment) {
      const first = activeGroups[amendment.approveIndex]
      const second = activeGroups[amendment.reviseIndex]
      if (!combined || !selectedGroups.includes(first) || !selectedGroups.includes(second)) return false
      onBatchReady({
        submissionId: crypto.randomUUID(),
        groupIds: [first.id, second.id],
        choices: [
          { group_id: first.id, action: 'approve' },
          { group_id: second.id, action: 'revise', card_id: primaryCard(second), feedback: amendment.feedback },
        ],
        lines: [text],
        complete: () => { setExclusions([]); setOverview(undefined) },
      })
      return true
    }
    // 已开始逐卡核对时，沿用此前的明确选择。首卡独立确认不代签后续待办。
    if (batch.index > 0) chooseBatchCard('approve')
    else onBatchReady({
      submissionId: crypto.randomUUID(),
      groupIds: activeGroups.map(group => group.id),
      choices: activeGroups.map(group => ({ group_id: group.id, action: selectedGroups.includes(group) ? 'approve' : 'reject' })),
      lines: [text],
      complete: () => { setExclusions([]); setOverview(undefined) },
    })
    return true
  }

  function chooseBatchCard(action: ConfirmationAction, feedback?: string) {
    if (!activeReview || editDisabled) return
    setApprovalText(action === 'approve' ? feedback : undefined)
    batch.choose((group, cardId) => {
      if (!selectedGroups.includes(group)) return { group_id: group.id, action: 'reject' }
      return { group_id: group.id, action, ...(action === 'revise' ? { card_id: cardId, feedback } : {}) }
    })
  }

  function groupHasChanged(group: CanvasAssistantEditGroup) {
    return group.edits.some(edit => {
      const { target } = edit
      return (target.kind === 'card_text' || target.kind === 'card_display_title' || target.kind === 'reference_name' || target.kind === 'video_duration' || 'field_name' in target || 'segment_id' in target)
        && !newCards.has(edit.card_id) && currentText(currentDraft, edit) !== edit.before
    })
  }

  const groupDetails = (batchReview && placement ? activeGroups : groups).map(group => {
    const version = batchReview && placement && versionOf?.(group)
    const isPending = pending.includes(group)
    const outcome = [...(audit ?? [])].reverse().find(entry => entry.group_ids?.includes(group.id))?.outcome
    const conflict = isPending && groupHasChanged(group)
    return <div key={group.id} className="canvas-assistant-edit-group">
      <details key={activeReview ? activeReview[0] : undefined}
        open={!batchReview && (outcome === 'conflict' || (isPending && (group.id === firstGroupId || conflict)))}>
        <summary title={version || undefined}>{version ? <>{uiText(group.title)} · {uiText('待审版本 {{version}} · {{count}} 项', {
          version: version.slice(0, 8), count: group.edits.length,
        })} · {uiText('查看差异')}</> : isPending ? readOnly ? uiText(group.title) : conflict ? uiText('与当前画布冲突') : uiText('查看差异')
          : <>{uiText(group.title)} · <span>{uiText(group.state === 'applied' ? (undone.includes(group.id) ? '曾写入，后已撤销' : '已写入画布')
            : outcome === 'approved' ? '已批准，等待执行'
            : outcome === 'failed' ? '执行失败' : outcome === 'blocked' ? '执行受阻'
            : outcome === 'conflict' ? '与当前画布冲突'
            : group.state === 'rejected' ? '建议已拒绝' : '建议已被修订替代')}</span></>}</summary>
        {group.edits.map((edit, index) => {
          const { target } = edit
          // 组内修订按原操作位置替换，卡片和目标类型必须仍匹配。
          const prior = previousGroup?.id === group.id ? previousGroup.edits[index] : undefined
          const previous = prior && prior.card_id === edit.card_id && prior.target.kind === target.kind && prior.after !== edit.after
            ? <><dt>{uiText('修订前建议')}</dt><dd>{prior.after || '—'}</dd></> : null
          if (target.kind === 'chapter_scene') return <dl key={edit.card_id}>
            {edit.before && <><dt>{uiText('原值')}</dt><dd>{edit.before}</dd></>}
            <dt>{uiText('拟议值')}</dt><dd>{edit.after}</dd>
          </dl>
          if ('use' in target) return <dl key={target.identity}>
            <dt>{uiText(target.use.kind === 'use_video_text' ? '采用文本描述' : '采用角色主体图')}</dt>
            <dd>{target.use.source_card} → {target.use.target_card}</dd>
            {target.use.kind === 'use_video_character' && <dd>{target.file_id && <img width={56} height={56}
              loading="lazy" alt={target.use.subject_name} src={buildFileDownloadUrl(target.file_id)} />} {target.use.subject_name}</dd>}
            <dt>{uiText('原生成正文')}</dt><dd>{edit.before || '—'}</dd>
            <dt>{uiText('采用后的生成正文')}</dt><dd>{edit.after || '—'}</dd>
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
            {previous}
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
              {previous}
              {!removal && <><dt>{uiText('拟议值')}</dt><dd>{edit.after}</dd></>}
            </dl>
            <DraftPreview edit={edit} document={document} changes={group.edits} />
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
    {activeReview && <WorkbenchChatDecision title={combined ? uiText('集中核对') : uiText(cardName(activeReview[0]))} kind={kind}
      ariaLabel={uiText('修改建议')} headingRef={element => {
        reviewHeading.current = element
        if (element) element.dataset.approvalReviewHeading = ''
      }} meta={combined ? uiText('共 {{count}} 组改动', { count: activeGroups.length })
        : uiText('第 {{step}} / {{total}} 张', { step: batch.index + 1, total: batch.count })}>
      {scopeKey && <WorkbenchButton size="small" variant="quiet" disabled={editDisabled}
        onClick={() => { setOverview(combined ? undefined : scopeKey); setExpanded(false) }}>
        {uiText(combined ? '逐卡核对' : '集中核对')}
      </WorkbenchButton>}
      <section ref={reviewContent} className="canvas-assistant-confirmation-content" key={combined ? scopeKey : activeCardId}>
        {!combined && <>
          <strong>{uiText('当前问题')}</strong>
          <p className="canvas-assistant-confirmation-summary">{activeGroups.some(groupHasChanged) && uiText('画布内容已变化') + ' · '}
            {uiText(activeGroups[0].title)}
            {activeGroups.length > 1 && ' · ' + uiText('共 {{count}} 组改动', { count: activeGroups.length })}</p>
          <strong>{uiText('模型建议')}</strong>
          <p className={activeGroups.some(group => group.edits.some(edit => edit.target.kind === 'chapter_scene'))
            ? undefined : 'canvas-assistant-confirmation-summary'}>{activeGroups.find(group => group.suggestion)?.suggestion
            || proposalSuggestion(activeGroups.flatMap(group => group.edits), uiText)}</p>
        </>}
        {selectable && <>
          <small>{uiText(combined ? '请展开所有差异。提交时将拒绝未勾选的组。' : '仅采用或修订勾选的改动组，未勾选的组将被拒绝。')}</small>
          {activeGroups.map(group => <div key={group.id}>
            <Checkbox disabled={editDisabled || !!activeFeedback} checked={!excluded(group)}
              onChange={event => setExclusions(event.target.checked
                ? exclusions.filter(key => key !== exclusionKey(group)) : [...exclusions, exclusionKey(group)])}>
              {uiText('采用{{title}}', { title: group.title })}
            </Checkbox>
            {group.edits.map(item => <DraftPreview key={JSON.stringify([item.card_id, item.target])}
              edit={item} document={document} changes={group.edits} />)}
          </div>)}
        </>}
        {alternatives && <Radio.Group value={choice} disabled={editing || editDisabled || !!activeFeedback}
          onChange={event => setChoice(event.target.value)}>
          <p>{uiText('请选择一份正文，采用时将拒绝其余候选。')}</p>
          {prompts.map(group => <div key={group.id}>
            <Radio value={group.id}>{group.title}</Radio>
            <DraftPreview candidate={editing && group === single ? draft.text : undefined} edit={group.edits[0]} document={document} />
          </div>)}
        </Radio.Group>}
        {!editing && independent.length > 0 && <>
          <small>{uiText('其他改动需单独勾选，未选的改动将被拒绝。')}</small>
          {independent.map(group => <div key={group.id}>
            <Checkbox disabled={editDisabled || !!activeFeedback} checked={included.includes(group.id)}
              onChange={event => setIncluded(event.target.checked ? [...included, group.id] : included.filter(id => id !== group.id))}>
              {uiText('采用{{title}}', { title: group.title })}
            </Checkbox>
            {group.edits.map(item => <p key={JSON.stringify([item.card_id, item.target])}>
              {fieldLabel(item.target, uiText)} · {item.before} → {item.after}
            </p>)}
          </div>)}
        </>}
        {!selectable && !alternatives && activeGroups.flatMap(group => group.edits).filter(edit => edit.card_id === activeReview[0] && ['model_prompt_segment', 'video_prompt_segment', 'acceptance_requirement'].includes(edit.target.kind))
          .map(edit => <DraftPreview key={JSON.stringify(edit.target)} candidate={editing ? draft.text : undefined} edit={edit} document={document} changes={activeGroups.flatMap(group => group.edits)} />)}
        {activeGroups.flatMap(group => group.edits).map(edit => 'affected_shots' in edit.target &&
          edit.target.affected_shots.length > 0 && <details key={edit.card_id}>
            <summary>{uiText('核对受影响的镜头')}</summary>
            <p>{edit.before}</p>
            {edit.target.affected_shots.map(id => {
              const shot = document.cards?.find(card => card.id === id)
              return <p key={id}>{shot && 'visible_result' in shot ? shot.name + ' · ' + shot.visible_result?.text : id}</p>
            })}
          </details>)}
        <strong>{uiText('影响范围')}</strong>
        {combined ? <>
          <p>{uiText('采用 {{groups}} 组 · {{edits}} 项操作 · 影响 {{cards}} 张卡', {
            groups: selectedGroups.length, edits: selectedGroups.flatMap(group => group.edits).length, cards: affected.size,
          })}</p>
          {selectedGroups.map(group => <p key={group.id}>{cardName(primaryCard(group))} · {uiText(group.title)} · {
            confirmationScopeSummary([{ group }], primaryCard(group), document, uiText)}</p>)}
          {activeGroups.some(groupHasChanged) && <p>{uiText('画布内容已变化')}</p>}
        </> : <p>{confirmationScopeSummary(activeGroups.map(group => ({ group })), activeReview[0], document, uiText, generationCount)}</p>}
        {groupDetails}
      </section>
      {batch.needsNewFinalChoice && <small>{uiText('待确认范围已变化，请重新核对最后一张卡。')}</small>}
      {combined ? <WorkbenchButton variant="primary" disabled={editDisabled || !expanded || noneSelected || activeGroups.some(groupHasChanged)}
        onClick={() => approveDisplayed(uiText('确认所选改动'))}>{uiText('确认所选改动')}</WorkbenchButton>
      : editing && single && edit && onManual ? <>
        <p>{uiText('修改主体提示词可能改变分镜表达。镜头卡内容保持不变。')}</p>
        {alternatives && <p>{uiText('拒绝本卡全部原稿，仅保存编辑后的正文。其他改动仍需另行核对。')}</p>}
        <Input.TextArea aria-label={uiText('编辑候选正文')} value={draft.text} disabled={applying}
          onChange={event => setDraft({ key: draftKey, text: event.target.value })} />
        <WorkbenchButton variant="quiet" disabled={applying} onClick={() => setDraft(undefined)}>{uiText('取消编辑')}</WorkbenchButton>
        <WorkbenchButton variant="primary" loading={applying}
          disabled={!canEdit || editDisabled || !draft.text.trim() || draft.text === edit.before || draft.text === edit.after}
          onClick={async () => {
            setApplying(true)
            try {
              await onManual(alternatives ? prompts.map(group => group.id) : [single.id], edit.card_id, draft.text)
            } finally { setApplying(false) }
          }}>{uiText('拒绝原建议并采用编辑稿')}</WorkbenchButton>
      </> : <>
        {canEdit && edit && <WorkbenchButton variant="quiet" disabled={editDisabled}
          onClick={() => setDraft({ key: draftKey, text: edit.after })}>{uiText('编辑候选')}</WorkbenchButton>}
        <AssistantConfirmationOptions approveDisabled={noneSelected} key={activeReview[0]} count={batch.count}
          feedbackKey={JSON.stringify([activeReview[0], ...selectedGroups.map(group => group.id)])}
          last={batch.last}
          disabled={editDisabled} note={activeFeedback?.text} submission={activeFeedback?.submission}
          onNote={batch.setFeedback}
          onChoose={chooseBatchCard} feedbackState={feedbackState}
          onFeedback={onFeedback && !noneSelected
            ? (text, requestId) => onFeedback(activeReview[0], selectedGroups.map(group => group.id), text, requestId)
            : undefined} />
      </>}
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
  if (edits.length === 1 && edits[0].target.kind === 'chapter_scene') return edits[0].after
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

export function fieldLabel(target: CanvasAssistantChange['target'], uiText: ReturnType<typeof useUiText>) {
  if (target.kind === 'acceptance_requirement') return uiText('验收要求')
  if (target.kind === 'card_display_title') return uiText('卡面标题')
  if (target.kind === 'reference_name') return uiText('参考名称')
  if (target.kind === 'video_duration') return uiText('时长（秒）')
  if ('field_name' in target) return target.field_name
  return target.kind === 'card_text' ? uiText('文本内容') : uiText('提示词')
}

export function currentText(draft: Record<string, unknown>, edit: Pick<CanvasAssistantChange, 'target' | 'card_id'>) {
  const { target } = edit
  const document = draft as CanvasDocument
  const cardId = edit.card_id
  const card = document.cards?.find(item => item.id === cardId)
  if ('requirement_id' in target && !('segment_id' in target)) return card && 'acceptance_requirements' in card ? card.acceptance_requirements?.find(item => item.id === target.requirement_id)?.content || '' : card ? '' : undefined
  if (target.kind === 'card_display_title') return card ? document.display_titles?.[`card:${cardId}`] ?? '' : undefined
  if (target.kind === 'video_duration' && card && 'config' in card && 'seconds' in (card.config ?? {})) {
    return String((card.config as { seconds?: number }).seconds ?? '')
  }
  if (target.kind === 'reference_name') return card && 'name' in card ? card.name : undefined
  if (target.kind === 'card_text') return card && 'text' in card ? card.text : undefined
  if ('field_name' in target) {
    if (!card) return undefined
    const fields = card as Record<string, { text?: string }> | undefined
    return fields?.[target.field_name]?.text
  }
  if ('segment_id' in target && card && 'prompt' in card) {
    const part = card.prompt?.segments?.find(item => 'id' in item && item.id === target.segment_id)
    if (!card.prompt?.segments?.length && 'basis_ids' in target && target.basis_ids) return ''
    if (part?.kind === 'reference') {
      const binding = card.input_bindings?.find(item => item.id === part.binding_id)
      const source = document.cards?.find(item => item.id === binding?.source.card_id)
      return source && 'text' in source ? source.text : undefined
    }
    if (part && 'text' in part) {
      if ('match_text' in target && target.match_text && part.text?.split(target.match_text).length === 2) return target.match_text
      return part.text
    }
  }
}
