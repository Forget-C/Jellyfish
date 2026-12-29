import { AssistantShotSelection } from './AssistantShotSelection'
import { assistantReferences, type AssistantReference } from './assistantReferences'
import { chapterLocation } from '../directing/chapterNavigation'
import { DiscussionText, pairedConversation } from '../chapter/components/PairedConversation'
import { ChapterDestination } from './ChapterDestination'
import type { AskCheckRepair, WritePrompt } from './PromptEditingContext'
import { assistantSkillDetails, AssistantSkillDetails } from './AssistantSkillDetails'
import { type Ref, useImperativeHandle, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpOutlined, CommentOutlined, CloseOutlined, MessageOutlined, StopOutlined } from '@ant-design/icons'
import { Alert, Input, Select, Spin, type InputRef } from 'antd'
import { Sender, Suggestion, ThoughtChain } from '@ant-design/x'
import { WorkbenchChatCopy, WorkbenchChatReplyFooter, WorkbenchChatStatus, WorkbenchChatToolCalls } from '../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchChatChoice, WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import { useWorkbenchChatToolActivity, useWorkbenchChatToolDisclosure } from '../../../components/workbench/WorkbenchChatToolActivity'
import { WorkbenchConversation } from '../../../components/workbench/WorkbenchConversation'
import { WorkbenchConversationReset } from '../../../components/workbench/WorkbenchConversationReset'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { bindChatSession, chatClient } from '../../../services/chatSession'
import { useChatCompaction } from '../../../services/chatCompaction'
import { useChatTurnLifecycle } from '../../../services/chatTurnLifecycle'
import { canvasAssistantLifecycle } from './canvasAssistantLifecycle'
import { ApiError, LlmService, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasSnapshot, CanvasDocument, CanvasAssistantConfirmationChoice, CanvasAssistantDraftContext, CanvasAssistantExchange, CanvasAssistantGroupReference, CanvasAssistantLayout, CanvasAssistantMessage, CanvasAssistantVersionConfirmationChoice, ModelRead } from '../../../services/generated'
import { parseDisplayedAmendment, AssistantEditGroups, AssistantProposal, groupIsPending, type ApprovalBatchSelection, type CardReviewScope } from './AssistantProposal'
import { AssistantMarkdown } from './AssistantMarkdownTable'
import { AssistantProposalResult } from './AssistantProposalResult'
import { AssistantConfirmationResult } from './AssistantConfirmationResult'
import type { ConfirmationFeedbackState, SubmitConfirmationFeedback } from './AssistantConfirmationOptions'
import type { ConflictBatchSelection, ConflictReviewScope } from './AssistantWriteConflicts'
import { readConflictSubmission, writeConflictSubmission, type ConflictSubmission } from './assistantConflictSubmission'
import { clearRetiredConfirmationDrafts, reviewKey, writeConfirmationDraft } from './assistantConfirmationDraft'
import { AssistantLayout } from './AssistantLayout'
import type { AssistantLayoutOutcome } from './assistantLayoutEditor'
import { AssistantDraftNotice } from './AssistantDraftNotice'
import { AssistantGeneration } from './AssistantGeneration'
import { AssistantActionSummary } from './AssistantActionSummary'
import { useUiText } from '../../../uiText'
import { CanvasAssistantAttachments, CanvasAssistantEvidence, type PendingReference } from './CanvasAssistantAttachments'
import { readDraftAssistant } from './draftAssistant'
import { proposalHighlight, type AssistantHighlight } from './assistantHighlight'
import { readCardReference } from './cardClipboard'
import './canvasAssistant.css'

function confirmationKind(text: string) {
  if (/^(可以|同意)[。！!]?$/.test(text)) return 'single'
  if (/^全部同意[。！!]?$/.test(text)) return 'displayed'
  if (/^(全部确认|同意全部)[。！!]?$/.test(text)) return 'all'
  if (/^确认[。！!]?$/.test(text)) return 'selected'
  if (/^写入画布[。！!]?$/.test(text)) return 'write'
  if (/^确认[，,]\s*(不过|但是|但)\s*.+/.test(text)) return 'revise'
  return undefined
}

/** Nonmodal conversation for one saved canvas. Closing it keeps the draft and in-flight reply. */
const assistantPhaseLabels = {
  waiting_model: '等待模型响应',
  reasoning: '模型正在思考',
  generating_proposal: '正在生成画布提案',
  validating_proposal: '正在校验提案',
} as const

type AssistantSendError = 'text' | 'tools' | 'reply' | 'context-limit' | 'target' | 'proposal' | 'timeout' | 'model' | 'media-input' | 'stale-preview' | 'stale-confirmation'
type ReadyCanvasConfirmation = (ApprovalBatchSelection | ConflictBatchSelection |
  (ApprovalBatchSelection & { versionChoices: CanvasAssistantVersionConfirmationChoice[] })) & { sourceId: string }

function confirmationTranscript(lines: string[], omitted: string) {
  const text = lines.join('\n')
  if (Array.from(text).length <= 16000) return text
  const clipped = lines.map(line => {
    const characters = Array.from(line)
    return characters.length > 400 ? characters.slice(0, 399).join('').trimEnd() + '…' : line
  }).join('\n')
  return Array.from(clipped).slice(0, 15999 - Array.from(omitted).length).join('').trimEnd() + '\n' + omitted
}

function assistantSendError(detail: unknown): AssistantSendError {
  switch (detail) {
    case 'ASSISTANT_TOOL_CALLING_REQUIRED': return 'tools'
    case 'ASSISTANT_TEXT_CAPABILITY_REQUIRED': return 'text'
    case 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED': return 'context-limit'
    case 'CANVAS_TARGET_UNRESOLVED': return 'target'
    case 'ASSISTANT_PROPOSAL_INVALID': return 'proposal'
    case 'ASSISTANT_MODEL_TIMEOUT': return 'timeout'
    case 'ASSISTANT_MODEL_INPUT_UNSUPPORTED': return 'media-input'
    case 'ASSISTANT_MODEL_FAILED': return 'model'
    default: return 'reply'
  }
}

