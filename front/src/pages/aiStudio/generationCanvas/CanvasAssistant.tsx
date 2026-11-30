import { assistantSkillDetails, AssistantSkillDetails } from './AssistantSkillDetails'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpOutlined, CommentOutlined, CloseOutlined, MessageOutlined, StopOutlined } from '@ant-design/icons'
import { Alert, Input, Select, Spin } from 'antd'
import { XMarkdown } from '@ant-design/x-markdown'
import { Sender, Suggestion, ThoughtChain } from '@ant-design/x'
import { WorkbenchChatCopy, WorkbenchChatReplyFooter, WorkbenchChatStatus, WorkbenchChatToolCalls } from '../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchChatChoice, WorkbenchChatDecision, WorkbenchChatDecisionEntry, type WorkbenchChatDecisionPlacement } from '../../../components/workbench/WorkbenchChatDecision'
import { useWorkbenchChatToolActivity, useWorkbenchChatToolDisclosure } from '../../../components/workbench/WorkbenchChatToolActivity'
import { WorkbenchConversation } from '../../../components/workbench/WorkbenchConversation'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { bindChatSession, chatClient } from '../../../services/chatSession'
import { useChatTurnLifecycle } from '../../../services/chatTurnLifecycle'
import { canvasAssistantLifecycle } from './canvasAssistantLifecycle'
import { ApiError, LlmService, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasDocument, CanvasAssistantConfirmationChoice, CanvasAssistantDraftContext, CanvasAssistantExchange, CanvasAssistantFieldRevision, CanvasAssistantGroupReference, CanvasAssistantLayout, CanvasAssistantMessage, CanvasAssistantVersionConfirmationChoice, FileRead, ModelRead } from '../../../services/generated'
import { AssistantEditGroups, AssistantProposal, groupIsPending, type ApprovalBatchSelection, type CardReviewScope } from './AssistantProposal'
import { AssistantMarkdownTable } from './AssistantMarkdownTable'
import { AssistantProposalResult } from './AssistantProposalResult'
import type { ConflictBatchSelection, ConflictReviewScope } from './AssistantWriteConflicts'
import { readConflictSubmission, writeConflictSubmission, type ConflictSubmission } from './assistantConflictSubmission'
import { AssistantLayout } from './AssistantLayout'
import type { AssistantLayoutOutcome } from './assistantLayoutEditor'
import { AssistantGeneration } from './AssistantGeneration'
import { AssistantActionSummary } from './AssistantActionSummary'
import { useUiText } from '../../../uiText'
import { CanvasAssistantAttachments, CanvasAssistantEvidence } from './CanvasAssistantAttachments'
import { readDraftAssistant } from './draftAssistant'
import { proposalHighlight, type AssistantHighlight } from './assistantHighlight'
import { readCardReference } from './cardClipboard'
import './canvasAssistant.css'