export function CanvasAssistant({ viewingRun, openControl, prepareCard, selectionRuns, selectShot, draftComparison, outputs, applyManual, writePrompt, askRepair, basisAnalysis, canvasId, projectId, storyboard, cards, cardTitles, localDraft, saveForAssistant, draftPromoting, selectedCards, readDraft, approve, recoverApproval: savedRecovery, onConversationReset, approvalDisabled, hasLayoutReceipt, applyLayout, openRun, highlight, onHighlight, onLocate, document, assistantUndone }: {
  outputs?: CanvasSnapshot['current_outputs']
  canvasId: string
  applyManual: (cardId: string, text: string) => Promise<boolean>
  writePrompt?: Ref<WritePrompt>
  askRepair?: Ref<AskCheckRepair>
  basisAnalysis?: Ref<(cardId: string, sourceId: string) => void>
  assistantUndone: string[]
  document: CanvasDocument
  viewingRun: boolean
  openControl?: () => void
  prepareCard?: (cardId: string) => void
  selectionRuns?: CanvasSnapshot['runs']
  selectShot?: (update: (current: CanvasDocument) => CanvasDocument) => void
  draftComparison?: { saved: CanvasDocument; cards: NonNullable<CanvasDocument['cards']>; failed: boolean; conflict: boolean }
  highlight?: AssistantHighlight
  onHighlight: (highlight: AssistantHighlight) => void
  onLocate: (cardId: string) => void
  projectId: string
  storyboard: boolean
  cardTitles: Readonly<Record<string, string>>
  cards: NonNullable<CanvasDocument['cards']>
  localDraft?: boolean
  saveForAssistant: () => Promise<number | undefined>
  draftPromoting?: boolean
  selectedCards: string[]
  approve: (sourceId: string, conversationGeneration: number, groupIds?: string[], automatic?: boolean, approveLayout?: boolean, reviewCard?: string, confirmationText?: string, confirmationChoices?: CanvasAssistantConfirmationChoice[], versionChoices?: CanvasAssistantVersionConfirmationChoice[], confirmationId?: string) => Promise<boolean>
  recoverApproval?: { sourceId: string; submissionId: string; retry: () => Promise<boolean> }
  onConversationReset: (generation: number, turnIds: string[]) => void
  approvalDisabled: boolean
  hasLayoutReceipt: (sourceId: string) => boolean
  applyLayout: (sourceId: string, proposal: CanvasAssistantLayout, claim: () => Promise<boolean>) => Promise<AssistantLayoutOutcome>
  openRun: (runId: string) => void
  readDraft: () => Pick<CanvasAssistantDraftContext, 'draft' | 'revision' | 'layout_positions'>
}) {
  const uiText = useUiText()
  const trigger = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const adapter = useMemo(() => canvasAssistantLifecycle(projectId), [projectId])
  const lifecycle = useChatTurnLifecycle(open && !localDraft ? canvasId : undefined, adapter)
  const {snapshot, refresh} = lifecycle
  const observedConversation = useRef<{ canvasId: string; generation: number }>()
  const lastGeneration = observedConversation.current?.canvasId === canvasId ? observedConversation.current.generation : undefined
  const conversationGeneration = snapshot?.conversation_generation ?? lastGeneration ?? 0
  const isCurrentConversation = () => {
    const current = lifecycle.getState().snapshot
    if (current) return current.session_id === canvasId && (current.conversation_generation ?? 0) === conversationGeneration
    const observed = observedConversation.current
    return !observed || observed.canvasId === canvasId && observed.generation === conversationGeneration
  }
  const recoverApproval = conversationGeneration === 0 || snapshot?.turns.some(turn => turn.request_id === savedRecovery?.sourceId)
    ? savedRecovery : undefined
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState<string>()
  const [turns, setTurns] = useState<CanvasAssistantExchange[]>()
  const [retryLoad, setRetryLoad] = useState(0)
  const historyError = !!lifecycle.error && !snapshot
  const panelOpen = useRef(false)
  // 查看运行时保留原回复和选片展开位置，隐藏期间不接续审批。
  const runOrigin = useRef<HTMLElement>()
  const inspectRun = (runId: string) => {
    runOrigin.current = window.document.activeElement as HTMLElement
    if (preparing) pending.current = undefined
    panelOpen.current = false
    openRun(runId)
  }
  useEffect(() => {
    if (viewingRun || !runOrigin.current) return
    const origin = runOrigin.current
    runOrigin.current = undefined
    panelOpen.current = open
    if (open && origin.isConnected) origin.focus({ preventScroll: true })
  }, [viewingRun, open])
  const [draft, setDraft] = useState('')
  const [repairSource, setRepairSource] = useState<string>()
  const [cardReferences, setCardReferences] = useState<string[]>([])
  const [externalReferences, setExternalReferences] = useState<Record<string, string[]>>({})
  const [externalGroups, setExternalGroups] = useState<Record<string, CanvasAssistantGroupReference[]>>({})
  const [referenceGroups, setReferenceGroups] = useState<{ id: string; name: string; members: string[] }[]>([])
  const [browseReferences, setBrowseReferences] = useState(false)
  const options = useMemo(() => assistantReferences(document, selectionRuns, uiText), [document, selectionRuns, uiText])
  const [pins, setPins] = useState<AssistantReference[]>([])
  const referenceIds = [...new Set([...cardReferences, ...referenceGroups.flatMap(group => group.members),
    ...pins.flatMap(pin => pin.members)])]
  const referenceIsMissing = referenceIds.some(id => !cards.some(card => card.id === id))
    || pins.some(pin => !options.some(option => option.value === pin.value))
  const addCardReferences = (ids: string[]) => {
    setCardReferences(previous => [...new Set([...previous, ...ids])])
    pending.current = undefined
  }
  const [referenceFiles, setReferenceFiles] = useState<PendingReference[]>([])
  const attachmentIds = [...new Set([...referenceFiles.map(file => file.id), ...pins.flatMap(pin => pin.file ? [pin.file] : [])])]
  const [uploadingReference, setUploadingReference] = useState(false)
  const [confirmationHint, setConfirmationHint] = useState<string>()
  const fileReview = useRef<HTMLElement | null>(null)
  const fileList = useRef<HTMLElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const [approvalBatch, setApprovalBatch] = useState<ReadyCanvasConfirmation>()
  const [recoveryBatch, setRecoveryBatch] = useState(() => localDraft ? undefined : readConflictSubmission(canvasId, projectId))
  const [submittingBatch, setSubmittingBatch] = useState(false)
  const [approvalBatchError, setApprovalBatchError] = useState(false)
  const batchSubmit = useRef<HTMLElement>(null)
  const automaticallySubmitted = useRef<string>()
  const completedSubmissions = useRef(new Set<string>())
  const submissionInFlight = useRef(false)
  const recoverableSubmission = recoverApproval?.submissionId
  const recoveryDeferred = recoveryBatch?.deferred === true
  useLayoutEffect(() => {
    if (open && !recoveryDeferred && !submittingBatch && (approvalBatchError || recoveryBatch || recoverableSubmission)) batchSubmit.current?.focus()
  }, [open, approvalBatchError, recoveryBatch, recoveryDeferred, submittingBatch, recoverableSubmission])
  const [sendError, setSendError] = useState<AssistantSendError>()
  const [failedReplyId, setFailedReplyId] = useState<string>()
  const [preparing, setSending] = useState(false)
  const sending = preparing || lifecycle.commandPending
  const draftLocked = (lifecycle.busy || preparing) && !lifecycle.reconnecting && !lifecycle.uncertain
  const [stopping, setStopping] = useState<string>()
  const [stopError, setStopError] = useState(false)
  const [modelId, setModelId] = useState<string | null>(null)
  const [defaultModelId, setDefaultModelId] = useState<string | null>(null)
  const [models, setModels] = useState<ModelRead[]>([])
  const [savingModel, setSavingModel] = useState(false)
  const [modelError, setModelError] = useState(false)
  const [automaticApproval, setAutomaticApproval] = useState(false)
  const [savingApproval, setSavingApproval] = useState(false)
  const [approvalError, setApprovalError] = useState(false)
  const pending = useRef<CanvasAssistantMessage>()
  const pendingRejections = useRef(new Map<string, { decision_id: string; expected_revision: number }>())
  const rejectProposal = async (sourceId: string, groupIds?: string[]) => {
    const key = JSON.stringify([canvasId, sourceId, groupIds ? [...groupIds].sort() : []])
    const decision = pendingRejections.current.get(key) ?? {
      decision_id: crypto.randomUUID(), expected_revision: readDraft().revision,
    }
    pendingRejections.current.set(key, decision)
    const { data } = await chatClient.canvasDecide({
      canvasId, projectId, sourceId, xConversationGeneration: conversationGeneration,
      requestBody: { ...decision, action: 'reject', group_ids: groupIds },
    })
    if (data) pendingRejections.current.delete(key)
    return !!data
  }
  const sendingNow = useRef(false)
  const cardReviewScopes = useRef(new Map<string, CardReviewScope>())
  const previewReviewScopes = useRef(new Map<string, CardReviewScope>())
  const conflictReviewScopes = useRef(new Map<string, ConflictReviewScope>())
  const holdTextConfirmation = () => {
    setConfirmationHint(uiText('请在当前确认卡中选择，完成核对后统一提交。'))
  }
  const transcript = (lines: string[]) => confirmationTranscript(lines, uiText('部分修订意见过长，已完整提交。'))
  const pendingServerRequest = snapshot?.pending_request
  const liveRequest = pendingServerRequest
  const progress = snapshot?.pending_progress
  const completedCalls = progress?.tool_calls?.filter(call => call.state === 'completed') ?? []
  const toolActivity = useWorkbenchChatToolActivity(progress?.tool_calls)
  const toolDisclosure = useWorkbenchChatToolDisclosure(canvasId)
  const pendingQuestion = snapshot?.pending_question
  const compactionAvailable = !localDraft && snapshot?.capabilities.includes('compact')
  const compactionBlocked = !!(pendingServerRequest || pendingQuestion || snapshot?.queue?.length || sending || lifecycle.busy)
  const compaction = useChatCompaction('canvas', compactionAvailable ? canvasId : undefined, compactionBlocked, conversationGeneration)
  const resetConversation = async () => {
    setResetting(true)
    setResetError(undefined)
    try {
      const { data } = await bindChatSession('canvas', canvasId, conversationGeneration).reset()
      if (data?.kind !== 'canvas' || data.session_id !== canvasId || !('turns' in data.history)) {
        throw new Error('Invalid canvas conversation reset response')
      }
      lifecycle.adoptSnapshot(data.history)
    } catch (error) {
      if (!isCurrentConversation()) return
      const code = error instanceof ApiError ? error.body?.data?.code ?? error.body?.message ?? error.body?.detail : undefined
      if (code === 'CHAT_CONVERSATION_CHANGED' || !(error instanceof ApiError)) {
        await refresh()
        if (!isCurrentConversation()) return
      }
      const message = code === 'CANVAS_ASSISTANT_REPLY_ACTIVE' ? '请先停止助手回复或等待回复结束，再重置对话。'
        : code === 'CANVAS_ASSISTANT_RECEIPT_PENDING' ? '请先核实助手未确认的模型回执，再重置对话。'
        : code === 'CANVAS_APPROVED_EDIT_PENDING' ? '请等待已批准的画布修改完成，再重置对话。'
        : code === 'CANVAS_APPROVED_GENERATION_PENDING' || code === 'CANVAS_TASK_BUSY' ? '请等待画布生成任务结束，再重置对话。'
        : '暂时无法确认对话是否已重置，请重新读取对话。'
      setResetError(uiText(message))
    } finally {
      if (isCurrentConversation()) setResetting(false)
    }
  }
  const customAnswerInput = useRef<InputRef>(null)
  const [questionAnswer, setQuestionAnswer] = useState('')
  const [decisionTarget, setDecisionTarget] = useState<HTMLDivElement | null>(null)
  const [closedQuestion, setClosedQuestion] = useState<string>()
  const [queuedDecisions, setQueuedDecisions] = useState<string[]>([])
  const registerDecision = useCallback((key: string) => {
    setQueuedDecisions(previous => previous.includes(key) ? previous : [...previous, key])
    return () => setQueuedDecisions(previous => previous.filter(candidate => candidate !== key))
  }, [])
  const questionKey = pendingQuestion && pendingServerRequest
    ? 'question:' + JSON.stringify([pendingServerRequest.request_id, pendingQuestion.id]) : undefined
  const activeQuestion = questionKey !== closedQuestion ? questionKey : undefined
  const batchPending = !!(approvalBatch || recoveryBatch || recoverApproval)
  const activeDecision = activeQuestion ?? queuedDecisions[0]
  const decisionPlacement = (key: string, automatic = false): WorkbenchChatDecisionPlacement => ({
    target: decisionTarget,
    open: (!batchPending || key === questionKey) && activeDecision === key,
    disabled: batchPending,
    queue: automatic ? { key, register: registerDecision } : undefined,
    setOpen: value => {
      if (key === questionKey) setClosedQuestion(value ? undefined : key)
    },
  })
  const pendingInstructions = snapshot?.pending_instructions ?? []
  const panel = useRef<HTMLElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const historyPosition = useRef({ top: 0, follow: true })
  const [readingEarlier, setReadingEarlier] = useState(false)
  const liveTurn: CanvasAssistantExchange | undefined = progress && (progress.reply || pendingQuestion?.preview || progress.error_code &&
    (progress.tool_calls?.length || progress.read_cards?.length || progress.skills?.length ||
      progress.skill_loads?.some(skill => skill.state === 'completed') || progress.subtasks?.some(task => task.skills.length)))
    && liveRequest?.request_id === progress.request_id
    && !turns?.some(turn => turn.request_id === progress.request_id)
    ? { request_id: liveRequest.request_id, text: liveRequest.text, sequence: 0, model_id: progress.model_id, reply: progress.reply ?? '', tool_calls: progress.tool_calls,
      read_cards: progress.read_cards, skill_loads: progress.skill_loads, skills: progress.skills, subtasks: progress.subtasks,
      preview: pendingQuestion?.preview, proposal_issues: pendingQuestion?.proposal_issues } : undefined
  const replyRecovered = !localDraft && !!failedReplyId && turns?.some(turn => turn.request_id === failedReplyId)
  const phaseSteps = Object.entries(progress?.phase_started_at ?? {})
    .sort(([, first], [, second]) => Date.parse(first) - Date.parse(second))
  const visibleTurns = turns?.filter(turn => turn.confirmation_feedback_intent !== 'revise')
  const displayedTurns = liveTurn ? [...(visibleTurns ?? []), liveTurn] : visibleTurns
  const visibleProposalIssues = (turn: CanvasAssistantExchange) => turn.proposal_issues?.filter(issue =>
    issue.group === null || issue.group === undefined ||
    (issue.operation !== null && issue.operation !== undefined) || !turn.approval_audit?.some(entry =>
      entry.outcome === 'conflict' && entry.decision_id && entry.group_ids?.includes(String(issue.group)))) ?? []
  const runningId = pendingQuestion ? undefined : lifecycle.stoppableTurn
  const activeRequestId = lifecycle.commandPending ? lifecycle.stoppableTurn : undefined
  const [choosingDestination, setChoosingDestination] = useState(false)
  const independentChapter = !document.fixed_source?.shooting_plan_id && !document.fixed_source?.delivery && document.fixed_source?.chapter_id
  const draftText = draft.trim()
  const results = pins.filter(pin => pin.file)
  const resultSuffix = results.map(pin => '\n「' + pin.label + '」').join('')
  const availableCharacters = 16000 - Array.from(resultSuffix).length
  const tooLong = Array.from(draftText).length > availableCharacters
  const resumeQuestion = !!questionKey && /^(继续|continue)[。！!]?$/i.test(draftText)
  const canSend = !!draftText && !tooLong && !!turns && !draftPromoting &&
    !stopping && !savingModel && !savingApproval && !uploadingReference && attachmentIds.length <= 4 && !referenceIsMissing &&
    (resumeQuestion || (!pendingQuestion && !lifecycle.busy)) && !sending
  const panelId = 'canvas-assistant-' + canvasId

  const revisionChains = useMemo(() => {
    const rootByVersion = new Map<string, string>()
    const linkedTurns = new Map<string, CanvasAssistantExchange[]>()
    const visibleProposals = new Set(turns?.filter(turn => turn.proposal).map(turn => turn.request_id))
    for (const turn of turns ?? []) {
      const parent = turn.conflict_retry?.source_id ?? turn.revises
      if (!turn.proposal || !parent || !visibleProposals.has(parent)) continue
      const root = rootByVersion.get(parent) ?? parent
      rootByVersion.set(turn.request_id, root)
      const chain = linkedTurns.get(root) ?? []
      chain.push(turn)
      linkedTurns.set(root, chain)
    }
    return { rootByVersion, linkedTurns }
  }, [turns])
  const persistedTurns = snapshot?.turns
  useLayoutEffect(() => {
    if (!snapshot || snapshot.session_id !== canvasId) return
    const previous = observedConversation.current
    observedConversation.current = { canvasId, generation: conversationGeneration }
    if (previous?.canvasId === canvasId && previous.generation === conversationGeneration) return
    if (conversationGeneration) {
      const turnIds = snapshot.turns.map(turn => turn.request_id)
      clearRetiredConfirmationDrafts(projectId, canvasId, turnIds)
      onConversationReset(conversationGeneration, turnIds)
    }
    if (previous?.canvasId !== canvasId) return
    pending.current = undefined
    sendingNow.current = false
    pendingRejections.current.clear()
    cardReviewScopes.current.clear()
    previewReviewScopes.current.clear()
    conflictReviewScopes.current.clear()
    automaticallySubmitted.current = undefined
    completedSubmissions.current.clear()
    submissionInFlight.current = false
    historyPosition.current = { top: 0, follow: true }
    setTurns(snapshot.turns)
    setDraft('')
    setRepairSource(undefined)
    setReferenceFiles([])
    setCardReferences([])
    setPins([])
    setReferenceGroups([])
    setExternalReferences({})
    setExternalGroups({})
    setBrowseReferences(false)
    setUploadingReference(false)
    setSending(false)
    setSendError(undefined)
    setFailedReplyId(undefined)
    setStopping(undefined)
    setStopError(false)
    setQuestionAnswer('')
    setClosedQuestion(undefined)
    setQueuedDecisions([])
    setConfirmationHint(undefined)
    setApprovalBatch(undefined)
    setSubmittingBatch(false)
    setApprovalBatchError(false)
    setModelId(snapshot.model_id ?? null)
    setAutomaticApproval(snapshot.approval_mode === 'automatic')
    setSavingModel(false)
    setSavingApproval(false)
    setModelError(false)
    setApprovalError(false)
    setResetOpen(false)
    setResetting(false)
    setResetError(undefined)
  }, [projectId, canvasId, conversationGeneration, onConversationReset, snapshot])
  useEffect(() => {
    if (!snapshot || !conversationGeneration || !recoveryBatch || snapshot.turns.some(turn => turn.request_id === recoveryBatch.sourceId)) return
    if (readConflictSubmission(canvasId, projectId)?.sourceId === recoveryBatch.sourceId) writeConflictSubmission(canvasId, projectId)
    setRecoveryBatch(undefined)
  }, [canvasId, conversationGeneration, projectId, recoveryBatch, snapshot])
  useEffect(() => {
    if (persistedTurns) setTurns(persistedTurns)
  }, [persistedTurns])
  const storedModel = snapshot ? snapshot.model_id ?? null : undefined
  const storedApproval = snapshot?.approval_mode
  useEffect(() => {
    if (storedModel !== undefined) setModelId(storedModel)
  }, [storedModel])
  useEffect(() => {
    if (storedApproval) setAutomaticApproval(storedApproval === 'automatic')
  }, [storedApproval])
  useEffect(() => {
    if (progress?.error_code && !progress.streaming) {
      setFailedReplyId(progress.request_id)
      setSendError(assistantSendError(progress.error_code))
    }
  }, [progress])

  // A typed decision must not follow the queue to a different card or version.
  const typedScope = useRef<string>()
  const displayedScope = () => {
    if (queuedDecisions.length !== 1 || !activeDecision?.startsWith('approval:')) return undefined
    // 布局和制作决定独立展示，不在逐卡确认队列中。
    if (visibleTurns?.some(turn => !turn.stopped && (turn.layout?.state === 'proposed'
      || turn.generation?.state === 'reapproval_required' || turn.generation?.state === 'waiting_approval'))) return undefined
    return cardReviewScopes.current.get(activeDecision.slice(9))?.displayedScope?.()
  }
  const updateDraft = (value: string) => {
    if (!draftText) typedScope.current = displayedScope()
    setConfirmationHint(undefined)
    setDraft(value)
    if (!value.trim()) setRepairSource(undefined)
    pending.current = undefined
    setSendError(undefined)
  }

  const layouts = useMemo(() => turns?.filter(turn =>
    turn.layout?.state === 'executing' || !turn.stopped && turn.layout?.state === 'waiting'), [turns])
  const layoutEditor = useRef({ applyLayout, hasLayoutReceipt })
  layoutEditor.current = { applyLayout, hasLayoutReceipt }

  useEffect(() => {
    if (!layouts?.length || approvalDisabled) return
    let active = true
    let busy = false
    const execute = async () => {
      if (!active || busy) return
      // An executing plan can only replay its local receipt. Skip unknown plans so independent work can proceed.
      const editor = layoutEditor.current
      const turn = layouts.find(item => item.layout?.state === 'waiting' || editor.hasLayoutReceipt(item.request_id))
      if (!turn?.layout) return
      const { layout, request_id: sourceId } = turn
      busy = true
      try {
        const outcome = layout.state === 'executing' ? 'applied' : await editor.applyLayout(sourceId, layout, async () => {
          const { meta } = await chatClient.canvasLayout({
            projectId, canvasId, sourceId, xConversationGeneration: conversationGeneration, requestBody: { action: 'claim' },
          })
          if (meta?.claimed === true) return true
          if (active) await refresh()
          return false
        })
        if (outcome === 'deferred') return
        const { data } = await chatClient.canvasLayout({
          projectId, canvasId, sourceId, xConversationGeneration: conversationGeneration, requestBody: { action: outcome },
        })
        if (active && data) setTurns(previous => previous?.map(turn =>
          turn.request_id === sourceId ? { ...turn, layout: data } : turn))
      } catch (error) {
        if (active && error instanceof ApiError && error.status === 409) {
          await refresh()
        }
        // Retry pending work and reuse the browser receipt when delivery fails.
      }
      finally { busy = false }
    }
    const timer = window.setInterval(() => void execute(), 500)
    return () => { active = false; window.clearInterval(timer) }
  }, [layouts, approvalDisabled, canvasId, projectId, conversationGeneration, refresh])

  useEffect(() => {
    if (!open || !localDraft) return
    const saved = readDraftAssistant(canvasId)
    setTurns(saved.turns)
    setModelId(saved.modelId)
    setReferenceFiles(saved.references)
  }, [open, canvasId, localDraft])

  useEffect(() => {
    if (!open) return
    let current = true
    const settings = LlmService.getModelSettingsApiV1LlmModelSettingsGet()
    const firstPage = LlmService.listModelsApiV1LlmModelsGet({ category: 'text', pageSize: 100 })
    setModelError(false)
    void Promise.all([settings, firstPage]).then(async ([defaults, first]) => {
      const data = first.data
      if (!data) throw new Error('missing assistant models')
      const listed = [...data.items]
      for (let page = 2; current && listed.length < data.pagination.total; page++) {
        const next = await LlmService.listModelsApiV1LlmModelsGet({ category: 'text', pageSize: 100, page })
        if (!next.data?.items.length) break
        listed.push(...next.data.items)
      }
      if (current) {
        setDefaultModelId(defaults.data?.default_text_model_id ?? null)
        setModels(listed)
      }
    }).catch(() => { if (current) setModelError(true) })
    return () => { current = false; settings.cancel(); firstPage.cancel() }
  }, [open, retryLoad])

  useLayoutEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true })
  }, [open])

  useLayoutEffect(() => {
    if (!history.current) return
    const { follow, top } = historyPosition.current
    history.current.scrollTop = follow ? history.current.scrollHeight : top
  }, [open, turns, sending, progress?.reply, referenceFiles.length])

  useEffect(() => {
    const element = panel.current
    const viewport = window.visualViewport
    if (!open || !element || !viewport) return
    const resize = () => {
      element.dataset.keyboard = String(window.innerHeight - viewport.height > 120 && viewport.scale === 1)
      element.style.setProperty('--assistant-visual-top', `${viewport.offsetTop}px`)
      element.style.setProperty('--assistant-visual-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`)
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
    }
  }, [open])

  const stopTurn = async (sourceId: string) => {
    setStopping(sourceId)
    setStopError(false)
    try {
      const stopped = await lifecycle.stop(sourceId)
      if (stopped === false && isCurrentConversation()) setStopError(true)
    } finally {
      if (isCurrentConversation()) setStopping(undefined)
    }
  }

  const decideLayout = async (sourceId: string, action: 'approve' | 'reject' | 'automatic') => {
    const { data } = await chatClient.canvasLayout({
      projectId, canvasId, sourceId, xConversationGeneration: conversationGeneration, requestBody: { action },
    })
    if (!data) throw new Error('missing assistant layout decision')
    if (isCurrentConversation()) setTurns(previous => previous?.map(entry => entry.request_id === sourceId ? { ...entry, layout: data } : entry))
  }

  const cancelRun = async (runId: string) => {
    await Canvases.canvasCancelRun({ canvasId, projectId, runId })
    await refresh()
  }

  const close = () => {
    if (preparing) pending.current = undefined
    panelOpen.current = false
    setResetOpen(false)
    setOpen(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  const refreshDecision = async () => {
    if (!await refresh()) {
      setRetryLoad(value => value + 1)
      return false
    }
    return true
  }

  const approveProposal = async (sourceId: string, groups?: string[], includeLayout?: boolean,
    reviewCard?: string, confirmationText?: string, confirmationChoices?: CanvasAssistantConfirmationChoice[],
    versionChoices?: CanvasAssistantVersionConfirmationChoice[], confirmationId?: string) => {
    const accepted = await approve(sourceId, conversationGeneration, groups, false, includeLayout, reviewCard, confirmationText,
      confirmationChoices, versionChoices, confirmationId)
    if (!isCurrentConversation()) return false
    const refreshed = await refreshDecision()
    if (accepted && !refreshed && isCurrentConversation()) setConfirmationHint(uiText('已收到审批结果，正在重新读取对话。'))
    return accepted
  }

  const reviseCardMessage = (turn: CanvasAssistantExchange, cardId: string, text: string): CanvasAssistantMessage => ({
    request_id: crypto.randomUUID(), text, revises: turn.request_id, revises_card_id: cardId,
    stream_reply: true, context: { ...readDraft(), scope: 'canvas' },
    attachment_file_ids: turn.attachments?.map(file => file.file_id) ?? [],
  })

  const readyConfirmation = (selection: ReadyCanvasConfirmation) => {
    if (completedSubmissions.current.has(selection.submissionId)) {
      selection.complete()
      return
    }
    if (automaticallySubmitted.current !== selection.submissionId) setApprovalBatchError(false)
    setApprovalBatch(current => current?.submissionId === selection.submissionId ? current : selection)
  }

  const setConflictRecoveryDeferred = (deferred: boolean) => {
    if (!recoveryBatch || submissionInFlight.current) return
    const attempt = { ...recoveryBatch, deferred }
    writeConflictSubmission(canvasId, projectId, attempt)
    setRecoveryBatch(attempt)
    setApprovalBatchError(false)
    if (deferred) composer.current?.querySelector('textarea')?.focus()
  }

  const submitApprovalBatch = async () => {
    if (!batchPending || recoveryDeferred || submissionInFlight.current || (approvalDisabled && !recoverApproval)) return
    submissionInFlight.current = true
    setSubmittingBatch(true)
    setApprovalBatchError(false)
    let attempt: ConflictSubmission | undefined = recoveryBatch
    try {
      let accepted: boolean
      if (!attempt && approvalBatch && 'conflictChoices' in approvalBatch) {
        attempt = {
          sourceId: approvalBatch.sourceId, lines: approvalBatch.lines,
          requestBody: { action: 'resolve_conflicts', decision_id: approvalBatch.submissionId, expected_revision: readDraft().revision,
            confirmation_text: transcript(approvalBatch.lines), conflict_choices: approvalBatch.conflictChoices },
        }
        writeConflictSubmission(canvasId, projectId, attempt)
        setRecoveryBatch(attempt)
      }
      if (recoverApproval && !attempt) {
        accepted = await recoverApproval.retry()
        if (!isCurrentConversation()) return
        if (accepted) {
          completedSubmissions.current.add(recoverApproval.submissionId)
          writeConfirmationDraft(reviewKey(projectId, canvasId, 'card', recoverApproval.sourceId) + ':forward',
            { choices: {}, reviewed: [] })
          approvalBatch?.complete()
          setApprovalBatch(undefined)
          await refresh()
        }
      } else if (attempt) {
        const { sourceId, requestBody } = attempt
        const params = { canvasId, projectId, sourceId, xConversationGeneration: conversationGeneration, requestBody }
        const submitted = recoveryBatch && (await chatClient.canvasConfirmationReceipt(params)).data
        if (submitted) accepted = await refresh()
        else {
          const { data } = await chatClient.canvasDecide(params)
          accepted = !!data && await refresh() && !data.confirmation_in_progress
        }
        if (!isCurrentConversation()) return
        if (accepted) {
          completedSubmissions.current.add(requestBody.decision_id)
          writeConfirmationDraft(reviewKey(projectId, canvasId, 'conflict', sourceId) + ':forward',
            { choices: {}, reviewed: [] })
          writeConflictSubmission(canvasId, projectId)
          setRecoveryBatch(undefined)
          if (approvalBatch && 'conflictChoices' in approvalBatch && approvalBatch.sourceId === sourceId) {
            approvalBatch.complete()
            setApprovalBatch(current => current === approvalBatch ? undefined : current)
          }
        }
      } else if (approvalBatch && !('conflictChoices' in approvalBatch)) {
        if (localDraft && await saveForAssistant() === undefined) {
          setApprovalBatchError(true)
          return
        }
        const text = transcript(approvalBatch.lines)
        accepted = 'versionChoices' in approvalBatch
          ? await approveProposal(approvalBatch.sourceId, undefined, undefined, undefined, text, undefined, approvalBatch.versionChoices, approvalBatch.submissionId)
          : await approveProposal(approvalBatch.sourceId, approvalBatch.groupIds, undefined, undefined, text, approvalBatch.choices, undefined, approvalBatch.submissionId)
        if (!isCurrentConversation()) return
        if (accepted) {
          completedSubmissions.current.add(approvalBatch.submissionId)
          approvalBatch.complete()
          setApprovalBatch(current => current === approvalBatch ? undefined : current)
        }
      } else return
      if (!accepted) setApprovalBatchError(true)
    } catch (error) {
      if (!isCurrentConversation()) return
      if (attempt && error instanceof ApiError && [403, 404, 409, 422].includes(error.status)) {
        completedSubmissions.current.add(attempt.requestBody.decision_id)
        writeConfirmationDraft(reviewKey(projectId, canvasId, 'conflict', attempt.sourceId) + ':forward',
          { choices: {}, reviewed: [] })
        writeConflictSubmission(canvasId, projectId)
        setRecoveryBatch(undefined)
        if (approvalBatch && 'conflictChoices' in approvalBatch && approvalBatch.sourceId === attempt.sourceId) {
          approvalBatch.reopen()
          setApprovalBatch(current => current === approvalBatch ? undefined : current)
        }
        await refresh()
      }
      if (isCurrentConversation()) setApprovalBatchError(true)
    } finally {
      if (isCurrentConversation()) {
        submissionInFlight.current = false
        setSubmittingBatch(false)
      }
    }
  }

  useEffect(() => {
    if (!open || viewingRun || !approvalBatch || recoveryBatch || recoverApproval || approvalDisabled || submittingBatch || lifecycle.busy ||
      automaticallySubmitted.current === approvalBatch.submissionId) return
    automaticallySubmitted.current = approvalBatch.submissionId
    void submitApprovalBatch()
  })

  const send = async (resume?: CanvasAssistantMessage, replan = false) => {
    // Reopen the pending decision locally. This neither submits an answer nor grants consent.
    if (!resume && resumeQuestion) {
      setClosedQuestion(undefined)
      updateDraft('')
      return
    }
    const text = (resume?.text ?? draft).trim()
    if (!resume && /^(按此方案继续|写入画布|送审)[。！!]?$/.test(text)) {
      const latest = visibleTurns?.[visibleTurns.length - 1]
      if (latest?.preview && !latest.stopped && !turns?.some(turn => turn.submitted_preview_id === latest.preview?.id)) {
        resume = { request_id: crypto.randomUUID(), text, submit_preview_id: latest.preview.id,
          context: { ...readDraft(), scope: 'canvas' } }
      }
    }
    if (draftPromoting || savingModel || savingApproval || uploadingReference || !turns || !text) return
    const amendment = resume ? undefined : parseDisplayedAmendment(text)
    const intent = amendment ? 'displayed' : resume ? undefined : confirmationKind(text)
    if (sendingNow.current || lifecycle.busy || pendingQuestion) return
    // 核对原件时，口头同意不进入画布审批队列，也不向模型提交删除指令。
    const review = fileReview.current ?? fileList.current
    if (!resume && review && (intent === 'displayed' || intent === 'all' || intent === 'single'
      || intent === 'selected' || /^(?:请)?(?:帮我)?(?:永久)?删(?:除|掉)?(?:这个|这些|该)?(?:文件|原件)?[。！!]?$/.test(text))) {
      updateDraft('')
      setConfirmationHint(uiText('永久删除须由本人在文件管理核对清单并确认。'))
      review.focus()
      return
    }
    if (intent) {
      const activeScope = activeDecision?.startsWith('conflict:') ? conflictReviewScopes.current.get(activeDecision.slice(9))
        : activeDecision?.startsWith('preview:') ? previewReviewScopes.current.get(activeDecision.slice(8))
        : activeDecision?.startsWith('approval:') ? cardReviewScopes.current.get(activeDecision.slice(9)) : undefined
      const displayedApproval = (intent === 'displayed' || intent === 'single') && typedScope.current && typedScope.current === displayedScope()
      if (!batchPending && !submittingBatch && activeScope && !activeScope.disabled
        && (displayedApproval || intent === 'selected' || intent === 'revise')
        && (intent === 'displayed' ? 'approveDisplayed' in activeScope && activeScope.approveDisplayed?.(text, amendment)
          : activeScope.choose?.(intent === 'revise' ? 'revise' : 'approve', intent === 'revise' || intent === 'single' ? text : undefined))) {
        setDraft('')
        setConfirmationHint(undefined)
        pending.current = undefined
      } else holdTextConfirmation()
      return
    }
    if (!resume && (pendingQuestion || referenceIsMissing || attachmentIds.length > 4)) return
    if (!resume && independentChapter && !text.startsWith(uiText('当前画布') + ' · ')) {
      const plan = /(?:另建|新建|创建|另做|正式|拍摄).{0,8}方案|(?:new|separate|formal) shooting plan/i.test(text)
      const supplement = /(?:补|加|添|增).{0,12}(?:镜头|空镜)|补(?:一|几|两)?镜|add (?:a |another )?shot/i.test(text)
      const here = /(?:当前|这张|本|此)画布|(?:追加|扩大).{0,10}场次|(?:this|current) canvas/i.test(text)
      if (plan || (supplement && !here)) {
        setChoosingDestination(true)
        return
      }
    }
    const useCurrentSelection = /当前(?:选区|选择|选中)|只(?:改|修改|处理)选中的?卡|\bcurrent selection\b/i.test(text)
    const explicitReferences = referenceIds
    const crossCanvas = useCurrentSelection ? [] : Object.entries(externalReferences).filter(([, ids]) => ids.length)
      .map(([canvas_id, card_ids]) => ({
        canvas_id, card_ids,
        groups: externalGroups[canvas_id]?.filter(group => group.card_ids.every(id => card_ids.includes(id))),
      }))
    if (!resume && tooLong) return
    const requestBody: CanvasAssistantMessage = resume
      ? resume.confirmation_feedback ? resume : { ...resume, request_id: crypto.randomUUID() }
      : {
          // Preserve every visible identity; the attachment API accepts each file only once.
          text: text + resultSuffix,
          request_id: crypto.randomUUID(),
          stream_reply: true,
          repairs: repairSource,
          attachment_file_ids: attachmentIds,
          review_attachment_file_ids: referenceFiles.filter(file => file.allowReview).map(file => file.id),
          canvas_references: crossCanvas,
          context: { ...readDraft(), scope: explicitReferences.length ? 'selection' : 'auto', card_ids: explicitReferences.length ? explicitReferences : selectedCards },
        }
    const consumeDraft = !resume || (!!(resume.submit_preview_id || resume.revises_card_id) && draft.trim() === text)
      || (replan && pending.current === resume && draft.trim() === text)
    pending.current = requestBody
    let consumed = false
    historyPosition.current = { top: history.current?.scrollTop ?? 0, follow: !requestBody.conflict_retry }
    sendingNow.current = true
    setSending(true)
    setSendError(undefined)
    setFailedReplyId(undefined)
    try {
      if (localDraft) {
        const revision = await saveForAssistant()
        if (revision === undefined) throw new Error('Canvas could not be saved')
        if (requestBody.context) requestBody.context = {...requestBody.context, revision}
        if (modelId) await Canvases.canvasAssistantSetModel({canvasId, projectId, requestBody: {model_id: modelId}})
      }
      if (!panelOpen.current || !isCurrentConversation()) return
      if (!resume && results.length) {
        const { data } = await Canvases.canvasRuntime({ canvasId, projectId })
        if (!panelOpen.current || !isCurrentConversation()) return
        const fresh = assistantReferences(document, data?.runs, uiText)
        if (results.some(pin => !fresh.some(option => option.value === pin.value))) throw new Error('RESULT_CHANGED')
      }
      if (pending.current !== requestBody) return
      const bound = bindChatSession('canvas', canvasId, conversationGeneration)
      consumed = consumeDraft
      if (consumeDraft) {
        setRepairSource(undefined)
        setDraft('')
        setReferenceFiles([])
        setCardReferences([])
        setPins([])
        setReferenceGroups([])
        setExternalReferences({})
        setExternalGroups({})
      }
      setSending(false)
      const result = await lifecycle.submit(canvasId, {
        turnId: requestBody.request_id,
        send: () => bound.send({requestBody}),
      })
      if (!result || !panelOpen.current || !isCurrentConversation()) return
      const turn = result.snapshot.turns.find(item => item.request_id === requestBody.request_id)
      const failure = turn?.error_code ?? result.snapshot.pending_progress?.error_code
      if (result.outcome === 'failed' || result.outcome === 'interrupted') throw new Error(failure ?? undefined)
      if (pending.current === requestBody) pending.current = undefined
      if (turn?.automatic_approval && !turn.stopped && !approvalDisabled && !turn.proposal && turn.layout?.state === 'proposed') {
        try {
          await decideLayout(turn.request_id, 'automatic')
          await refresh()
        } catch {
          if (isCurrentConversation()) setApprovalError(true)
        }
      }
      if (turn?.automatic_approval && !turn.stopped && !approvalDisabled && turn.proposal) {
        const groupIds = turn.proposal.groups?.map(group => group.id)
        try {
          if (!await approve(turn.request_id, conversationGeneration, groupIds, true) && isCurrentConversation()) setApprovalError(true)
          await refresh()
        } catch {
          if (isCurrentConversation()) setApprovalError(true)
        }
      }
    } catch (error) {
      if (!panelOpen.current || !isCurrentConversation() || (!consumed && pending.current !== requestBody)) return
      const detail = error instanceof ApiError ? error.body?.message ?? error.body?.detail : error instanceof Error ? error.message : undefined
      if (detail === 'CHAT_CONVERSATION_CHANGED') {
        await refresh()
        return
      }
      if (consumed && pending.current === requestBody) {
        setDraft(text)
        setRepairSource(requestBody.repairs ?? undefined)
        setReferenceFiles(referenceFiles)
        setCardReferences(cardReferences)
        setPins(pins)
        setReferenceGroups(referenceGroups)
        setExternalReferences(externalReferences)
        setExternalGroups(externalGroups)
      }
      if ((requestBody.confirmation_feedback || requestBody.confirmation_question) &&
          error instanceof ApiError && [409, 422].includes(error.status)) {
        pending.current = undefined
        setSendError('stale-confirmation')
        await refresh()
        return
      }
      if (requestBody.submit_preview_id) {
        if (error instanceof ApiError && error.status === 409) {
          pending.current = undefined
          setSendError('stale-preview')
          return
        }
      }
      if (detail === 'RESULT_CHANGED') {
        pending.current = undefined
        setConfirmationHint(uiText('请移除失效引用或更新编组后继续。'))
        return
      }
      if (!localDraft) setFailedReplyId(requestBody.request_id)
      setSendError(assistantSendError(detail))
    } finally {
      if (isCurrentConversation()) {
        sendingNow.current = false
        setSending(false)
      }
    }
  }

  const feedbackState: ConfirmationFeedbackState = {
    disabled: localDraft || sending || lifecycle.busy || !!pendingQuestion || batchPending || submittingBatch,
    pendingId: progress?.streaming ? progress.request_id : undefined,
    outcome: (requestId, text) => {
      const turn = turns?.find(item => item.request_id === requestId)
      if (turn) return turn.stopped || turn.error_code || turn.text !== text ? 'retry' : turn.confirmation_feedback_intent ?? 'retry'
      if (progress?.request_id === requestId && !progress.streaming && progress.error_code) return 'retry'
    },
  }
  const submitConfirmationFeedback: SubmitConfirmationFeedback = async (scope, text, requestId) => {
    if (feedbackState.disabled) return
    await send({ request_id: requestId, text, stream_reply: true, confirmation_feedback: scope })
  }

  const answerQuestion = async (answer: string, continuation?: 'continue' | 'defer') => {
    const turnId = pendingServerRequest?.request_id
    if (!turnId || !pendingQuestion || !answer.trim() || sendingNow.current) return
    // Deferral keeps the original question pending. Only an answer resumes the agent.
    if (!pendingQuestion.continuation && /^(暂缓(?:这一项)?|defer)[。！!]?$/i.test(answer.trim())) {
      setClosedQuestion(questionKey)
      return
    }
    const bound = bindChatSession('canvas', canvasId, conversationGeneration)
    const questionId = pendingQuestion.id
    sendingNow.current = true
    setSendError(undefined)
    setFailedReplyId(turnId)
    try {
      const result = await lifecycle.submit(canvasId, {
        turnId,
        questionId,
        send: () => bound.answer({turnId, requestBody: {question_id: questionId, answer, continuation,
          ...(!pendingQuestion.continuation && { current_canvas: { ...readDraft(), scope: 'canvas' as const } })}},
          continuation === 'continue' && pendingQuestion.continuation === 'new_turn'),
      })
      if (!result || !panelOpen.current || !isCurrentConversation()) return
      setQuestionAnswer('')
      if (result.outcome === 'failed' || result.outcome === 'interrupted') {
        const failure = result.snapshot.turns.find(item => item.request_id === turnId)?.error_code
          ?? result.snapshot.pending_progress?.error_code
        setSendError(assistantSendError(failure))
      }
    } catch (error) {
      if (panelOpen.current && isCurrentConversation()) {
        setSendError(assistantSendError(error instanceof ApiError ? error.body?.message ?? error.body?.detail : error instanceof Error ? error.message : undefined))
      }
    } finally {
      if (isCurrentConversation()) sendingNow.current = false
    }
  }

  const chooseModel = async (selected: string) => {
    if (localDraft) {
      setModelId(selected || null)
      return
    }
    setSavingModel(true)
    setModelError(false)
    try {
      const { data } = await Canvases.canvasAssistantSetModel({
        canvasId, projectId, xConversationGeneration: conversationGeneration, requestBody: { model_id: selected || null },
      })
      if (!data) throw new Error('missing assistant model preference')
      if (isCurrentConversation()) setModelId(data.model_id)
    } catch {
      if (isCurrentConversation()) setModelError(true)
    } finally {
      if (isCurrentConversation()) setSavingModel(false)
    }
  }

  const chooseApproval = async (enabled: boolean) => {
    if (localDraft) return
    setSavingApproval(true)
    setApprovalError(false)
    try {
      const { data } = await Canvases.canvasAssistantSetApproval({
        canvasId, projectId, xConversationGeneration: conversationGeneration, requestBody: { approval_mode: enabled ? 'automatic' : 'manual' },
      })
      if (!data) throw new Error('missing assistant approval preference')
      if (isCurrentConversation()) setAutomaticApproval(data.approval_mode === 'automatic')
    } catch {
      if (isCurrentConversation()) setApprovalError(true)
    } finally {
      if (isCurrentConversation()) setSavingApproval(false)
    }
  }

  const modelLabel = (model: ModelRead) => {
    const capability = model.effective_capabilities
    const modes = [
      ...(capability?.tool_calling && capability.tool_results ? [uiText("可读画布与提出修改")]
        : capability?.text_inputs && capability.text_outputs ? [uiText("可读画布文字")] : []),
      ...(capability?.image_inputs ? [uiText("可读图片与视频静帧")] : []),
      ...(capability?.video_inputs
        ? [capability.audio_inputs ? uiText("可读连续画面及音轨") : uiText("可读连续画面")]
        : []),
    ]
    return [model.name, ...(modes.length ? modes : [uiText("仅文字对话")])].join(' · ')
  }
  const defaultModel = models.find(model => model.id === defaultModelId)
  const starters = storyboard
    ? selectedCards.length ? ['帮我看看这个镜头的推进节奏', '帮我检查选中卡片的连续性']
      : cards.length ? ['帮我梳理这场戏的镜头节奏', '看看哪些镜头还需要补充']
        : ['帮我构思第一个镜头', '帮我确定这场戏的视觉基调']
    : selectedCards.length ? ['帮我优化这张卡的提示词', '帮我看看选中的素材适合怎么用']
      : cards.length ? ['帮我梳理画布上的素材和生成方向', '帮我检查当前画布的提示词']
        : ['帮我构思一张起始画面', '帮我拟一版图片生成提示词']
  const openDrawer = (locateSelection = true) => {
    panelOpen.current = true
    setOpen(true)
    if (!locateSelection) return
    const cardId = selectedCards[0]
    if (!cardId || !window.matchMedia('(min-width: 801px)').matches) return
    requestAnimationFrame(() => {
      const graph = panel.current?.closest('.generation-stage')?.querySelector('.generation-graph')
      const card = graph?.querySelector('[data-card-id="' + CSS.escape(cardId) + '"]')
      if (graph && card && card.getBoundingClientRect().right > graph.getBoundingClientRect().right) onLocate(cardId)
    })
  }
  // 从报告首次打开助手时，对话快照尚未到达。只在本次打开期间发送一次。
  const sendRef = useRef(send)
  useLayoutEffect(() => { sendRef.current = send })
  const [repairRequest, setRepairRequest] = useState<CanvasAssistantMessage>()
  useEffect(() => {
    if (!repairRequest) return
    if (!open || historyError) { setRepairRequest(undefined); return }
    if (!turns || !snapshot || lifecycle.busy || pendingQuestion || sending || savingModel || savingApproval || uploadingReference) return
    setRepairRequest(undefined)
    void sendRef.current(repairRequest)
  }, [repairRequest, open, historyError, turns, snapshot, lifecycle.busy, pendingQuestion, sending, savingModel, savingApproval, uploadingReference])
  useImperativeHandle(writePrompt, () => (cardId, suggestion, basis, review) => {
    if (repairRequest || sendingNow.current || lifecycle.busy || pendingQuestion || savingModel || savingApproval || uploadingReference || draftPromoting) return false
    openDrawer(false)
    setRepairRequest({ request_id: crypto.randomUUID(), stream_reply: true,
      text: (review ? `/plan /prompt-review ${review.corrections ? '/correct-' + review.corrections + ' ' : ''}/${review.kind}-generation ` + uiText('仅审查当前选区的提示词，按段落定位遗漏、重复、状态跳变、时序、声音断裂和对象错配。区分语义疑点、可接受的设计差异和已证实的技术阻塞。每个问题只给一条表达或引用建议，上游疑点只说明，保留有效内容，不写入。')
        : uiText('仅为选中的生成卡编写提示词，提交正文修改建议，不生成媒体，不修改设计。')) +
        (review?.next ? '\n' + uiText('按选区顺序审查两段衔接，以下设计依据仅适用于第一段。') : '') +
        (basis ? '\n' + uiText('按设计编写') + ' · ' + basis : '') +
        (suggestion ? '\n' + uiText('本次生成建议') + ' · ' + suggestion : ''),
      context: { ...readDraft(), scope: 'selection', card_ids: review?.next ? [cardId, review.next] : [cardId] } })
    return true
  })
  useImperativeHandle(askRepair, () => (cardId, check_issue) => {
    openDrawer(false)
    setRepairRequest({ request_id: crypto.randomUUID(), stream_reply: true,
      text: uiText('修改所选生成卡以处理验收问题，核对原证据并提交可预览的修改建议。'),
      context: { ...readDraft(), scope: 'selection', card_ids: [cardId], check_issue } })
  })
  useImperativeHandle(basisAnalysis, () => (cardId, sourceId) => {
    openDrawer(false)
    addCardReferences([cardId, ...cards.filter(card => card.id === sourceId).map(card => card.id)])
    const question = uiText('请分析创作依据 {{source}} 的变化或缺失对生成卡 {{target}} 提示词的影响，先给出建议。', { source: sourceId, target: cardId })
    updateDraft(draft ? draft + '\n' + question : question)
  })
  const fillSuggestion = (text: string) => {
    updateDraft(text)
    composer.current?.querySelector('textarea')?.focus()
  }
  const previewBatches = new Map(turns?.flatMap(turn =>
    (turn.conflict_preview_versions ?? []).map(versionId => [versionId, turn.request_id] as const)))
  const previewFailures = turns?.flatMap(turn => turn.confirmation_issues ?? []).filter(issue => issue.source_id && issue.decision_id)
  // 只按实际审批记录计数。不同版本会复用组号，自动复核要求人工确认也不代表已批准。
  const approvedGroups = new Set(turns?.flatMap(turn => (turn.approval_audit ?? []).flatMap(entry =>
    entry.action === 'approve' && entry.outcome !== 'manual_required' && entry.decision_id
      ? entry.group_ids?.map(id => entry.source_id + ':' + id) ?? [] : [])))
  const renderedConfirmationSources = new Set(turns?.flatMap(turn => turn.confirmation_outcomes?.length
    ? [turn.confirmation_source_id, ...turn.confirmation_outcomes.map(outcome => outcome.source_id)] : []))

  const previewApproval = (turn: CanvasAssistantExchange) => {
    const presented = turns?.filter(version => previewBatches.get(version.request_id) === turn.request_id) ?? []
    const entries = presented.flatMap(version => (version.proposal?.groups ?? [])
      .filter(group => groupIsPending(group, version.approval_audit))
      .map(group => [version.request_id + ':' + group.id, { version, group }] as const))
    const mapping = new Map(entries)
    if (!mapping.size) return null
    return <section aria-label={uiText('重新预演审批')}>
      <AssistantEditGroups groups={entries.map(([id, { group }]) => ({ ...group, id }))} undone={[]}
        versionOf={group => mapping.get(group.id)!.version.request_id}
        placement={decisionPlacement('preview:' + turn.request_id, true)}
        reviewStorageKey={reviewKey(projectId, canvasId, 'card', turn.request_id)}
        cardTitles={cardTitles}
        current={() => readDraft().draft} editDisabled={approvalDisabled || sending}
        feedbackState={feedbackState} onFeedback={(cardId, groupIds, text, requestId) => submitConfirmationFeedback({ card_id: cardId,
          groups: groupIds.map(id => ({ source_id: mapping.get(id)!.version.request_id,
            group_id: mapping.get(id)!.group.id })) }, text, requestId)}
        onReviewScopeChange={scope => {
          if (scope) previewReviewScopes.current.set(turn.request_id, scope)
          else previewReviewScopes.current.delete(turn.request_id)
        }}
        onBatchReady={selection => {
          const versionChoices = selection.choices.map(choice => {
            const candidate = mapping.get(choice.group_id)!
            return { ...choice, source_id: candidate.version.request_id, group_id: candidate.group.id }
          })
          readyConfirmation({ ...selection, versionChoices, sourceId: turn.request_id })
        }} />
    </section>
  }

  const proposalActions = (turn: CanvasAssistantExchange) => turn.proposal && <div className="canvas-assistant-edit-actions">
    <WorkbenchButton variant="quiet" aria-pressed={highlight?.sourceId === turn.request_id && !highlight.hidden}
      onClick={() => {
        if (highlight?.sourceId === turn.request_id) onHighlight({ ...highlight, hidden: !highlight.hidden })
        else if (turn.proposal) onHighlight(proposalHighlight(turn.request_id, turn.proposal, document))
      }}>{uiText(highlight?.sourceId === turn.request_id && !highlight.hidden ? '隐藏影响范围' : '查看影响范围')}</WorkbenchButton>
    {highlight?.sourceId === turn.request_id && highlight.cards.map(cardId => {
      const card = cards.find(item => item.id === cardId)
      if (!card) return null
      const name = document.display_titles?.['card:' + card.id] || ('name' in card && card.name)
          || uiText(cardTitles[card.type ?? ''] ?? card.type ?? '卡片')
      return <WorkbenchButton key={cardId} variant="quiet"
        onClick={() => onLocate(cardId)}>{uiText('定位 {{value1}}', { value1: name })}</WorkbenchButton>
    })}
  </div>

  const model = open && selectedCards.length === 1
    ? cards.find(card => card.id === selectedCards[0] && card.type?.startsWith('model.'))
    : undefined
  const records = model ? selectionRuns?.flatMap(run => run.nodes.filter(node => node.card_id === model.id)).reverse() : undefined

  return <div className="canvas-assistant-dock" hidden={viewingRun && open} data-open={open && !viewingRun}>
    {independentChapter && <ChapterDestination open={choosingDestination} projectId={projectId} chapterId={independentChapter}
      close={() => setChoosingDestination(false)}
      onCurrent={() => {
        setChoosingDestination(false)
        fillSuggestion(uiText('当前画布') + ' · ' + draft)
      }} />}
    <WorkbenchIconButton ref={trigger} label={uiText(open ? "收起画布助手" : "打开画布助手")} icon={<CommentOutlined />}
      aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={open ? close : () => openDrawer()} />
    {open && <aside ref={panel} id={panelId} className="canvas-assistant-panel" tabIndex={-1} aria-label={uiText("画布助手")}
      onKeyDown={event => {
        // 通过 Portal 打开的选材弹窗自行处理 Escape，保留助手和待发附件。
        if (!event.currentTarget.contains(event.target as Node)) return
        if (!resetOpen && event.key === 'Escape' && !event.nativeEvent.isComposing && !(event.target instanceof HTMLElement && event.target.getAttribute('aria-expanded') === 'true')) {
          event.stopPropagation()
          close()
        }
      }}>
      <header className="canvas-assistant-header">
        <strong>{uiText(storyboard ? '分镜画布助手' : '自由画布助手')}</strong>
        <div className="canvas-assistant-header-actions">
          {recoveryDeferred && <WorkbenchButton variant="quiet"
            onClick={() => setConflictRecoveryDeferred(false)}>{uiText('继续本轮确认')}</WorkbenchButton>}
          {compactionAvailable && <WorkbenchButton variant="quiet" disabled={compactionBlocked}
            loading={compaction.running} onClick={() => { void compaction.compact() }}>
            {uiText('压缩对话')}
          </WorkbenchButton>}
          {!localDraft && snapshot?.capabilities.includes('reset') && <WorkbenchButton variant="quiet"
            onClick={() => { setResetError(undefined); setResetOpen(true) }}>{uiText('重置对话')}</WorkbenchButton>}
          <WorkbenchIconButton label={uiText("关闭画布助手")} icon={<CloseOutlined />} variant="quiet" onClick={close} />
        </div>
      </header>
      {openControl && cards.some(card => card.type === 'model.image' || card.type === 'model.video') &&
        <WorkbenchButton size="small" variant="quiet" onClick={() => { close(); openControl() }}>
          {uiText('集中制作核对')}
        </WorkbenchButton>}
      {model && records && <section className="canvas-assistant-runs">
        <strong>{document.display_titles?.['card:' + model.id] || uiText(cardTitles[model.type ?? ''] ?? '生成卡')} · {model.id.slice(0, 8)}</strong>
        {prepareCard && <WorkbenchButton size="small" variant="quiet"
          disabled={!!runningId || sending || !!draftText || !!referenceFiles.length || !!referenceIds.length || !!Object.keys(externalReferences).length}
          onClick={() => prepareCard(model.id)}>
          {uiText(records.length ? '预检另做一版' : '预检选中卡')}
        </WorkbenchButton>}
        {records.map(node => <div key={node.id}>
          <WorkbenchButton size="small" variant="quiet" aria-label={uiText('查看选中卡运行') + ' · ' + node.run_id}
            onClick={() => inspectRun(node.run_id)}>{uiText('查看运行')} · {node.run_id.slice(0, 8)}</WorkbenchButton>
          {node.task_id && <div>{uiText('任务')} · {node.task_id}</div>}
          {typeof node.basis.input?.text === 'string' && <div>{uiText('输入')} · {node.basis.input.text}</div>}
          {node.outputs.map((output, index) => <div key={index}>{uiText('输出')} · {output.file_id || output.text}</div>)}
        </div>)}
      </section>}
      <WorkbenchConversationReset open={resetOpen} pending={resetting} error={resetError} target={document.name}
        onCancel={() => setResetOpen(false)} onConfirm={() => { void resetConversation() }} />
      {compactionAvailable && compaction.notice && <p className="canvas-assistant-compaction-feedback" role="status">
        {uiText(compaction.notice)}
      </p>}
      <div ref={history} className="canvas-assistant-history" role="log" aria-live="polite" onScroll={event => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        const follow = scrollHeight - scrollTop - clientHeight < 40
        historyPosition.current = { top: scrollTop, follow }
        setReadingEarlier(!follow)
      }}>
        {approvalError && <p role="alert">{uiText("无法完成自动审批，请核对当前设置和修改建议")}</p>}
        {snapshot?.plan_turns && document.fixed_source?.shooting_plan_id && <WorkbenchButton variant="quiet"
          href={chapterLocation(projectId, document.fixed_source.chapter_id) + '&prepare=' + document.fixed_source.shooting_plan_id}
          target="_blank" rel="noreferrer">{uiText('继续完善拍摄方案')}</WorkbenchButton>}
        {!snapshot?.plan_turns?.length && turns?.length === 0 && !pendingServerRequest && !sending && !draft.trim() &&
          <div className="canvas-assistant-starters">
            {starters.map(starter => <WorkbenchButton key={starter} onClick={() => fillSuggestion(uiText(starter))}>{uiText(starter)}</WorkbenchButton>)}
          </div>}
        {historyError && <Alert type="error" message={uiText("暂时无法读取助手对话")}
          action={<WorkbenchButton onClick={() => { void refresh() }}>{uiText("重试")}</WorkbenchButton>} />}
        {stopError && <Alert type="error" message={uiText("暂时无法停止助手")} />}
        {!turns && !historyError && <Spin aria-label={uiText("正在读取助手对话")} />}
        {pairedConversation(snapshot?.plan_turns ?? [], displayedTurns).map(turn => 'command' in turn
          ? <DiscussionText key={'plan:' + turn.command.request_id} item={turn} />
          : <article className="canvas-assistant-turn" data-assistant-turn={turn.request_id} key={turn.request_id}>
          <WorkbenchConversation items={[
            ...(!turn.revises_group_id && !turn.confirmation_child ? [{
              key: 'user', role: 'user' as const, placement: 'end' as const, variant: 'borderless' as const,
              classNames: { content: 'canvas-assistant-question' },
              styles: { root: { paddingBlock: 4 }, content: { padding: '8px 12px', background: 'var(--wb-raised)',
                color: 'var(--wb-text)', whiteSpace: turn.confirmation_submission ? 'pre-wrap' as const : undefined } },
              footer: <WorkbenchChatCopy text={[turn.text, ...(turn.instructions ?? []).map(item => item.text)].join('\n\n')} />,
              footerPlacement: 'outer-end' as const,
              content: <>{turn.text}{!!turn.instructions?.length && <section aria-label={uiText('本轮补充指令')}>
                <ul>{turn.instructions.map(instruction => <li key={instruction.request_id}>{instruction.text}</li>)}</ul>
              </section>}{!!turn.attachments?.length && <div className="canvas-assistant-files">
                {turn.attachments.map(file => <span key={file.file_id}>{file.name ?? uiText("素材不可用")}</span>)}
              </div>}</>,
            }] : []),
            ...(turn.confirmation_outcomes?.length ? [{
              key: 'confirmation-result', role: 'ai' as const, variant: 'borderless' as const,
              styles: { content: { padding: '8px 12px', background: 'var(--wb-inset)', color: 'var(--wb-text)' } },
              content: <AssistantConfirmationResult outcomes={turn.confirmation_outcomes} undone={assistantUndone}
                approvedGroups={approvedGroups} />,
            }] : []),
            ...(!turn.confirmation_submission ? [{
              key: 'assistant', role: 'ai' as const, variant: 'borderless' as const, streaming: turn === liveTurn && !!progress?.streaming && !pendingQuestion,
              footer: turn !== liveTurn || progress?.error_code ? <WorkbenchChatReplyFooter text={turn.reply}
                details={turn.tool_calls?.length || assistantSkillDetails(turn).length || turn.read_cards?.length ||
                  turn.context?.observed_card_ids?.length ? <>
                  {!!turn.tool_calls?.length && <WorkbenchChatToolCalls calls={turn.tool_calls} />}
                  {!!(turn.read_cards?.length || turn.context?.observed_card_ids?.length) &&
                    <section className="canvas-assistant-call-details-group">
                      <h4>{uiText('已读取卡片')}</h4>
                      <ul>{turn.read_cards?.length
                        ? turn.read_cards.map(card => <li key={JSON.stringify([card.canvas_id, card.card_id])}>{card.name}</li>)
                        : turn.context?.cards.filter(card => turn.context?.observed_card_ids?.includes(card.id))
                          .map(card => <li key={card.id}>{String(card.name || card.title || cardTitles[card.type] || card.id)}</li>)}</ul>
                    </section>}
                  <AssistantSkillDetails turn={turn} />
                </> : undefined}
                {...toolDisclosure(turn.request_id)} /> : undefined,
              styles: { root: { paddingInlineEnd: 0, paddingBlock: 4 }, body: { width: '100%' }, content: { padding: 0, color: 'var(--wb-text)' } },
              content: <AssistantMarkdown content={turn.reply}
                streaming={turn === liveTurn && !!progress?.streaming && !pendingQuestion} />,
            }] : []),
          ]} />
            {!!turn.confirmation_issues?.length && <div role="alert"><ul>
              {turn.confirmation_issues.map(issue => <li key={JSON.stringify([issue.source_id, issue.group_id, issue.decision_id])}>{uiText('{{name}}：{{reason}}',
                { name: uiText(issue.title), reason: uiText(issue.reason) })}</li>)}
            </ul></div>}
            {!!turn.attachments?.length && <CanvasAssistantEvidence attachments={turn.attachments} />}
            {visibleProposalIssues(turn).length > 0 && <details open className="canvas-assistant-evidence">
              <summary>{uiText('待修正的画布操作')}</summary>
              <ul>{visibleProposalIssues(turn).map((issue, index) => <li key={index}>
                {typeof issue.group === 'number' && <>{uiText('第 {{group}} 组', { group: issue.group })} · </>}
                {typeof issue.operation === 'number' && <>{uiText('第 {{operation}} 项', { operation: issue.operation })} · </>}
                {issue.field && <code>{issue.field} · </code>}
                {issue.message}
                {issue.candidate_ids?.map(id => <span key={id}>
                  {(['使用已有卡', '另建副本'] as const).map(action => <WorkbenchButton key={action} variant="quiet"
                    disabled={!!runningId || sending || !!draftText} onClick={() => {
                      updateDraft(`${turn.text}\n${action} ${id}`)
                      composer.current?.querySelector('textarea')?.focus()
                    }}>{uiText(action)} · {id.slice(0, 8)}</WorkbenchButton>)}
                </span>)}
                {issue.source_card && issue.target_card && <span> · {issue.source_card} → {issue.target_card}</span>}
              </li>)}</ul>
              <WorkbenchButton variant="quiet" disabled={!!runningId || sending || !!draftText ||
                !!referenceFiles.length || !!referenceIds.length || !!Object.keys(externalReferences).length} onClick={() => {
                updateDraft(uiText('请修正未完成的画布操作。'))
                setRepairSource(turn.request_id)
                composer.current?.querySelector('textarea')?.focus()
              }}>{uiText('修正未完成项')}</WorkbenchButton>
            </details>}
          {!!turn.canvas_references?.length && <details className="canvas-assistant-evidence">
            <summary>{uiText('其他画布的只读引用')}</summary>
            <ul>{turn.canvas_references.map(ref => <li key={ref.canvas_id}>{ref.canvas_id} · {ref.groups?.map(group => group.name).join('、') || ref.card_ids.join('、')}</li>)}</ul>
          </details>}
          {turn.generation && <AssistantGeneration generation={turn.generation} runs={selectionRuns}
            openRun={inspectRun} cancelRun={cancelRun} approvalDisabled={approvalDisabled}
            reapprove={async requestBody => {
              const { data } = await chatClient.canvasGeneration({
                projectId, canvasId, sourceId: turn.request_id, xConversationGeneration: conversationGeneration, requestBody,
              })
              if (!data) throw new Error('missing generation approval receipt')
              if (isCurrentConversation()) setTurns(current => current?.map(entry => entry.request_id === turn.request_id ? { ...entry, generation: data } : entry))
            }} />}
          {turn.stopped && <small>{uiText("助手已停止")}</small>}
          {!turn.stopped && (
            turn.proposal?.state === 'pending'
            || ['proposed', 'waiting'].includes(turn.layout?.state ?? '')
            || (turn.generation && ['queued', 'waiting_approval'].includes(turn.generation.state))
            || (turn.generation && (turn.generation.versions?.length ?? 0) < turn.generation.requested_count
              && turn.generation.state === 'running')
            || ['waiting', 'reviewing'].includes(turn.generation?.review?.state ?? '')
          ) && <WorkbenchButton variant="quiet" disabled={Boolean(stopping)}
            loading={stopping === turn.request_id}
            onClick={() => { void stopTurn(turn.request_id) }}>
            {turn.generation && turn.generation.requested_count > 1 ? uiText('停止后续执行') : uiText('停止助手')}
          </WorkbenchButton>}
          {turn.layout && <AssistantLayout layout={turn.layout} disabled={approvalDisabled || sending && !activeRequestId}
            decide={action => decideLayout(turn.request_id, action)} />}
          {turn.preview?.proposal.groups?.length ? <>
            <AssistantEditGroups groups={turn.preview.proposal.groups} readOnly
              current={() => readDraft().draft} undone={[]} editDisabled />
            {turns?.some(other => other.submitted_preview_id === turn.preview?.id) ?
              <small>{uiText('此预演已送审')}</small> : turn !== liveTurn && !turn.stopped && !turn.continued_turn_id && <WorkbenchButton variant="secondary"
                disabled={approvalDisabled || sending || !!runningId}
                onClick={() => void send({ request_id: crypto.randomUUID(), text: '送审',
                  submit_preview_id: turn.preview?.id, context: { ...readDraft(), scope: 'canvas' } })}>
                {uiText('送审')}
              </WorkbenchButton>}
          </> : null}
          {!!turn.conflict_preview_versions?.length && previewApproval(turn)}
          {displayedTurns && turn === displayedTurns[displayedTurns.length - 1] && turn !== liveTurn && !turn.stopped && !turn.error_code &&
            !turn.preview && !turn.proposal && !pendingQuestion && !!turn.read_cards?.length &&
            <AssistantShotSelection fileReview={target => { fileReview.current = target }} fileList={fileList}
              turn={turn} canvas={document} runs={selectionRuns} outputs={outputs}
              openRun={inspectRun}
              apply={approvalDisabled || sending || lifecycle.busy || resetting || !selectShot ? undefined : update => {
                if (isCurrentConversation()) selectShot(update)
              }} />}
          <AssistantProposalResult turn={turn} undone={assistantUndone} document={document} cardTitles={cardTitles}
            conflictPlacement={decisionPlacement('conflict:' + turn.request_id, true)}
            onFeedback={submitConfirmationFeedback} feedbackState={feedbackState}
            failures={previewFailures}
            hasConfirmationBubble={renderedConfirmationSources.has(turn.request_id)}
            linkedTurns={revisionChains.linkedTurns.get(turn.request_id)}
            versionDetails={version => <>
              {proposalActions(version)}
              {version.proposal?.groups?.length ? <AssistantEditGroups groups={version.proposal.groups}
                audit={version.approval_audit} current={() => readDraft().draft} cardTitles={cardTitles}
                undone={version.proposal.groups.filter(group => assistantUndone.includes(version.request_id + ':' + group.id)).map(group => group.id)}
                editDisabled readOnly historical /> : null}
            </>}
            showResult={!revisionChains.rootByVersion.has(turn.request_id)}
            retryBlockedReason={pendingQuestion ? uiText('请先回答当前问题，再重新预演。')
              : lifecycle.busy ? uiText('助手正在处理当前请求，请稍候。')
                : approvalDisabled ? uiText('请完成当前编辑并取得画布编辑权后再确认。') : undefined}
            onConflictBatchReady={localDraft ? undefined : selection => readyConfirmation({ ...selection, sourceId: turn.request_id })}
            onConflictReviewScopeChange={scope => {
              if (scope) conflictReviewScopes.current.set(turn.request_id, scope)
              else conflictReviewScopes.current.delete(turn.request_id)
            }}>
          {proposalActions(turn)}
          {previewBatches.has(turn.request_id) ? null : turn.proposal?.groups?.length ? <AssistantEditGroups groups={turn.proposal.groups} versionOf={() => turn.request_id} audit={turn.approval_audit}
            previousGroup={turn.revises_group_id ? turns?.find(source => source.request_id === turn.revises)
              ?.proposal?.groups?.find(group => group.id === turn.revises_group_id) : undefined}
            placement={decisionPlacement('approval:' + turn.request_id, true)}
            reviewStorageKey={reviewKey(projectId, canvasId, 'card', turn.request_id)}
            onReviewScopeChange={scope => {
              if (scope) cardReviewScopes.current.set(turn.request_id, scope)
              else cardReviewScopes.current.delete(turn.request_id)
            }}
            cardTitles={cardTitles} generationCount={turn.generation?.state === 'waiting_approval' ? turn.generation.requested_count : 0}
            feedbackState={feedbackState} onFeedback={(cardId, groupIds, text, requestId) => submitConfirmationFeedback({ card_id: cardId,
              groups: groupIds.map(group_id => ({ source_id: turn.request_id, group_id })) }, text, requestId)}
            undone={turn.proposal.groups.filter(group => assistantUndone.includes(turn.request_id + ':' + group.id)).map(group => group.id)}
            current={() => readDraft().draft}
            onManual={localDraft || turn.generation ? undefined : async (groupIds, cardId, text) => {
              try {
                if (!await rejectProposal(turn.request_id, groupIds)) throw new Error()
                if (!isCurrentConversation()) return
                if (!await applyManual(cardId, text) && isCurrentConversation()) setConfirmationHint(uiText('已拒绝原建议，画布状态变化，未写入编辑稿。'))
                await refreshDecision()
              } catch {
                setConfirmationHint(uiText('请重新读取审批结果并核对画布。'))
              }
            }}
            onBatchReady={selection => readyConfirmation({ ...selection, sourceId: turn.request_id })}
            editDisabled={approvalDisabled || sending && !activeRequestId} /> : turn.proposal && <AssistantProposal proposal={turn.proposal} undone={assistantUndone.includes(turn.request_id + ':')} current={() => readDraft().draft} editDisabled={approvalDisabled || sending && !activeRequestId}
            placement={turn.approval_audit?.some(entry => entry.outcome !== 'manual_required')
              ? undefined : decisionPlacement('approval:' + turn.request_id, true)}
            reviewStorageKey={reviewKey(projectId, canvasId, 'card', turn.request_id) + ':legacy'}
            feedbackState={feedbackState} onFeedback={(text, requestId) => submitConfirmationFeedback({ card_id: turn.proposal!.card_id,
              groups: [{ source_id: turn.request_id }] }, text, requestId)}
            revise={async text => { await send(reviseCardMessage(turn, turn.proposal!.card_id, text)) }} decide={async action => {
              if (action === 'approve') return approveProposal(turn.request_id)
              return await rejectProposal(turn.request_id) && await refreshDecision()
            }} />}
          </AssistantProposalResult>
          {!!turn.subtasks?.length && <details className="canvas-assistant-evidence">
            <summary>{uiText('专项任务结果')}</summary>
            {turn.subtasks.map(task => <section key={task.id}>
              <strong>{uiText(task.role === 'storyboard-design' ? '分镜设计' : '素材与连续性审看')}</strong>
              <p>{task.task}</p>
              <small>{task.model_id} · {task.skills.map(skill => skill.name + ' ' + skill.version).join('、')}</small>
              {!!task.card_ids.length && <p>{task.card_ids.join('、')}</p>}
              <p>{task.result}</p>
              {!!task.evidence.length && <CanvasAssistantEvidence attachments={task.evidence} />}
            </section>)}
          </details>}
          {!turn.stopped && !previewBatches.has(turn.request_id) && <AssistantActionSummary turn={turn}
            locate={label => {
              const item = history.current?.querySelector('article[data-assistant-turn="' + CSS.escape(turn.request_id) + '"]')
              item?.querySelector('[aria-label="' + CSS.escape(label) + '"]')?.scrollIntoView({ block: 'nearest' })
            }} />}
        </article>)}
        {!!pendingInstructions.length && <div role="status">
          <strong>{uiText('本轮已接收补充指令')}</strong>
          <ul>{pendingInstructions.map(instruction => <li key={instruction.request_id}>{instruction.text}</li>)}</ul>
        </div>}
        {!pendingQuestion && (sending || progress?.streaming) && <div>
          {(toolActivity.running || !liveTurn || progress?.phase === 'generating_proposal' || progress?.phase === 'validating_proposal') && <WorkbenchChatStatus
            key={progress?.request_id ?? activeRequestId ?? 'waiting'}
            {...toolDisclosure(progress?.request_id)}
            title={toolActivity.running || !progress?.phase || progress.phase === 'waiting_model'
              ? toolActivity.title ?? uiText(assistantPhaseLabels.waiting_model)
              : uiText(assistantPhaseLabels[progress.phase])}>
            {progress?.tool_calls?.length ? <WorkbenchChatToolCalls calls={progress.tool_calls} /> : phaseSteps.length ? <ol className="canvas-assistant-phase-steps">
              {phaseSteps.map(([phase, at], index) => {
                const next = phaseSteps[index + 1]?.[1]
                const elapsed = next && (Date.parse(next) - Date.parse(at)) / 1000
                return <li key={phase}>
                  {uiText(assistantPhaseLabels[phase as keyof typeof assistantPhaseLabels])}
                  {typeof elapsed === 'number' && <span> · {elapsed.toFixed(1)} s</span>}
                </li>
              })}
            </ol> : undefined}
          </WorkbenchChatStatus>}
          {progress && (!!Object.keys(progress.active_tasks ?? {}).length || !!progress.subtasks?.length) && <ThoughtChain items={[
          { key: progress.request_id,
            title: uiText('本轮执行进度'),
            status: progress.active_tasks && Object.keys(progress.active_tasks).length ? 'loading' : 'success',
            collapsible: true,
            content: <div className="canvas-assistant-live-evidence">
              <p>{uiText('助手模型')} · {models.find(model => model.id === progress.model_id)?.name ?? progress.model_id}</p>
              {typeof progress.revision === 'number' && <p>{uiText('画布修订')} {progress.revision}</p>}
              {progress.read_cards?.length ? <p>{uiText('已读取卡片')} · {progress.read_cards.map(card => card.name).join('、')}</p>
                : !!progress.observed_card_ids?.length && <p>{uiText('已读取卡片')} · {progress.observed_card_ids.join('、')}</p>}
              {!!progress.skills?.length && <p>{uiText('本轮使用的技能')} · {progress.skills.map(skill => skill.name).join('、')}</p>}
              {!!progress.attachments?.length && <CanvasAssistantEvidence attachments={progress.attachments} prepared />}
              {Object.entries(progress.active_tasks ?? {}).map(([id, task]) => <p key={id}>{uiText('正在处理')} · {task}</p>)}
              {progress.subtasks?.map(task => <section key={task.id}>
                <strong>{task.task}</strong><p>{task.result}</p>
                {!!task.evidence.length && <CanvasAssistantEvidence attachments={task.evidence} />}
              </section>)}
            </div> },
        ]} />}</div>}
        {!activeRequestId && pendingServerRequest && <div>
          {pendingQuestion && questionKey ? <WorkbenchChatDecisionEntry key={questionKey} title={closedQuestion === questionKey ? uiText('继续回答') : uiText('创作问题')}
            summary={<span>{pendingQuestion.text}</span>} placement={decisionPlacement(questionKey)}>
            <form aria-label={uiText('创作问题')} onSubmit={event => {
              event.preventDefault()
              void answerQuestion(questionAnswer)
            }}>
              <WorkbenchChatDecision context={pendingServerRequest.text} title={pendingQuestion.text}
                kind={{ label: uiText('问题'), icon: <MessageOutlined aria-hidden="true" /> }}
                actions={!pendingQuestion.continuation && <>
                  <Input ref={customAnswerInput} aria-label={uiText('自定义回答')} placeholder={uiText('自定义回答')} value={questionAnswer} maxLength={2000}
                    onChange={event => setQuestionAnswer(event.target.value)} disabled={sending} />
                  <WorkbenchButton variant="primary" htmlType="submit" disabled={sending || !questionAnswer.trim()}>
                    {uiText('提交回答')}
                  </WorkbenchButton>
                </>}>
                {progress?.execution_budget && <div>
                  {uiText('本轮剩余 {{seconds}} 秒，已完成 {{count}} 项工具调用', {
                    seconds: progress.execution_budget.remaining_seconds, count: completedCalls.length,
                  })}
                  {!!completedCalls.length && <WorkbenchChatToolCalls calls={completedCalls} />}
                </div>}
                <div className="wb-chat-decision-choices">
                  {pendingQuestion.continuation ? <>
                    <WorkbenchChatChoice disabled={sending} onChoose={() => void answerQuestion('继续', 'continue')}>
                      {uiText(pendingQuestion.continuation === 'new_turn' ? '开启新轮次继续' : '继续本轮')}
                    </WorkbenchChatChoice>
                    <WorkbenchChatChoice disabled={sending} onChoose={() => void answerQuestion('暂缓', 'defer')}>
                      {uiText('暂缓')}
                    </WorkbenchChatChoice>
                  </> : pendingQuestion.options.map(option => <WorkbenchChatChoice key={option} disabled={sending}
                    onChoose={() => void answerQuestion(option)}>{option}</WorkbenchChatChoice>)}
                  {pendingQuestion.card_selection && <WorkbenchChatChoice disabled={sending} onChoose={() => customAnswerInput.current?.focus()}>{uiText('都不是，补充描述')}</WorkbenchChatChoice>}
                </div>
              </WorkbenchChatDecision>
            </form>
          </WorkbenchChatDecisionEntry> : null}
          {!runningId && <WorkbenchButton variant="quiet" loading={stopping === pendingServerRequest.request_id}
            onClick={() => { void stopTurn(pendingServerRequest.request_id) }}>{uiText("停止助手")}</WorkbenchButton>}
        </div>}
      </div>
        {readingEarlier && <WorkbenchButton className="canvas-assistant-jump" variant="quiet" onClick={() => {
          const log = history.current
          historyPosition.current.follow = true
          if (log) log.scrollTop = log.scrollHeight
          setReadingEarlier(false)
        }}>{uiText('返回最新进展')}</WorkbenchButton>}
      <div className="wb-chat-decision-slot canvas-assistant-decision-slot" ref={setDecisionTarget} />
      <form className="canvas-assistant-composer" ref={composer} onSubmit={event => { event.preventDefault(); if (canSend) void send() }}>
        {batchPending && !recoveryDeferred && <div className="canvas-assistant-batch-summary" role="group" aria-label={uiText('本轮确认选择')}>
          <span>{uiText(submittingBatch ? '正在提交本轮确认' : approvalBatchError || recoveryBatch || recoverApproval
            ? '本轮选择已保留' : '等待提交本轮确认')}</span>
          {!submittingBatch && (approvalBatchError || recoveryBatch || recoverApproval) && <div className="wb-chat-decision-actions">
            {recoveryBatch && <WorkbenchButton variant="quiet"
              onClick={() => setConflictRecoveryDeferred(true)}>{uiText('暂不处理')}</WorkbenchButton>}
            <WorkbenchButton ref={batchSubmit} variant="primary" disabled={approvalDisabled && !recoverApproval}
              onClick={() => void submitApprovalBatch()}>{uiText('重试本轮确认')}</WorkbenchButton>
          </div>}
          {approvalBatchError && <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
        </div>}
        {approvalBatchError && !batchPending &&
          <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
        {confirmationHint && <Alert type="warning" message={confirmationHint} />}
        {draftComparison && <AssistantDraftNotice {...draftComparison} />}
        {sendError && !replyRecovered && <Alert type="error" message={sendError === 'tools'
          ? uiText("当前模型无法调用画布工具。切换支持提出画布修改的模型后，可以重新发送。")
          : sendError === 'text' ? uiText("当前模型无法进行文字对话，请切换助手模型。")
          : sendError === 'target' ? uiText('没有找到指令中点名的镜头，请核对镜头或引用对应卡片。')
          : sendError === 'context-limit' ? uiText("内容超出当前模型的上下文上限，请缩小分析范围或切换助手模型。")
          : sendError === 'stale-preview' ? uiText('这份预演无法送审，请核对原审批卡，或基于当前画布重新预演。')
          : sendError === 'stale-confirmation' ? uiText('这张确认卡已更新，请从当前卡片重新确认。')
          : sendError === 'proposal' ? uiText('画布提案未通过校验，本轮未修改画布。')
          : sendError === 'timeout' ? uiText('助手处理超时，请继续或缩小本轮任务。')
          : sendError === 'media-input' ? uiText('当前模型协议无法传输本轮媒体输入，请选择支持该输入的模型或调整附件。')
          : sendError === 'model' ? uiText('模型处理失败，可以重新发送或切换模型。')
            : uiText("未收到助手回复，请检查助手模型后重试")}
          action={sendError === 'proposal' && (pendingServerRequest || pending.current) && <WorkbenchButton
            variant="quiet" disabled={!!runningId} onClick={() => { void send(pending.current ?? pendingServerRequest ?? undefined, true) }}>
            {uiText('重新规划提案')}
          </WorkbenchButton>} />}
        <CanvasAssistantAttachments key={conversationGeneration} projectId={projectId} files={referenceFiles} uploading={uploadingReference}
          onReference={() => setBrowseReferences(value => !value)} setUploading={value => { if (isCurrentConversation()) setUploadingReference(value) }}
          disabled={draftPromoting || draftLocked || !turns}
          onChange={files => {
            if (!isCurrentConversation()) return
            setReferenceFiles(files)
            pending.current = undefined
            setSendError(undefined)
          }}>
          {(add, attachments) => <>
            {attachments}
            {(!!referenceIds.length || Object.values(externalReferences).some(ids => ids.length)) && <div className="canvas-assistant-files" aria-label={uiText('引用卡片')}>
              {pins.map(pin => <WorkbenchButton key={pin.value} title={pin.label} variant="quiet" onClick={() => {
                setPins(current => current.filter(item => item.value !== pin.value))
                pending.current = undefined
              }}>{pin.label} ×</WorkbenchButton>)}
              {cardReferences.map(id => {
                const card = cards.find(item => item.id === id)
                return <WorkbenchButton key={id} variant="quiet" onClick={() => {
                  setCardReferences(current => current.filter(value => value !== id)); pending.current = undefined
                }}>{card ? ('name' in card && card.name) || uiText(cardTitles[card.type ?? ''] ?? card.type ?? '卡片') : uiText('引用已失效')} · {id.slice(0, 8)} ×</WorkbenchButton>
              })}
              {Object.entries(externalGroups).flatMap(([source, groups]) => groups.map(group =>
                <details key={source + ':' + group.id}><summary>{group.name} · {group.card_ids.length}</summary>
                  <ul>{group.card_ids.map(id => <li key={id}>{id}</li>)}</ul>
                  <WorkbenchButton variant="quiet" onClick={() => {
                    const survivors = groups.filter(item => item.id !== group.id)
                    const retained = new Set(survivors.flatMap(item => item.card_ids))
                    setExternalGroups(previous => ({ ...previous, [source]: survivors }))
                    setExternalReferences(previous => ({ ...previous, [source]: previous[source].filter(id =>
                      !group.card_ids.includes(id) || retained.has(id)) }))
                    pending.current = undefined
                  }}>{uiText('移除引用')}</WorkbenchButton>
                </details>))}
              {Object.entries(externalReferences).flatMap(([source, ids]) => ids.filter(id =>
                !externalGroups[source]?.some(group => group.card_ids.includes(id))).map(id =>
                <WorkbenchButton key={source + ':' + id} variant="quiet" onClick={() => {
                  setExternalReferences(previous => ({ ...previous, [source]: previous[source].filter(item => item !== id) }))
                  pending.current = undefined
                }}>{uiText('其他画布的只读引用')} · {source.slice(0, 8)} / {id.slice(0, 8)} ×</WorkbenchButton>
              ))}
              {referenceGroups.map(group => {
                const current = document.groups?.find(item => item.id === group.id)
                const members = current?.card_ids ?? []
                const changed = members.length !== group.members.length || members.some((id, index) => id !== group.members[index])
                return <details key={group.id}><summary>{group.name} · {group.members.length}</summary>
                  <ul>{group.members.map(id => <li key={id}>{id} {cards.some(card => card.id === id) ? '' : uiText('引用已失效')}</li>)}</ul>
                  {changed && members.length > 0 && <WorkbenchButton variant="quiet" onClick={() => {
                    setReferenceGroups(previous => previous.map(item => item.id === group.id ? { ...item, members } : item))
                    pending.current = undefined
                  }}>{uiText('更新编组引用')}</WorkbenchButton>}
                  <WorkbenchButton variant="quiet" onClick={() => {
                    setReferenceGroups(previous => previous.filter(item => item.id !== group.id)); pending.current = undefined
                  }}>{uiText('移除引用')}</WorkbenchButton>
                </details>
              })}
            </div>}
            {tooLong && <Alert type="warning" message={availableCharacters > 0
              ? uiText('含结果引用，正文最多可输入 {{count}} 个字符。', { count: availableCharacters })
              : uiText('结果引用过长，请减少引用后继续。')} />}
            {attachmentIds.length > 4 && <Alert type="warning" message={uiText('最多引用 4 份素材')} />}
            {referenceIsMissing && <Alert type="warning" message={uiText('请移除失效引用或更新编组后继续。')} />}
            {browseReferences && <Select aria-label={uiText('选择引用')} placeholder={uiText('选择引用')} value={null}
              showSearch optionFilterProp="label" onChange={value => {
                const [kind, ...parts] = String(value).split(':')
                const id = parts.join(':')
                const group = document.groups?.find(item => item.id === id)
                if (kind === 'group' && group?.card_ids?.length && !referenceGroups.some(item => item.id === id)) {
                  setReferenceGroups(previous => [...previous, { id, name: group.name, members: group.card_ids ?? [] }])
                  pending.current = undefined
                } else if (kind === 'pin') {
                  const pin = options.find(option => option.value === value)
                  if (pin && !pins.some(item => item.value === value)) setPins(previous => [...previous, pin])
                  pending.current = undefined
                } else if (kind === 'card') addCardReferences([id])
                setBrowseReferences(false)
              }} options={[
                ...options,
                ...(document.groups ?? []).filter(group => group.kind !== 'stack' && group.card_ids?.length)
                  .map(group => ({ value: 'group:' + group.id, label: group.name })),
                ...(document.storyboard?.shots ?? []).map((shot, index) => ({
                  value: 'card:' + shot.card_id, label: uiText('镜头') + ' ' + (index + 1) + ' · ' + shot.card_id,
                })),
                ...cards.filter(card => !document.storyboard?.shots.some(shot => shot.card_id === card.id)).map(card => ({ value: 'card:' + card.id,
                  label: (document.display_titles?.['card:' + card.id] || ('name' in card && card.name) || uiText(cardTitles[card.type ?? ''] ?? card.type ?? '卡片')) + ' · ' + card.id })),
              ]} />}
            <Suggestion block items={() => starters.map(value => ({ label: uiText(value), value: uiText(value) }))}
              onSelect={fillSuggestion}>
              {({ onTrigger, onKeyDown, open: suggestionsOpen }) => (
                <Sender aria-label={uiText("给画布助手发消息")} value={draft}
                  placeholder={uiText("输入问题，或输入 / 查看提问建议")}
                  className="canvas-assistant-sender" suffix={false}
                  autoSize={{ minRows: 2, maxRows: 4 }} disabled={draftPromoting || (draftLocked && !questionKey)}
                  onChange={value => {
                    updateDraft(Array.from(value).slice(0, 16000).join(''))
                    if (value === '/' || suggestionsOpen) onTrigger(value === '/' ? undefined : false)
                    if (value.endsWith('@')) setBrowseReferences(true)
                  }}
                  onPaste={event => {
                    const reference = readCardReference(event.clipboardData.getData('text/plain'))
                    if (!reference) return
                    event.preventDefault()
                    if (reference.canvasId === canvasId) {
                      if (reference.group) {
                        const { id, name } = reference.group
                        setReferenceGroups(previous => [...previous.filter(group => group.id !== id),
                          { id, name, members: reference.cardIds }])
                        pending.current = undefined
                      } else addCardReferences(reference.cardIds)
                    } else {
                      if (!(reference.canvasId in externalReferences) && Object.keys(externalReferences).filter(key => externalReferences[key].length).length >= 3) {
                        setConfirmationHint(uiText('每轮最多引用三个其他画布'))
                        return
                      }
                      const ids = [...new Set([...(externalReferences[reference.canvasId] ?? []), ...reference.cardIds])]
                      if (reference.group && ids.length > 20) {
                        setConfirmationHint(uiText('其他画布的编组超过单轮可引用范围，请减少引用卡片。'))
                        return
                      }
                      if (reference.group) {
                        const group = { ...reference.group, card_ids: reference.cardIds }
                        setExternalGroups(previous => ({ ...previous, [reference.canvasId]: [
                          ...(previous[reference.canvasId] ?? []).filter(item => item.id !== group.id), group,
                        ] }))
                      }
                      setExternalReferences(previous => ({ ...previous, [reference.canvasId]: ids.slice(0, 20) }))
                      pending.current = undefined
                    }
                  }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) {
                      event.stopPropagation()
                      return false
                    }
                    const submitKey = event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
                    if (suggestionsOpen && (submitKey || ['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key))) {
                      onKeyDown(event)
                      // Cascader tracks the active option. Escape closes only its popup.
                      if (event.key === 'Escape') event.stopPropagation()
                      return false
                    }
                    // Keep the Cascader trigger from consuming spaces or native newlines in the textarea.
                    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
                    if (submitKey) {
                      event.preventDefault()
                      if (canSend) void send()
                    }
                    return false
                  }} />
              )}
            </Suggestion>
            {modelError && <span role="alert">{uiText("无法读取或切换助手模型")}</span>}
            <div className="canvas-assistant-footer">
              {add}
              <Select className="canvas-assistant-approval" variant="borderless"
                aria-label={uiText('审批模式')} value={!localDraft && automaticApproval ? 'automatic' : 'manual'}
                disabled={!!runningId || sending || savingApproval || !turns} popupMatchSelectWidth={false}
                onChange={value => { void chooseApproval(value === 'automatic') }}
                labelRender={({ value }) => uiText(value === 'automatic' ? '自动审批' : '手动审批')}
                options={[
                  { value: 'manual', label: uiText('手动审批') },
                  { value: 'automatic', disabled: localDraft,
                    label: uiText(localDraft ? '自动审批明确请求（保存画布后可用）' : '自动审批明确请求') },
                ]} />
              <div className="canvas-assistant-send-actions">
                <Select className="canvas-assistant-model" variant="borderless" value={modelId ?? ''} aria-label={uiText("助手模型")} popupMatchSelectWidth={false} optionLabelProp="short"
                  disabled={draftPromoting || sending || savingModel || !turns || !!pendingQuestion} onChange={selected => { void chooseModel(selected) }}
                  options={[
                    { label: defaultModel ? uiText("默认模型") + ' · ' + modelLabel(defaultModel) : uiText("默认模型"),
                      short: defaultModel?.name ?? uiText("默认模型"), value: '' },
                    ...models.map(model => ({
                      label: modelLabel(model), short: model.name, value: model.id,
                      disabled: !model.effective_capabilities?.text_inputs || !model.effective_capabilities?.text_outputs,
                    })),
                  ]} />
                {runningId ? <WorkbenchIconButton className="canvas-assistant-primary"
                  label={uiText('停止回复')} title={uiText('停止回复')} tooltipOpen={false} icon={<StopOutlined />} variant="primary" loading={stopping === runningId}
                  onClick={() => { void stopTurn(runningId) }} />
                  : <WorkbenchIconButton className="canvas-assistant-primary"
                    label={uiText("发送消息")} title={uiText("发送消息")} tooltipOpen={false} icon={<ArrowUpOutlined />}
                    htmlType="submit" variant="primary"
                    disabled={!canSend} />}
              </div>
            </div>
          </>}
        </CanvasAssistantAttachments>
      </form>
    </aside>}
  </div>
}