function confirmationKind(text: string) {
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

type AssistantSendError = 'text' | 'tools' | 'reply' | 'context-limit' | 'target' | 'proposal' | 'timeout' | 'model' | 'media-input' | 'stale-preview'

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

export function CanvasAssistant({ canvasId, projectId, storyboard, cards, cardTitles, localDraft, saveForAssistant, draftPromoting, selectedCards, readDraft, approve, approvalDisabled, applyLayout, openRun, highlight, onHighlight, onLocate, document, assistantUndone }: {
  canvasId: string
  assistantUndone: string[]
  document: CanvasDocument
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
  approve: (sourceId: string, groupIds?: string[], automatic?: boolean, approveLayout?: boolean, reviewCard?: string, confirmationText?: string, confirmationChoices?: CanvasAssistantConfirmationChoice[], versionChoices?: CanvasAssistantVersionConfirmationChoice[]) => Promise<boolean>
  approvalDisabled: boolean
  applyLayout: (sourceId: string, proposal: CanvasAssistantLayout, claim: () => Promise<void>) => Promise<AssistantLayoutOutcome>
  openRun: (runId: string) => void
  readDraft: () => Pick<CanvasAssistantDraftContext, 'draft' | 'revision' | 'layout_positions'>
}) {
  const uiText = useUiText()
  const trigger = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const adapter = useMemo(() => canvasAssistantLifecycle(projectId), [projectId])
  const lifecycle = useChatTurnLifecycle(open && !localDraft ? canvasId : undefined, adapter)
  const {snapshot, refresh} = lifecycle
  const [turns, setTurns] = useState<CanvasAssistantExchange[]>()
  const [retryLoad, setRetryLoad] = useState(0)
  const historyError = !!lifecycle.error && !snapshot
  const panelOpen = useRef(false)
  const [draft, setDraft] = useState('')
  const [repairSource, setRepairSource] = useState<string>()
  const [cardReferences, setCardReferences] = useState<string[]>([])
  const [externalReferences, setExternalReferences] = useState<Record<string, string[]>>({})
  const [externalGroups, setExternalGroups] = useState<Record<string, CanvasAssistantGroupReference[]>>({})
  const [referenceGroups, setReferenceGroups] = useState<{ id: string; name: string; members: string[] }[]>([])
  const [browseReferences, setBrowseReferences] = useState(false)
  const referenceIds = [...new Set([...cardReferences, ...referenceGroups.flatMap(group => group.members)])]
  const referenceIsMissing = referenceIds.some(id => !cards.some(card => card.id === id))
  const addCardReferences = (ids: string[]) => {
    setCardReferences(previous => [...new Set([...previous, ...ids])])
    pending.current = undefined
  }
  const [referenceFiles, setReferenceFiles] = useState<FileRead[]>([])
  const [uploadingReference, setUploadingReference] = useState(false)
  const [revising, setRevising] = useState<CanvasAssistantExchange>()
  const [revisingField, setRevisingField] = useState<CanvasAssistantFieldRevision>()
  const [selectedGroups, setSelectedGroups] = useState<Record<string, string[]>>({})
  const [confirmationHint, setConfirmationHint] = useState<string>()
  const composer = useRef<HTMLFormElement>(null)
  const [approvalBatch, setApprovalBatch] = useState<((ApprovalBatchSelection | ConflictBatchSelection | (ApprovalBatchSelection & { versionChoices: CanvasAssistantVersionConfirmationChoice[] })) & { sourceId: string })>()
  const [recoveryBatch, setRecoveryBatch] = useState(() => localDraft ? undefined : readConflictSubmission(canvasId, projectId))
  const [submittingBatch, setSubmittingBatch] = useState(false)
  const [approvalBatchError, setApprovalBatchError] = useState(false)
  const batchSubmit = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (open && (approvalBatch || recoveryBatch)) batchSubmit.current?.focus()
  }, [open, approvalBatch, recoveryBatch])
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
      canvasId, projectId, sourceId, requestBody: { ...decision, action: 'reject', group_ids: groupIds },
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
  const toolActivity = useWorkbenchChatToolActivity(progress?.tool_calls)
  const toolDisclosure = useWorkbenchChatToolDisclosure(canvasId)
  const pendingQuestion = snapshot?.pending_question
  const [questionAnswer, setQuestionAnswer] = useState('')
  const [decisionTarget, setDecisionTarget] = useState<HTMLDivElement | null>(null)
  const decisionStorageKey = 'jellyfish:assistant-open-decision:' + canvasId
  const [openDecision, setOpenDecision] = useState<string | undefined>(() => {
    try { return sessionStorage.getItem(decisionStorageKey) ?? undefined } catch { return undefined }
  })
  const [closedQuestion, setClosedQuestion] = useState<string>()
  const questionKey = pendingQuestion && pendingServerRequest
    ? 'question:' + JSON.stringify([pendingServerRequest.request_id, pendingQuestion.id]) : undefined
  const activeQuestion = questionKey !== closedQuestion ? questionKey : undefined
  const batchPending = !!(approvalBatch || recoveryBatch)
  const activeDecision = activeQuestion ?? openDecision
  const showDecision = (key?: string) => {
    setOpenDecision(key)
    try {
      if (key) sessionStorage.setItem(decisionStorageKey, key)
      else sessionStorage.removeItem(decisionStorageKey)
    } catch { /* The panel can be reopened from its message. */ }
  }
  const decisionPlacement = (key: string): WorkbenchChatDecisionPlacement => ({
    target: decisionTarget,
    open: !batchPending && activeDecision === key,
    disabled: batchPending,
    setOpen: value => {
      if (key === questionKey) {
        setClosedQuestion(value ? undefined : key)
        if (!value) showDecision()
      } else {
        if (questionKey) setClosedQuestion(questionKey)
        showDecision(value ? key : undefined)
      }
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
  const displayedTurns = liveTurn ? [...(turns ?? []), liveTurn] : turns
  const visibleProposalIssues = (turn: CanvasAssistantExchange) => turn.proposal_issues?.filter(issue =>
    issue.group === null || issue.group === undefined ||
    (issue.operation !== null && issue.operation !== undefined) || !turn.approval_audit?.some(entry =>
      entry.outcome === 'conflict' && entry.decision_id && entry.group_ids?.includes(String(issue.group)))) ?? []
  const runningId = pendingQuestion ? undefined : lifecycle.stoppableTurn
  const activeRequestId = lifecycle.commandPending ? lifecycle.stoppableTurn : undefined
  const draftText = draft.trim()
  const canSend = !!draftText && !!turns && !draftPromoting &&
    !stopping && !savingModel && !savingApproval && !uploadingReference && !referenceIsMissing &&
    !pendingQuestion && !lifecycle.busy && !sending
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

  const updateDraft = (value: string) => {
    setConfirmationHint(undefined)
    setDraft(value)
    if (!value.trim()) setRepairSource(undefined)
    pending.current = undefined
    setSendError(undefined)
  }

  const waitingLayout = turns?.find(turn => turn.layout?.state === 'executing' || !turn.stopped && turn.layout?.state === 'waiting')
  const layoutEditor = useRef(applyLayout)
  layoutEditor.current = applyLayout

  useEffect(() => {
    if (!waitingLayout?.layout || approvalDisabled) return
    const { layout, request_id: sourceId } = waitingLayout
    let active = true
    let busy = false
    const execute = async () => {
      if (!active || busy) return
      busy = true
      try {
        const outcome = await layoutEditor.current(sourceId, layout, async () => {
          await chatClient.canvasLayout({ projectId, canvasId, sourceId, requestBody: { action: 'claim' } })
        })
        if (!active || outcome === 'deferred') return
        const { data } = await chatClient.canvasLayout({
          projectId, canvasId, sourceId, requestBody: { action: outcome },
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
  }, [waitingLayout, approvalDisabled, canvasId, projectId, refresh])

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
      if (stopped === false) setStopError(true)
      if (!stopped) return
      if (revising?.request_id === sourceId) {
        setRevising(undefined)
        setRevisingField(undefined)
        pending.current = undefined
      }
    } finally { setStopping(undefined) }
  }

  const decideLayout = async (sourceId: string, action: 'approve' | 'reject') => {
    const { data } = await chatClient.canvasLayout({
      projectId, canvasId, sourceId, requestBody: { action },
    })
    if (!data) throw new Error('missing assistant layout decision')
    setTurns(previous => previous?.map(entry => entry.request_id === sourceId ? { ...entry, layout: data } : entry))
  }

  const cancelRun = async (runId: string) => {
    await Canvases.canvasCancelRun({ canvasId, projectId, runId })
    await refresh()
  }

  const close = () => {
    panelOpen.current = false
    setOpen(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  const refreshDecision = async (sourceId: string, clearSelection = true) => {
    if (!await refresh()) {
      setRetryLoad(value => value + 1)
      return false
    }
    if (clearSelection) setSelectedGroups(current => ({ ...current, [sourceId]: [] }))
    if (revising?.request_id === sourceId) {
      pending.current = undefined
      setRevising(undefined)
    }
    return true
  }

  const approveProposal = async (sourceId: string, groups?: string[], includeLayout?: boolean,
    reviewCard?: string, confirmationText?: string, confirmationChoices?: CanvasAssistantConfirmationChoice[], versionChoices?: CanvasAssistantVersionConfirmationChoice[]) => {
    const accepted = await approve(sourceId, groups, false, includeLayout, reviewCard, confirmationText, confirmationChoices, versionChoices)
    const refreshed = await refreshDecision(sourceId, accepted)
    if (accepted && !refreshed) setConfirmationHint(uiText('已收到审批结果，正在重新读取对话。'))
    return accepted
  }

  const decideOrdinaryGroups = (turn: CanvasAssistantExchange, action: 'approve' | 'reject', groupIds: string[]) => {
    const groups = turn.proposal?.groups?.filter(group => groupIds.includes(group.id)) ?? []
    const lines = groups.map(group => uiText(action === 'approve' ? '{{name}}：批准' : '{{name}}：拒绝',
      { name: uiText(group.title) }))
    return approveProposal(turn.request_id, groupIds, undefined, undefined, transcript(lines),
      groups.map(group => ({ group_id: group.id, action })))
  }

  const reviseCardMessage = (turn: CanvasAssistantExchange, cardId: string, text: string): CanvasAssistantMessage => ({
    request_id: crypto.randomUUID(), text, revises: turn.request_id, revises_card_id: cardId,
    stream_reply: true, context: { ...readDraft(), scope: 'canvas' },
    attachment_file_ids: turn.attachments?.map(file => file.file_id) ?? [],
  })

  const submitApprovalBatch = async () => {
    if ((!approvalBatch && !recoveryBatch) || submittingBatch || approvalDisabled) return
    setSubmittingBatch(true)
    setApprovalBatchError(false)
    let attempt: ConflictSubmission | undefined = recoveryBatch
    try {
      let accepted: boolean
      if (!attempt && approvalBatch && 'conflictChoices' in approvalBatch) {
        attempt = {
          sourceId: approvalBatch.sourceId, lines: approvalBatch.lines,
          requestBody: { action: approvalBatch.previewAll ? 'repreview_conflicts' : 'resolve_conflicts', decision_id: crypto.randomUUID(), expected_revision: readDraft().revision,
            confirmation_text: transcript(approvalBatch.lines), conflict_choices: approvalBatch.conflictChoices },
        }
        writeConflictSubmission(canvasId, projectId, attempt)
        setRecoveryBatch(attempt)
      }
      if (attempt) {
        const { sourceId, requestBody } = attempt
        const { data } = await chatClient.canvasDecide({ canvasId, projectId, sourceId, requestBody })
        accepted = !!data && await refresh() && !data.confirmation_in_progress
        if (accepted) {
          writeConflictSubmission(canvasId, projectId)
          setRecoveryBatch(undefined)
          if (approvalBatch && 'conflictChoices' in approvalBatch && approvalBatch.sourceId === sourceId) {
            approvalBatch.complete()
            setApprovalBatch(current => current === approvalBatch ? undefined : current)
          }
        }
      } else if (approvalBatch && !('conflictChoices' in approvalBatch)) {
        const text = transcript(approvalBatch.lines)
        accepted = 'versionChoices' in approvalBatch
          ? await approveProposal(approvalBatch.sourceId, undefined, undefined, undefined, text, undefined, approvalBatch.versionChoices)
          : await approveProposal(approvalBatch.sourceId, approvalBatch.groupIds, undefined, undefined, text, approvalBatch.choices)
        if (accepted) setApprovalBatch(undefined)
      } else return
      if (!accepted) setApprovalBatchError(true)
    } catch (error) {
      if (attempt && error instanceof ApiError && [403, 404, 409, 422].includes(error.status)) {
        writeConflictSubmission(canvasId, projectId)
        setRecoveryBatch(undefined)
        if (approvalBatch && 'conflictChoices' in approvalBatch && approvalBatch.sourceId === attempt.sourceId) {
          approvalBatch.reopen()
          setApprovalBatch(current => current === approvalBatch ? undefined : current)
        }
        await refresh()
      }
      setApprovalBatchError(true)
    } finally {
      setSubmittingBatch(false)
    }
  }

  const send = async (resume?: CanvasAssistantMessage, replan = false) => {
    const text = (resume?.text ?? draft).trim()
    if (!resume && /^(按此方案继续|写入画布|送审)[。！!]?$/.test(text)) {
      const latest = turns ? turns[turns.length - 1] : undefined
      if (latest?.preview && !latest.stopped && !turns?.some(turn => turn.submitted_preview_id === latest.preview?.id)) {
        resume = { request_id: crypto.randomUUID(), text, submit_preview_id: latest.preview.id,
          context: { ...readDraft(), scope: 'canvas' } }
      }
    }
    if (draftPromoting || savingModel || savingApproval || uploadingReference || !turns || !text) return
    const intent = resume ? undefined : confirmationKind(text)
    if (sendingNow.current || lifecycle.busy || pendingQuestion) return
    let revision = revising
    let fieldRevision = revisingField
    if (intent) {
      if (approvalBatch || recoveryBatch || submittingBatch) {
        holdTextConfirmation()
        return
      }
      const specialReviews = [...previewReviewScopes.current.values(),
        ...[...conflictReviewScopes.current.values()].filter(scope => scope.active)]
      const ordinaryReviews = [...cardReviewScopes.current.values()]
      if (specialReviews.length) {
        const scope = !ordinaryReviews.length && specialReviews.length === 1 ? specialReviews[0] : undefined
        if (!scope || scope.disabled || !scope.choose || (intent !== 'selected' && intent !== 'revise')) {
          holdTextConfirmation()
          return
        }
        if (scope.choose(intent === 'revise' ? 'revise' : 'approve', intent === 'revise' ? text : undefined)) {
          setDraft('')
          setConfirmationHint(undefined)
          pending.current = undefined
        } else setConfirmationHint(uiText('请在当前卡中选择要处理的改动组。'))
        return
      }
      const pendingPreviewBatch = turns.some(turn => previewBatches.has(turn.request_id)
        && turn.proposal?.groups?.some(group => groupIsPending(group, turn.approval_audit)))
      if (!ordinaryReviews.length && (pendingPreviewBatch || conflictReviewScopes.current.size)) {
        holdTextConfirmation()
        return
      }
      const candidates = turns.filter(turn => !previewBatches.has(turn.request_id) && !turn.stopped && turn.proposal &&
        (turn.proposal.state ?? 'pending') === 'pending' &&
        (!turn.proposal.groups || turn.proposal.groups.some(group => groupIsPending(group, turn.approval_audit))))
      const checked = (turn: CanvasAssistantExchange) => turn.proposal?.groups
        ?.filter(group => groupIsPending(group, turn.approval_audit) && selectedGroups[turn.request_id]?.includes(group.id))
        .map(group => group.id) ?? []
      const visibleReviews = candidates.filter(turn => cardReviewScopes.current.has(turn.request_id))
      const highlighted = visibleReviews.length ? visibleReviews : candidates.filter(turn => checked(turn).length)
      const target = candidates.length === 1 ? candidates[0] : highlighted.length === 1 ? highlighted[0] : undefined
      const reviewScope = target && cardReviewScopes.current.get(target.request_id)
      if (!target?.proposal) {
        if (intent !== 'write' || candidates.length) {
          setConfirmationHint(candidates.length
            ? uiText('有多份待审批建议，请先勾选要确认的建议，或使用该建议的确认按钮。')
            : uiText('当前没有可以确认的修改建议，请核对最新对话。'))
          return
        }
      } else if (reviewScope?.disabled) {
        setConfirmationHint(uiText('请先完成当前修订或审批操作。'))
        return
      } else if (reviewScope?.choose && (intent === 'selected' || intent === 'revise')) {
        if (reviewScope.choose(intent === 'revise' ? 'revise' : 'approve', intent === 'revise' ? text : undefined)) {
          setDraft('')
          setConfirmationHint(undefined)
          pending.current = undefined
        } else {
          setConfirmationHint(uiText('请在当前卡中选择要处理的改动组。'))
        }
        return
      } else if (intent === 'revise') {
        if (reviewScope) {
          if (localDraft) {
            setConfirmationHint(uiText('请先保存画布，再修订本卡。'))
            return
          }
          resume = reviseCardMessage(target, reviewScope.cardId, text)
        } else {
          revision = target
          if (target.request_id !== revising?.request_id) fieldRevision = undefined
        }
      } else {
        const pendingGroups = target.proposal.groups?.filter(group => groupIsPending(group, target.approval_audit))
        const available = pendingGroups?.map(group => group.id)
        const cardsToReview = new Set(pendingGroups?.flatMap(group =>
          group.review_cards.filter(id => !group.reviewed_cards?.includes(id))))
        const currentReview = intent === 'selected' ? reviewScope : undefined
        const groups = currentReview?.groupIds ?? (intent === 'all' || cardsToReview.size === 1
          ? available : undefined)
        if (available && !groups?.length) {
          setConfirmationHint(uiText('请使用建议卡上的批准按钮，或回复「全部确认」。'))
          return
        }
        if (approvalDisabled) {
          setConfirmationHint(uiText('请完成当前编辑并取得画布编辑权后再确认。'))
          return
        }
        sendingNow.current = true
        setSending(true)
        setConfirmationHint(undefined)
        try {
          const accepted = !localDraft && groups?.length && !currentReview
            ? await decideOrdinaryGroups(target, 'approve', groups)
            : await approveProposal(target.request_id, available ? groups : undefined, undefined, currentReview?.reviewCard)
          if (!accepted) throw new Error('approval failed')
          setDraft('')
          pending.current = undefined
        } catch {
          setConfirmationHint(uiText('未能完成审批，请核对画布状态后重试。'))
        } finally {
          sendingNow.current = false
          setSending(false)
        }
        return
      }
    }
    if (!resume && (pendingQuestion || referenceIsMissing)) return
    const useCurrentSelection = /(?:当前选区|当前选择)/.test(text)
    const explicitReferences = useCurrentSelection ? [] : referenceIds
    const crossCanvas = useCurrentSelection ? [] : Object.entries(externalReferences).filter(([, ids]) => ids.length)
      .map(([canvas_id, card_ids]) => ({
        canvas_id, card_ids,
        groups: externalGroups[canvas_id]?.filter(group => group.card_ids.every(id => card_ids.includes(id))),
      }))
    const revisionTargets = revision?.proposal?.groups
      ? [...new Set(revision.proposal.groups.filter(group => group.state === 'pending' &&
        (!fieldRevision || group.id === fieldRevision.group_id))
        .flatMap(group => group.edits.filter(edit => edit.target.kind !== 'add_canvas_card').map(edit => edit.card_id)))]
      : revision?.proposal ? [revision.proposal.card_id] : []
    const requestBody: CanvasAssistantMessage = resume
      ? { ...resume, request_id: crypto.randomUUID() }
      : {
          text,
          request_id: crypto.randomUUID(),
          stream_reply: true,
          repairs: repairSource,
          attachment_file_ids: referenceFiles.length ? referenceFiles.map(file => file.id) :
            revision?.attachments?.map(file => file.file_id) ?? [],
          revises: revision?.request_id,
          revises_field: fieldRevision,
          canvas_references: crossCanvas,
          context: revision?.proposal ? {
            ...readDraft(), scope: revisionTargets.length ? 'selection' : 'canvas', card_ids: revisionTargets,
          } : explicitReferences.length ? {
            ...readDraft(), scope: 'selection', card_ids: explicitReferences,
          } : crossCanvas.length ? undefined : {
            ...readDraft(), scope: 'auto', card_ids: selectedCards,
          },
        }
    const consumeDraft = !resume || (!!(resume.submit_preview_id || resume.revises_card_id) && draft.trim() === text)
      || (replan && pending.current === resume && draft.trim() === text)
    pending.current = requestBody
    if (consumeDraft) {
      setRepairSource(undefined)
      setDraft('')
      setReferenceFiles([])
      setCardReferences([])
      setReferenceGroups([])
      setExternalReferences({})
      setExternalGroups({})
    }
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
      if (!panelOpen.current) return
      const bound = bindChatSession('canvas', canvasId)
      setSending(false)
      const result = await lifecycle.submit(canvasId, {
        turnId: requestBody.request_id,
        send: () => bound.send({requestBody}),
      })
      if (!result || !panelOpen.current) return
      const turn = result.snapshot.turns.find(item => item.request_id === requestBody.request_id)
      const failure = turn?.error_code ?? result.snapshot.pending_progress?.error_code
      if (result.outcome === 'failed' || result.outcome === 'interrupted') throw new Error(failure ?? undefined)
      if (pending.current === requestBody) {
        setRevising(undefined)
        setRevisingField(undefined)
        pending.current = undefined
      }
      if (turn?.automatic_approval && !turn.stopped && !approvalDisabled && turn.proposal) {
        const groupIds = turn.proposal.groups?.map(group => group.id)
        try {
          if (!await approve(turn.request_id, groupIds, true)) setApprovalError(true)
          await refresh()
        } catch {
          setApprovalError(true)
        }
      }
      return !requestBody.conflict_retry || !!turn?.proposal
    } catch (error) {
      if (!panelOpen.current) return
      if (consumeDraft && pending.current === requestBody) {
        setDraft(text)
        setRepairSource(requestBody.repairs ?? undefined)
        setReferenceFiles(referenceFiles)
        setCardReferences(cardReferences)
        setReferenceGroups(referenceGroups)
        setExternalReferences(externalReferences)
        setExternalGroups(externalGroups)
      }
      const detail = error instanceof ApiError ? error.body?.message ?? error.body?.detail : error instanceof Error ? error.message : undefined
      if (requestBody.submit_preview_id) {
        if (error instanceof ApiError && error.status === 409) {
          pending.current = undefined
          setSendError('stale-preview')
          return
        }
      }
      if (!localDraft) setFailedReplyId(requestBody.request_id)
      setSendError(assistantSendError(detail))
    } finally {
      sendingNow.current = false
      setSending(false)
    }
  }

  const answerQuestion = async (answer: string, continuation?: 'continue' | 'defer') => {
    const turnId = pendingServerRequest?.request_id
    if (!turnId || !pendingQuestion || !answer.trim() || sendingNow.current) return
    const bound = bindChatSession('canvas', canvasId)
    const questionId = pendingQuestion.id
    sendingNow.current = true
    setSendError(undefined)
    setFailedReplyId(turnId)
    try {
      const result = await lifecycle.submit(canvasId, {
        turnId,
        questionId,
        send: () => bound.answer({turnId, requestBody: {question_id: questionId, answer, continuation}},
          continuation === 'continue' && pendingQuestion.continuation === 'new_turn'),
      })
      if (!result || !panelOpen.current) return
      setQuestionAnswer('')
      if (result.outcome === 'failed' || result.outcome === 'interrupted') {
        const failure = result.snapshot.turns.find(item => item.request_id === turnId)?.error_code
          ?? result.snapshot.pending_progress?.error_code
        setSendError(assistantSendError(failure))
      }
    } catch (error) {
      if (panelOpen.current) {
        setSendError(assistantSendError(error instanceof ApiError ? error.body?.message ?? error.body?.detail : error instanceof Error ? error.message : undefined))
      }
    } finally {
      sendingNow.current = false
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
        canvasId, projectId, requestBody: { model_id: selected || null },
      })
      if (!data) throw new Error('missing assistant model preference')
      setModelId(data.model_id)
    } catch {
      setModelError(true)
    } finally {
      setSavingModel(false)
    }
  }

  const chooseApproval = async (enabled: boolean) => {
    if (localDraft) return
    setSavingApproval(true)
    setApprovalError(false)
    try {
      const { data } = await Canvases.canvasAssistantSetApproval({
        canvasId, projectId, requestBody: { approval_mode: enabled ? 'automatic' : 'manual' },
      })
      if (!data) throw new Error('missing assistant approval preference')
      setAutomaticApproval(data.approval_mode === 'automatic')
    } catch {
      setApprovalError(true)
    } finally {
      setSavingApproval(false)
    }
  }

  const modelLabel = (model: ModelRead) => {
    const capability = model.effective_capabilities
    const modes = [
      ...(capability?.tool_calling ? [uiText("可读画布与提出修改")]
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
  const openDrawer = () => {
    panelOpen.current = true
    setOpen(true)
    const cardId = selectedCards[0]
    if (!cardId || !window.matchMedia('(min-width: 801px)').matches) return
    requestAnimationFrame(() => {
      const graph = panel.current?.closest('.generation-stage')?.querySelector('.generation-graph')
      const card = graph?.querySelector('[data-card-id="' + CSS.escape(cardId) + '"]')
      if (graph && card && card.getBoundingClientRect().right > graph.getBoundingClientRect().right) onLocate(cardId)
    })
  }
  const fillSuggestion = (text: string) => {
    updateDraft(text)
    composer.current?.querySelector('textarea')?.focus()
  }
  const previewBatches = new Map(turns?.flatMap(turn =>
    (turn.conflict_preview_versions ?? []).map(versionId => [versionId, turn.request_id] as const)))
  const previewFailures = turns?.flatMap(turn => turn.confirmation_issues ?? []).filter(issue => issue.source_id && issue.decision_id)

  const previewApproval = (turn: CanvasAssistantExchange) => {
    const presented = turns?.filter(version => previewBatches.get(version.request_id) === turn.request_id) ?? []
    const entries = presented.flatMap(version => (version.proposal?.groups ?? [])
      .filter(group => groupIsPending(group, version.approval_audit))
      .map(group => [version.request_id + ':' + group.id, { version, group }] as const))
    const mapping = new Map(entries)
    if (!mapping.size) return null
    return <section aria-label={uiText('重新预演审批')}>
      <AssistantEditGroups groups={entries.map(([id, { group }]) => ({ ...group, id }))} undone={[]}
        placement={decisionPlacement('preview:' + turn.request_id)}
        reviewStorageKey={'jellyfish:assistant-card-review:' + canvasId + ':' + turn.request_id}
        selected={selectedGroups[turn.request_id] ?? []} cardTitles={cardTitles}
        onSelectionChange={ids => setSelectedGroups(current => ({ ...current, [turn.request_id]: ids }))}
        current={() => readDraft().draft} editDisabled={approvalDisabled || sending}
        onReviewScopeChange={scope => {
          if (scope) previewReviewScopes.current.set(turn.request_id, scope)
          else previewReviewScopes.current.delete(turn.request_id)
        }}
        onBatchReady={selection => {
          setApprovalBatchError(false)
          const versionChoices = selection.choices.map(choice => {
            const candidate = mapping.get(choice.group_id)!
            return { ...choice, source_id: candidate.version.request_id, group_id: candidate.group.id }
          })
          setApprovalBatch({ ...selection, versionChoices, sourceId: turn.request_id })
        }}
        onBatchInvalidated={() => setApprovalBatch(current => current?.sourceId === turn.request_id ? undefined : current)} />
    </section>
  }

  const openProposalDecision = (requestId: string) => {
    if (batchPending) {
      batchSubmit.current?.focus()
      return
    }
    const root = previewBatches.get(requestId)
    decisionPlacement(root ? 'preview:' + root : 'approval:' + requestId).setOpen(true)
    requestAnimationFrame(() => {
      const details = decisionTarget?.querySelector<HTMLDetailsElement>('.canvas-assistant-approval-details')
      if (details) details.open = true
      const entry = details?.querySelector('summary') ?? decisionTarget?.querySelector<HTMLElement>('h4')
      entry?.focus()
    })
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

  return <div className="canvas-assistant-dock" data-open={open}>
    <WorkbenchIconButton ref={trigger} label={uiText(open ? "收起画布助手" : "打开画布助手")} icon={<CommentOutlined />}
      aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={open ? close : openDrawer} />
    {open && <aside ref={panel} id={panelId} className="canvas-assistant-panel" tabIndex={-1} aria-label={uiText("画布助手")}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && !(event.target instanceof HTMLElement && event.target.getAttribute('aria-expanded') === 'true')) {
          event.stopPropagation()
          close()
        }
      }}>
      <header className="canvas-assistant-header">
        <strong>{uiText(storyboard ? '分镜画布助手' : '自由画布助手')}</strong>
        <WorkbenchIconButton label={uiText("关闭画布助手")} icon={<CloseOutlined />} variant="quiet" onClick={close} />
      </header>
      <div ref={history} className="canvas-assistant-history" role="log" aria-live="polite" onScroll={event => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        const follow = scrollHeight - scrollTop - clientHeight < 40
        historyPosition.current = { top: scrollTop, follow }
        setReadingEarlier(!follow)
      }}>
        {approvalError && <p role="alert">{uiText("无法完成自动审批，请核对当前设置和修改建议")}</p>}
        {turns?.length === 0 && !pendingServerRequest && !sending && !draft.trim() &&
          <div className="canvas-assistant-starters">
            {starters.map(starter => <WorkbenchButton key={starter} onClick={() => fillSuggestion(uiText(starter))}>{uiText(starter)}</WorkbenchButton>)}
          </div>}
        {historyError && <Alert type="error" message={uiText("暂时无法读取助手对话")}
          action={<WorkbenchButton onClick={() => { void refresh() }}>{uiText("重试")}</WorkbenchButton>} />}
        {stopError && <Alert type="error" message={uiText("暂时无法停止助手")} />}
        {!turns && !historyError && <Spin aria-label={uiText("正在读取助手对话")} />}
        {displayedTurns?.map(turn => <article className="canvas-assistant-turn" data-assistant-turn={turn.request_id} key={turn.request_id}>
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
              content: <XMarkdown escapeRawHtml disableDefaultStyles={['table', 'th', 'td']}
                components={{ table: AssistantMarkdownTable }} className="canvas-assistant-markdown" content={turn.reply}
                streaming={{ hasNextChunk: turn === liveTurn && !!progress?.streaming && !pendingQuestion }} />,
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
              <WorkbenchButton variant="quiet" disabled={!!runningId || sending || !!draftText || !!revising ||
                !!referenceFiles.length || !!cardReferences.length || !!Object.keys(externalReferences).length} onClick={() => {
                updateDraft(uiText('请修正未完成的画布操作。'))
                setRepairSource(turn.request_id)
                composer.current?.querySelector('textarea')?.focus()
              }}>{uiText('修正未完成项')}</WorkbenchButton>
            </details>}
          {!!turn.canvas_references?.length && <details className="canvas-assistant-evidence">
            <summary>{uiText('其他画布的只读引用')}</summary>
            <ul>{turn.canvas_references.map(ref => <li key={ref.canvas_id}>{ref.canvas_id} · {ref.groups?.map(group => group.name).join('、') || ref.card_ids.join('、')}</li>)}</ul>
          </details>}
          {turn.generation && <AssistantGeneration generation={turn.generation}
            openRun={runId => { close(); openRun(runId) }} cancelRun={cancelRun} approvalDisabled={approvalDisabled}
            reapprove={async requestBody => {
              const { data } = await chatClient.canvasGeneration({
                projectId, canvasId, sourceId: turn.request_id, requestBody,
              })
              if (!data) throw new Error('missing generation approval receipt')
              setTurns(current => current?.map(entry => entry.request_id === turn.request_id ? { ...entry, generation: data } : entry))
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
            onClick={() => { void stopTurn(turn.request_id) }}>{uiText("停止助手")}</WorkbenchButton>}
          {turn.layout && <AssistantLayout layout={turn.layout} disabled={approvalDisabled || sending && !activeRequestId}
            decide={action => decideLayout(turn.request_id, action)} />}
          {turn.preview?.proposal.groups?.length ? <>
            <AssistantEditGroups groups={turn.preview.proposal.groups} readOnly
              current={() => readDraft().draft} undone={[]} selected={[]} editDisabled />
            {turns?.some(other => other.submitted_preview_id === turn.preview?.id) ?
              <small>{uiText('此预演已送审')}</small> : turn !== liveTurn && !turn.stopped && !turn.continued_turn_id && <WorkbenchButton variant="secondary"
                disabled={approvalDisabled || sending || !!runningId}
                onClick={() => void send({ request_id: crypto.randomUUID(), text: '送审',
                  submit_preview_id: turn.preview?.id, context: { ...readDraft(), scope: 'canvas' } })}>
                {uiText('送审')}
              </WorkbenchButton>}
          </> : null}
          {!!turn.conflict_preview_versions?.length && previewApproval(turn)}
          <AssistantProposalResult turn={turn} undone={assistantUndone} document={document} cardTitles={cardTitles}
            conflictPlacement={decisionPlacement('conflict:' + turn.request_id)}
            openApproval={openProposalDecision} failures={previewFailures}
            linkedTurns={revisionChains.linkedTurns.get(turn.request_id)}
            versionDetails={version => <>
              {proposalActions(version)}
              {version.proposal?.groups?.length ? <AssistantEditGroups groups={version.proposal.groups}
                audit={version.approval_audit} current={() => readDraft().draft} cardTitles={cardTitles}
                undone={version.proposal.groups.filter(group => assistantUndone.includes(version.request_id + ':' + group.id)).map(group => group.id)}
                selected={[]} editDisabled readOnly historical /> : null}
            </>}
            showResult={!revisionChains.rootByVersion.has(turn.request_id)}
            retryBlockedReason={pendingQuestion ? uiText('请先回答当前问题，再重新预演。')
              : lifecycle.busy ? uiText('助手正在处理当前请求，请稍候。')
                : approvalDisabled ? uiText('请完成当前编辑并取得画布编辑权后再确认。') : undefined}
            onConflictBatchReady={localDraft ? undefined : selection => {
              setApprovalBatchError(false)
              setApprovalBatch({ ...selection, sourceId: turn.request_id })
            }}
            onConflictReviewScopeChange={scope => {
              if (scope) conflictReviewScopes.current.set(turn.request_id, scope)
              else conflictReviewScopes.current.delete(turn.request_id)
            }}
            onConflictBatchInvalidated={() => setApprovalBatch(current => current?.sourceId === turn.request_id
              && 'conflictChoices' in current && recoveryBatch?.sourceId !== current.sourceId ? undefined : current)}>
          {proposalActions(turn)}
          {previewBatches.has(turn.request_id) ? null : turn.proposal?.groups?.length ? <AssistantEditGroups groups={turn.proposal.groups} audit={turn.approval_audit}
            placement={decisionPlacement('approval:' + turn.request_id)}
            reviewStorageKey={'jellyfish:assistant-card-review:' + canvasId + ':' + turn.request_id}
            resumeCardReview={!!turn.revises_card_id && !turn.revises_group_id}
            onReviewScopeChange={scope => {
              if (scope) cardReviewScopes.current.set(turn.request_id, scope)
              else cardReviewScopes.current.delete(turn.request_id)
            }}
            reviseCard={!localDraft && !lifecycle.busy ? async (id, feedback) => { await send(reviseCardMessage(turn, id, feedback)) } : undefined}
            cardTitles={cardTitles} generationCount={turn.generation?.state === 'waiting_approval' ? turn.generation.requested_count : 0}
            undone={turn.proposal.groups.filter(group => assistantUndone.includes(turn.request_id + ':' + group.id)).map(group => group.id)}
            selected={selectedGroups[turn.request_id] ?? []}
            onSelectionChange={ids => setSelectedGroups(current => ({ ...current, [turn.request_id]: ids }))}
            current={() => readDraft().draft}
            onBatchReady={localDraft ? undefined : selection => {
              setApprovalBatchError(false)
              setApprovalBatch({ ...selection, sourceId: turn.request_id })
            }}
            onBatchInvalidated={() => setApprovalBatch(current => current?.sourceId === turn.request_id
              && !('conflictChoices' in current) ? undefined : current)}
            reviseField={!localDraft ? (groupId, index) => {
              setRevising(turn); setRevisingField({ group_id: groupId, change_index: index })
              pending.current = undefined; setSendError(undefined)
              composer.current?.querySelector('textarea')?.focus()
            } : undefined}
            editDisabled={approvalDisabled || sending && !activeRequestId}
            revise={() => {
              setRevising(turn); setRevisingField(undefined); pending.current = undefined; setSendError(undefined)
              composer.current?.querySelector('textarea')?.focus()
            }}
            decide={async (action, groupIds, reviewCard) => {
              if (!localDraft && !reviewCard) return decideOrdinaryGroups(turn, action, groupIds)
              if (action === 'approve') return approveProposal(turn.request_id, groupIds, undefined, reviewCard)
              return await rejectProposal(turn.request_id, groupIds) && await refreshDecision(turn.request_id)
            }} /> : turn.proposal && <AssistantProposal proposal={turn.proposal} undone={assistantUndone.includes(turn.request_id + ':')} current={() => readDraft().draft} editDisabled={approvalDisabled || sending && !activeRequestId}
            placement={turn.approval_audit?.some(entry => entry.outcome !== 'manual_required')
              ? undefined : decisionPlacement('approval:' + turn.request_id)}
            revise={() => {
              setRevising(turn); setRevisingField(undefined); pending.current = undefined; setSendError(undefined)
              composer.current?.querySelector('textarea')?.focus()
            }} decide={async action => {
              if (action === 'approve') return approveProposal(turn.request_id)
              return await rejectProposal(turn.request_id) && await refreshDecision(turn.request_id)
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
            canApprove={!approvalDisabled && !sending && !batchPending && !submittingBatch && (!turn.proposal?.groups ||
              turn.proposal.groups.some(group => groupIsPending(group, turn.approval_audit) && selectedGroups[turn.request_id]?.includes(group.id)))}
            approve={async includeLayout => {
              const groups = turn.proposal?.groups?.filter(group => groupIsPending(group, turn.approval_audit) && selectedGroups[turn.request_id]?.includes(group.id))
                .map(group => group.id)
              const approved = await approveProposal(turn.request_id, groups, includeLayout)
              if (!approved) throw new Error('proposal remains pending')
            }}
            openProposal={() => openProposalDecision(turn.request_id)}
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
          {pendingQuestion && questionKey ? <WorkbenchChatDecisionEntry key={questionKey} title={uiText('创作问题')}
            summary={<span>{pendingQuestion.text}</span>} placement={decisionPlacement(questionKey)}>
            <form aria-label={uiText('创作问题')} onSubmit={event => {
              event.preventDefault()
              void answerQuestion(questionAnswer)
            }}>
              <WorkbenchChatDecision context={pendingServerRequest.text} title={pendingQuestion.text}
                kind={{ label: uiText('问题'), icon: <MessageOutlined aria-hidden="true" /> }}
                actions={!pendingQuestion.continuation && <>
                  <Input aria-label={uiText('自定义回答')} placeholder={uiText('自定义回答')} value={questionAnswer} maxLength={2000}
                    onChange={event => setQuestionAnswer(event.target.value)} disabled={sending} />
                  <WorkbenchButton variant="primary" htmlType="submit" disabled={sending || !questionAnswer.trim()}>
                    {uiText('提交回答')}
                  </WorkbenchButton>
                </>}>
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
        {(approvalBatch || recoveryBatch) && <div className="canvas-assistant-batch-summary" role="group" aria-label={uiText('本轮确认选择')}>
          <ul>{(recoveryBatch?.lines ?? recoveryBatch?.requestBody.confirmation_text.split('\n') ?? approvalBatch?.lines)?.map((line, index) =>
            <li key={index}>{line}</li>)}</ul>
          <div className="wb-chat-decision-actions">
            {!recoveryBatch && approvalBatch && <WorkbenchButton variant="quiet" disabled={submittingBatch} onClick={() => {
              const kind = 'conflictChoices' in approvalBatch ? 'conflict:' : 'versionChoices' in approvalBatch ? 'preview:' : 'approval:'
              decisionPlacement(kind + approvalBatch.sourceId).setOpen(true)
              approvalBatch.reopen()
              setApprovalBatch(undefined)
              setApprovalBatchError(false)
            }}>{uiText('返回修改')}</WorkbenchButton>}
            <WorkbenchButton ref={batchSubmit} variant="primary" disabled={approvalDisabled}
              loading={submittingBatch} onClick={() => void submitApprovalBatch()}>
              {uiText(recoveryBatch ? '重试本轮确认' : '提交本轮确认')}
            </WorkbenchButton>
          </div>
          {approvalBatchError && <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
        </div>}
        {approvalBatchError && !approvalBatch && !recoveryBatch &&
          <Alert type="warning" message={uiText('未能完成审批，请核对画布状态后重试。')} />}
        {revising?.proposal && <div className="canvas-assistant-edit-actions">
          <span>{uiText(revisingField ? '正在修订所选字段' : '正在修订修改建议')} · {uiText(revising.proposal.card_name)}</span>
          <WorkbenchButton variant="quiet" disabled={sending} onClick={() => {
            setRevising(undefined); setRevisingField(undefined); pending.current = undefined
          }}>{uiText("取消修订")}</WorkbenchButton>
        </div>}
        {confirmationHint && <Alert type="warning" message={confirmationHint} />}
        {sendError && !replyRecovered && <Alert type="error" message={sendError === 'tools'
          ? uiText("当前模型无法调用画布工具。切换支持提出画布修改的模型后，可以重新发送。")
          : sendError === 'text' ? uiText("当前模型无法进行文字对话，请切换助手模型。")
          : sendError === 'target' ? uiText('没有找到指令中点名的镜头，请核对镜头或引用对应卡片。')
          : sendError === 'context-limit' ? uiText("内容超出当前模型的上下文上限，请缩小分析范围或切换助手模型。")
          : sendError === 'stale-preview' ? uiText('这份预演无法送审，请核对原审批卡，或基于当前画布重新预演。')
          : sendError === 'proposal' ? uiText('画布提案未通过校验，本轮未修改画布。')
          : sendError === 'timeout' ? uiText('助手处理超时，请继续或缩小本轮任务。')
          : sendError === 'media-input' ? uiText('当前模型协议无法传输本轮媒体输入，请选择支持该输入的模型或调整附件。')
          : sendError === 'model' ? uiText('模型处理失败，可以重新发送或切换模型。')
            : uiText("未收到助手回复，请检查助手模型后重试")}
          action={sendError === 'proposal' && (pendingServerRequest || pending.current) && <WorkbenchButton
            variant="quiet" disabled={!!runningId} onClick={() => { void send(pending.current ?? pendingServerRequest ?? undefined, true) }}>
            {uiText('重新规划提案')}
          </WorkbenchButton>} />}
        <CanvasAssistantAttachments projectId={projectId} files={referenceFiles} uploading={uploadingReference}
          onReference={() => setBrowseReferences(value => !value)} setUploading={setUploadingReference} disabled={draftPromoting || draftLocked || !turns}
          onChange={files => {
            setReferenceFiles(files)
            pending.current = undefined
            setSendError(undefined)
          }}>
          {(add, attachments) => <>
            {attachments}
            {(!!referenceIds.length || Object.values(externalReferences).some(ids => ids.length)) && <div className="canvas-assistant-files" aria-label={uiText('引用卡片')}>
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
            {referenceIsMissing && <Alert type="warning" message={uiText('请移除失效引用或更新编组后继续。')} />}
            {browseReferences && <Select aria-label={uiText('选择引用')} placeholder={uiText('选择引用')} value={null}
              showSearch optionFilterProp="label" onChange={value => {
                const [kind, ...parts] = String(value).split(':')
                const id = parts.join(':')
                const group = document.groups?.find(item => item.id === id)
                if (kind === 'group' && group?.card_ids?.length && !referenceGroups.some(item => item.id === id)) {
                  setReferenceGroups(previous => [...previous, { id, name: group.name, members: group.card_ids ?? [] }])
                  pending.current = undefined
                } else if (kind === 'card') addCardReferences([id])
                setBrowseReferences(false)
              }} options={[
                ...(document.groups ?? []).filter(group => group.kind !== 'stack' && group.card_ids?.length)
                  .map(group => ({ value: 'group:' + group.id, label: group.name })),
                ...cards.map(card => ({ value: 'card:' + card.id,
                  label: ('name' in card && card.name) || uiText(cardTitles[card.type ?? ''] ?? card.type ?? '卡片') + ' · ' + card.id.slice(0, 8) })),
              ]} />}
            <Suggestion block items={() => starters.map(value => ({ label: uiText(value), value: uiText(value) }))}
              onSelect={fillSuggestion}>
              {({ onTrigger, onKeyDown, open: suggestionsOpen }) => (
                <Sender aria-label={uiText("给画布助手发消息")} value={draft}
                  placeholder={uiText("输入问题，或输入 / 查看提问建议")}
                  className="canvas-assistant-sender" suffix={false}
                  autoSize={{ minRows: 2, maxRows: 4 }} disabled={draftPromoting || draftLocked}
                  onChange={value => {
                    updateDraft(value.slice(0, 16000))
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
