import { adoptCanvasItem, canvasDraftKey, readLegacyCanvasItem } from './canvasDraft'
import { readWorkDraft, removeWorkDraft, writeWorkDraft } from '../../../store/workDraft'
import { retiredAcceptance } from './cardClipboard'
import { rememberCanvas } from '../project/ProjectWorkbench/recentCanvas'
import { useUiText } from '../../../uiText'
import { createGraphRules } from './graphRules'
import { createCanvasOperations } from './canvasOperations'
import { useCallback, useEffect, useRef, useState } from 'react'
import { chatClient } from '../../../services/chatSession'
import { ApiError, StudioFilesService, StudioChaptersService, StudioDirectingService as Directing, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCatalog, CanvasDiagnostic, CanvasDocument, CanvasAssistantConfirmationChoice, CanvasAssistantVersionConfirmationChoice, CanvasDraftSave, CanvasRead, CanvasSave, StoryboardApplication, StoryboardCandidate } from '../../../services/generated'
import { clearDraftAssistant, draftAssistantSnapshot } from './draftAssistant'
import { loadCurrentUser } from '../../../store/useCurrentUser'
import { useCanvasEditOwnership } from './useCanvasEditOwnership'

export const canvasRecoveryKey = (projectId: string, canvasId: string | null) =>
  `jellyfish:generation:${projectId}:${canvasId}:recovery`

export type StoryboardScope = { chapterId: string; sequenceId: string; taskId: string }
type SceneChange = StoryboardScope & ({ action: 'apply'; choices: StoryboardApplication } | { action: 'undo' | 'redo' })
export type PendingSave = CanvasSave & { scene?: SceneChange; assistantProposalId?: string; assistantGeneration?: number; assistantDecisionId?: string; assistantGroupIds?: string[]; assistantAutomatic?: boolean; assistantApproveLayout?: boolean; assistantReviewCard?: string; assistantConfirmationText?: string; assistantConfirmationChoices?: CanvasAssistantConfirmationChoice[]; assistantConfirmationVersionChoices?: CanvasAssistantVersionConfirmationChoice[]; startAssistant?: boolean; draftAssistant?: CanvasDraftSave['assistant']; draftAssistantApproval?: CanvasDraftSave['assistant_approval'] }
type StoryboardApplicationReceipt = { taskId: string; before: CanvasDocument }
export type StoryboardReviewPreparation = { revision: number; appliedTaskId?: string }
export type CanvasSettingsChanges = Partial<Pick<CanvasDocument, 'name' | 'cover_file_id'>>
export type CanvasArrangementChange = { undo: () => void; redo: () => void }
type HistoryEntry = { document: CanvasDocument; scene?: StoryboardScope; arrangement?: CanvasArrangementChange; assistantKeys?: string[] } | { apply: () => void; reverse: () => void }
type HistorySide = 'past' | 'future'
// 仅同标签页的工作台应用交接，刷新自然清空；修订不符时丢弃。
const storyboardHandoffs = new Map<string, { revision: number; entry: HistoryEntry; receipt?: StoryboardApplicationReceipt }>()

type Recovery = { schema: 1; baseline: CanvasRead; document: CanvasDocument; pending?: PendingSave }
const validDocument = (value: CanvasDocument, projectId: string, canvasId: string) => value && value.id === canvasId && (value.project_id || '') === projectId && typeof value.name === 'string' && Array.isArray(value.cards) && value.cards.every(card => card && typeof card.id === 'string' && typeof card.type === 'string')
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function validRecovery(saved: Recovery, projectId: string, canvasId: string) {
  return saved?.schema === 1 && saved.baseline?.id === canvasId && (saved.baseline.project_id || '') === projectId &&
    Number.isInteger(saved.baseline.revision) && validDocument(saved.baseline.document, projectId, canvasId) &&
    validDocument(saved.document, projectId, canvasId) && (!saved.pending ||
      (typeof saved.pending.request_id === 'string' && Number.isInteger(saved.pending.expected_revision) &&
        validDocument(saved.pending.document as CanvasDocument, projectId, canvasId)))
}
const preservesFixedSource = (server: CanvasDocument, draft: CanvasDocument) => {
  if (!same(server.fixed_source ?? null, draft.fixed_source ?? null) ||
      !same(server.archived_sources ?? [], draft.archived_sources ?? [])) return false
  return [server.fixed_source, ...(server.archived_sources ?? [])].every(source => !source ||
    same(server.cards?.find(card => card.id === source.card_id), draft.cards?.find(card => card.id === source.card_id)))
}
const settingsSave = (requestId?: string) => requestId?.startsWith('settings:') === true
const rejectedSave = (reason: unknown, settings = false): reason is ApiError => reason instanceof ApiError &&
  ([400, 409, 422].includes(reason.status) || (settings && reason.status === 404))
const renameSave = (requestId?: string) => requestId?.startsWith('rename:') === true
const manualPromptSave = (requestId?: string) => requestId?.startsWith('manual-prompt:') === true
const visualContinuitySave = (requestId?: string) => requestId?.startsWith('visual-continuity:') === true
const initialStoryboardSave = (requestId: string) => requestId.startsWith('storyboard:')
/** 仅已核实的分镜应用回执可为布局提供应用前文档。 */
const storyboardApplicationReceipt = (command: PendingSave, before: CanvasDocument, after: CanvasDocument): StoryboardApplicationReceipt | undefined => {
  const taskId = after.storyboard?.task_id
  if (!taskId || before.storyboard?.task_id === taskId) return
  if (command.scene ? command.scene.action === 'apply' && command.scene.taskId === taskId : command.request_id === `storyboard:${taskId}`) {
    return { taskId, before }
  }
}
const markStoryboardEdits = (before: CanvasDocument, next: CanvasDocument): CanvasDocument => {
  if (!next.storyboard || before.storyboard?.task_id !== next.storyboard.task_id) return next
  const old = new Map(before.cards?.map(card => [card.id, card]))
  const origins = { ...next.storyboard.origins }
  for (const card of next.cards || []) {
    if (origins[card.id] && old.has(card.id) && !same(card, old.get(card.id))) {
      origins[card.id] = { ...origins[card.id], manually_edited: true }
    }
  }
  return { ...next, storyboard: { ...next.storyboard, origins } }
}
const describe = (reason: unknown) => reason instanceof ApiError
  ? `${reason.body?.data?.code || reason.status}: ${reason.body?.data?.message || reason.body?.message || '保存失败，请重试'}` : '请求结果未知，请重试核实原请求'

/** 文档快照串行保存；原回执只推进基线，绝不替换仍在编辑的正文。 */
export function useGenerationCanvasEditor(projectId: string, canvasId: string | null, refreshOnOwnership = true, sceneSave?: (projectId: string, canvas: CanvasRead, command: PendingSave) => Promise<CanvasRead>, freeDraft = false, chapterId?: string) {
  const uiText = useUiText()
  const key = canvasDraftKey(projectId, canvasId ?? '', 'recovery')
  const [takeover, setTakeover] = useState(0)
  const verifyOwner = useCallback(async () => !!await loadCurrentUser(true) &&
    key === canvasDraftKey(projectId, canvasId ?? '', 'recovery'), [key, projectId, canvasId])
  const verifyTakeover = useCallback(async () => {
    if (!await verifyOwner()) return false
    // 重新读取正式内容及本机未决回执，不能沿用只读窗口首次打开时的快照。
    setTakeover(value => value + 1)
    return true
  }, [verifyOwner])
  const ownership = useCanvasEditOwnership(canvasDraftKey(projectId, canvasId ?? '', 'editor'), verifyTakeover)
  const { canEdit } = ownership
  const [current, setCurrent] = useState<CanvasRead>()
  const [document, setDocument] = useState<CanvasDocument>()
  const [saving, setSaving] = useState(false)
  const [initialApplying, setInitialApplying] = useState(false)
  const [storyboardApplication, setStoryboardApplication] = useState<StoryboardApplicationReceipt>()
  const [error, setError] = useState('')
  const [failedDiagnostic, setFailedDiagnostic] = useState<{ scope: string; document: unknown; issue: CanvasDiagnostic }>()
  const [storageError, setStorageError] = useState('')
  const [checkedReceipt, setCheckedReceipt] = useState<boolean>()
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [alternate, setAlternate] = useState<Recovery>()
  const [recovery, setRecovery] = useState<Recovery>()
  const [conflictServer, setConflictServer] = useState<CanvasRead>()
  const [conflict, setConflict] = useState(false)
  const [settingsDraft, setSettingsDraft] = useState<CanvasSettingsChanges>()
  const state = useRef<{ scope: string; draftKey?: string; current?: CanvasRead; document?: CanvasDocument; pending?: PendingSave; blocked?: CanvasDocument; recovery?: Recovery; initialBefore?: CanvasDocument; conflict: boolean }>({ scope: key, conflict: false })
  const cleaner = useRef<(value: CanvasDocument) => CanvasDocument>()
  const configureCatalog = useCallback((catalog: CanvasCatalog) => {
    const clean = createCanvasOperations(createGraphRules(catalog)).clean
    const allowed = new Set(catalog.cards.map(card => card.type))
    cleaner.current = value => {
      if (value.cards?.some(card => !allowed.has(card.type || '') || retiredAcceptance(card))) throw new Error(uiText("本地文档包含当前画布不支持的卡片"))
      return clean(value)
    }
  }, [uiText])
  const inFlight = useRef<Promise<boolean>>()
  const handoffHistory = useRef(false)
  const history = useRef<{ scope: string; past: HistoryEntry[]; future: HistoryEntry[] }>({ scope: key, past: [], future: [] })
  const dirty = !!document && !!current && !same(document, current.document)
  const persist = () => {
    const s = state.current
    if (s.scope !== key || !s.current || !s.document || s.recovery || !ownership.canEdit()) return
    try {
      const target = s.draftKey ?? key
      if (same(s.document, s.current.document) && !s.pending) {
        removeWorkDraft(target)
        s.draftKey = undefined
      } else writeWorkDraft(target, { schema: 1, baseline: s.current, document: s.document, pending: s.pending })
      setStorageError('')
    } catch { setStorageError(uiText("浏览器存储不可用，本地恢复保护失败；请保存后再离开")) }
  }
  const readCanvas = useCallback((id: string, allowDraft: boolean) => freeDraft && allowDraft
    ? Canvases.canvasDraftRead({ canvasId: id })
    : Canvases.canvasGet({ projectId, canvasId: id }), [freeDraft, projectId])
  useEffect(() => {
    let active = true
    state.current = { scope: key, conflict: false }; inFlight.current = undefined; cleaner.current = undefined
    history.current = { scope: key, past: [], future: [] }
    setConflictServer(undefined)
    setStoryboardApplication(undefined)
    setSettingsDraft(undefined)
    setCurrent(undefined); setDocument(undefined); setError(''); setConflict(false); setRecovery(undefined); setAlternate(undefined); setCheckedReceipt(undefined); setUnconfirmed(false); setSaving(false); setInitialApplying(false)
    if (canvasId) void readCanvas(canvasId, true).then(response => {
      if (!active || !response.data) return
      const server = response.data
      const source = server.document.fixed_source
      if (chapterId && (!source?.whole_chapter || source.chapter_id !== chapterId)) {
        setError(uiText("此画布不属于当前章节"))
        return
      }
      if (chapterId) rememberCanvas(projectId, { chapterId, id: canvasId, kind: 'canvas' })
      state.current = { scope: key, current: server, document: server.document, conflict: false }
      const handoff = storyboardHandoffs.get(key)
      storyboardHandoffs.delete(key)
      if (handoff?.revision === server.revision) {
        history.current.past = [handoff.entry]
        handoffHistory.current = true
        setStoryboardApplication(handoff.receipt)
      }
      setCurrent(server); setDocument(server.document)
      try {
        const scoped = readWorkDraft(key)
        if (scoped) {
          if (!validRecovery(scoped, projectId, canvasId)) throw new Error('invalid recovery')
          state.current.recovery = scoped; setRecovery(scoped)
        }
        const legacy = canvasRecoveryKey(projectId, canvasId)
        const raw = readLegacyCanvasItem(legacy)
        const previous = readWorkDraft(key + ':previous')
        const older = previous ?? (raw && JSON.parse(raw))
        if (older) {
          if (!validRecovery(older, projectId, canvasId) || (!previous && ('draftKey' in older || 'draftVersion' in older))) throw new Error('invalid recovery')
          const independent = !!older.pending || (!same(older.document, older.baseline.document) && !same(older.document, server.document))
          if (scoped && independent && (!same(older.document, scoped.document) || !same(older.pending, scoped.pending))) {
            setAlternate(older)
          } else if (!scoped && independent) {
            state.current.draftKey = previous ? key + ':previous' : key
            state.current.recovery = older; setRecovery(older)
            if (raw && !older.draftKey && canEdit()) adoptCanvasItem(key, legacy, raw, older)
          } else if (raw && scoped && same(scoped.document, older.document) && same(scoped.pending, older.pending) &&
            canEdit() && readLegacyCanvasItem(legacy) === raw) localStorage.removeItem(legacy)
        }
      } catch { setStorageError('本地恢复记录无法读取；未覆盖服务器内容') }
    }).catch(reason => { if (active) setError(reason instanceof ApiError && reason.status === 404 ? '此画布已不可用' : describe(reason)) })
    return () => { active = false }
  }, [uiText, key, projectId, chapterId, canvasId, readCanvas, takeover, canEdit])
  const edit = (next: CanvasDocument | ((previous: CanvasDocument) => CanvasDocument), arrangement?: CanvasArrangementChange) => {
    const s = state.current
    if (!ownership.canEdit() || !s.document || s.recovery || s.initialBefore || s.scope !== key) return
    const proposed = typeof next === 'function' ? next(s.document) : next
    const value = markStoryboardEdits(s.document, proposed)
    if (!arrangement && same(value, s.document)) return
    history.current = { scope: key, past: [...history.current.past.slice(-49), { document: s.document, arrangement }], future: [] }
    setUndoFeedback(undefined)
    s.document = value
    arrangement?.redo(); setDocument(s.document); persist()
  }
  const [, refreshHistory] = useState(0)
  const [undoLabels, setUndoLabels] = useState<{ key: string; ids: string[] }>()
  // 普通保存保留会话历史，刷新恢复先清空历史，再按同一条命令重建一步。
  const recordConfirmedSave = (command: PendingSave, before: CanvasDocument, after: CanvasDocument, appliedGroups?: string[]) => {
    const applied = storyboardApplicationReceipt(command, before, after)
    if (applied) setStoryboardApplication(applied)
    const source = command.assistantProposalId ?? command.draftAssistantApproval?.source_id
    const ids = appliedGroups ?? command.draftAssistantApproval?.group_ids ?? ['']
    const assistantKeys = command.assistantConfirmationVersionChoices ? ids : source ? ids.map(id => source + ':' + id) : undefined
    const entry = { document: before, scene: command.scene, assistantKeys }
    const action = command.scene?.action
    if (action === 'undo' || action === 'redo') {
      const from = action === 'undo' ? 'past' : 'future'
      const to = action === 'undo' ? 'future' : 'past'
      history.current[from].pop()
      history.current[to].push(entry)
    } else {
      history.current = { scope: key, past: [...history.current.past.slice(-49), entry], future: [] }
    }
  }
  const recordAction = (undo: () => void, redo: () => void, documentBefore?: CanvasDocument) => {
    if (!ownership.canEdit() || state.current.scope !== key || state.current.recovery || state.current.initialBefore) return
    const past = history.current.past
    const last = past[past.length - 1]
    if (documentBefore && last && 'document' in last && same(last.document, documentBefore)) {
      last.arrangement = { undo, redo }
    } else {
      history.current = { scope: key, past: [...history.current.past.slice(-49), { apply: undo, reverse: redo }], future: [] }
    }
    refreshHistory(value => value + 1)
  }
  // 文档和布局按操作顺序撤销；场次整批切换在收到服务端回执后入栈。
  const travel = (direction: HistorySide, checked?: CanvasDocument) => {
    const s = state.current, h = history.current
    if (!ownership.canEdit() || !s.document || s.recovery || s.initialBefore || s.scope !== key || h.scope !== key || !cleaner.current) return
    const next = h[direction][h[direction].length - 1]
    if (!next) return
    if ('document' in next && next.scene) {
      const scene = next.scene
      const restoreScene = async () => {
        if (!await save() || s !== state.current || h[direction][h[direction].length - 1] !== next || !s.current || !s.document ||
            !same(s.document, s.current.document) || s.pending || !ownership.canEdit()) return
        s.initialBefore = s.document
        s.pending = { request_id: crypto.randomUUID(), expected_revision: s.current.revision, document: next.document,
          scene: { ...scene, action: direction === 'past' ? 'undo' : 'redo' } }
        setInitialApplying(true); persist()
        await save()
      }
      void restoreScene()
      return 'document' as const
    }
    // 只核对这一步重新带回的媒体。核对完成前不移动历史指针，也不写入草稿。
    if ('document' in next && !checked) {
      const before = s.document
      const mediaId = (card: NonNullable<CanvasDocument['cards']>[number]) =>
        'file_id' in card ? card.file_id : 'image_binding' in card ? card.image_binding?.file_id : null
      const active = new Set(before.cards?.map(mediaId))
      const ids = new Set<string>()
      for (const card of next.document.cards ?? []) {
        const id = mediaId(card)
        if (id && !active.has(id)) ids.add(id)
      }
      if (ids.size) {
        const unchanged = () => s === state.current && h === history.current && s.document === before &&
          h[direction][h[direction].length - 1] === next && ownership.canEdit() && !s.initialBefore && !s.recovery
        const restore = async () => {
          const missing = new Set<string>()
          try {
            await Promise.all([...ids].map(async fileId => {
              const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
              if (!data) throw new Error()
              if (data.deletion_status) missing.add(fileId)
            }))
          } catch {
            if (unchanged()) setUndoFeedback({ scope: key, message: uiText("无法核对原件，未恢复编辑，请重试") })
            return
          }
          if (!unchanged()) return
          // 参考卡固定采用具体原件，即使已解除来源连线，也不能随空卡一起恢复。
          const required = next.document.cards?.flatMap(card =>
            'image_binding' in card && card.image_binding && missing.has(card.image_binding.file_id)
              ? [card.name || card.id] : [])
          if (required?.length) {
            setUndoFeedback({ scope: key, message: uiText("参考卡「{{names}}」需要的图片原件正在删除或已删除，无法恢复整组编辑", { names: required.join('、') }) })
            return
          }
          const cards = next.document.cards?.map(card => 'file_id' in card && card.file_id && missing.has(card.file_id)
            ? { id: card.id, type: card.type, type_version: card.type_version, file_id: null, uploading: false }
            : card)
          travel(direction, { ...next.document, cards })
          if (missing.size) setUndoFeedback({ scope: key, message: uiText("原件已进入删除流程，已恢复空卡，请重新选择素材") })
        }
        void restore()
        return 'document' as const
      }
    }
    setUndoFeedback(undefined)
    h[direction].pop()
    if ('apply' in next) {
      h[direction === 'past' ? 'future' : 'past'].push({ apply: next.reverse, reverse: next.apply })
      next.apply(); refreshHistory(value => value + 1); return 'layout' as const
    }
    h[direction === 'past' ? 'future' : 'past'].push({
      document: s.document, arrangement: next.arrangement, assistantKeys: next.assistantKeys,
    })
    const assistantKeys = next.assistantKeys
    if (assistantKeys?.length) setUndoLabels(previous => {
      const ids = previous?.key === key ? previous.ids : []
      return { key, ids: direction === 'past' ? [...new Set([...ids, ...assistantKeys])] :
        ids.filter(id => !assistantKeys.includes(id)) }
    })
    next.arrangement?.[direction === 'past' ? 'undo' : 'redo']()
    s.document = cleaner.current!(checked ?? next.document); setDocument(s.document); persist(); return 'document' as const
  }
  const approvalParams = (id: string, command: PendingSave): Parameters<typeof chatClient.canvasDecide>[0] => ({
        projectId, canvasId: id, sourceId: command.assistantProposalId!,
        xConversationGeneration: command.assistantGeneration,
        requestBody: { action: command.assistantConfirmationVersionChoices ? 'approve_conflict_versions' : 'approve', decision_id: command.assistantDecisionId, expected_revision: command.expected_revision, group_ids: command.assistantGroupIds,
          approval_mode: command.assistantAutomatic ? 'automatic' : 'manual', approve_layout: command.assistantApproveLayout, review_card_id: command.assistantReviewCard,
          confirmation_text: command.assistantConfirmationText, confirmation_choices: command.assistantConfirmationChoices,
          confirmation_version_choices: command.assistantConfirmationVersionChoices },
      })
  const send = async (canvas: CanvasRead, command: PendingSave): Promise<CanvasRead & { assistantReceiptRevision?: number; assistantAppliedGroups?: string[] }> => {
    if (command.assistantProposalId) {
      const { data } = await chatClient.canvasDecide(approvalParams(canvas.id, command))
      if (data?.confirmation_in_progress) throw new Error(uiText('确认批次正在处理，请稍后重试。'))
      const manualReview = data?.automatic_review?.status === 'manual_required' ||
        data?.automatic_review?.status === 'unavailable'
      const reviewedCard = !!command.assistantReviewCard && data?.proposal.groups?.some(group =>
        group.reviewed_cards?.includes(command.assistantReviewCard!))
      if (!data?.canvas || (data.receipt ? data.receipt.canvas_id !== canvas.id
        : !data.conflicts?.length && !manualReview && !reviewedCard && !command.assistantConfirmationChoices && !command.assistantConfirmationVersionChoices)) {
        throw new Error('invalid assistant edit receipt')
      }
      return { ...data.canvas, assistantReceiptRevision: data.receipt?.revision,
        assistantAppliedGroups: data.confirmation_applied_groups ?? data.proposal.groups?.filter(group =>
          group.state === 'applied' && command.assistantGroupIds?.includes(group.id)).map(group => group.id) }
    }
    const scene = command.scene
    if (scene) {
      if (!sceneSave) throw new Error(uiText("当前画布不支持场次操作"))
      return sceneSave(projectId, canvas, command)
    }
    if (canvas.revision === -1) {
      const { data } = await Canvases.canvasDraftSave({ canvasId: canvas.id, requestBody: {
        request_id: command.request_id, expected_revision: 0, document: command.document,
        start_assistant: command.startAssistant, assistant: command.draftAssistant, assistant_approval: command.draftAssistantApproval,
      } })
      if (!data || data.request_id !== command.request_id || data.canvas_id !== canvas.id) throw new Error('invalid draft receipt')
      clearDraftAssistant(canvas.id)
      return { ...canvas, revision: data.revision, document: data.document ?? command.document as CanvasDocument }
    }
    const { data } = await Canvases.canvasSave({ projectId, canvasId: canvas.id, requestBody: command })
    if (!data || data.request_id !== command.request_id || data.canvas_id !== canvas.id) throw new Error('invalid receipt')
    return { ...canvas, revision: data.revision, document: command.document as CanvasDocument }
  }
  const save = (explicit = false, create = false): Promise<boolean> => {
    if (inFlight.current) return inFlight.current
    const s = state.current
    if (!ownership.canEdit() || !s.current || !s.document || s.recovery || s.conflict) return Promise.resolve(false)
    if (s.current.revision === -1) {
      const conversation = draftAssistantSnapshot(s.current.id)
      if (!s.pending && (create || (explicit && conversation?.turns?.length))) {
        s.pending = { request_id: crypto.randomUUID(), expected_revision: -1, document: structuredClone(s.document), startAssistant: create || undefined }
      }
      if (s.pending && !('draftAssistant' in s.pending)) s.pending.draftAssistant = conversation ?? null
    }
    const run = async () => {
      setSaving(true); setError(''); setFailedDiagnostic(undefined)
      try {
        while (s === state.current && ownership.canEdit() && (s.pending || !same(s.document, s.current!.document))) {
          const command = s.pending || { request_id: crypto.randomUUID(), expected_revision: s.current!.revision, document: structuredClone(s.document!) }
          if (s.current!.revision === -1 && !s.pending) command.draftAssistant = draftAssistantSnapshot(s.current!.id) ?? null
          s.pending = command; persist()
          const committed = await send(s.current!, command)
          if (s !== state.current || !ownership.canEdit()) return false
          if (s.initialBefore) {
            const approvedRevisions = command.assistantConfirmationText ? committed.assistantAppliedGroups?.length ?? 0 : 1
            if (!command.assistantProposalId || committed.revision === committed.assistantReceiptRevision &&
              committed.revision === command.expected_revision + approvedRevisions) {
              recordConfirmedSave(command, s.initialBefore, committed.document, committed.assistantAppliedGroups)
            } else if (committed.revision !== s.current?.revision) {
              // An approval replay can return a newer canvas after other edits.
              history.current = { scope: key, past: [], future: [] }
            }
            s.document = committed.document
            s.initialBefore = undefined
            setDocument(s.document); setInitialApplying(false)
          }
          s.current = committed; s.pending = undefined; s.blocked = undefined
          setCurrent(s.current); persist()
        }
        return true
      } catch (reason) {
        if (s !== state.current) return false
        const failedDocument = s.pending?.document
        const settings = settingsSave(s.pending?.request_id)
        // A denied manual adoption must not be retried when edit access returns.
        const deniedManual = manualPromptSave(s.pending?.request_id) && reason instanceof ApiError &&
          [401, 403, 404].includes(reason.status)
        if (rejectedSave(reason, settings) || deniedManual) {
          const staged = !!s.initialBefore
          s.pending = undefined
          if (staged) {
            s.initialBefore = undefined; setInitialApplying(false)
          }
          if (reason instanceof ApiError && reason.status === 409 && (!staged || settings)) {
            s.conflict = true
            setConflict(true)
            try {
              const latest = await readCanvas(s.current!.id, s.current!.revision === -1)
              if (s !== state.current || !ownership.canEdit()) return false
              setConflictServer(latest.data ?? undefined)
            } catch {
              if (s !== state.current || !ownership.canEdit()) return false
              setConflictServer(undefined)
            }
          }
        }
        // 暂停相同失败正文；未知结果保留原请求，手动保存可随时核实。
        s.blocked = structuredClone(s.pending ? s.document : failedDocument as CanvasDocument)
        const issue = reason instanceof ApiError && reason.status === 422 ? reason.body?.data : undefined
        if (failedDocument && issue && typeof issue.target?.card_id === 'string' && typeof issue.code === 'string' && typeof issue.message === 'string' && Array.isArray(issue.blocks)) {
          setFailedDiagnostic({ scope: key, document: failedDocument, issue })
        }
        const invalidCover = settings && issue?.code === 'INVALID_MEDIA_FILE' && issue.target?.path?.[0] === 'cover_file_id'
        setError(invalidCover ? uiText("画布封面不可用，请重新选择封面或恢复默认") : describe(reason))
        persist()
        return false
      } finally { if (s === state.current) { setSaving(false); inFlight.current = undefined } }
    }
    inFlight.current = Promise.resolve().then(run); return inFlight.current
  }
  // 对照时仅切换展示。实际选用旧稿才承接，始终保留尚未处理的另一份输入。
  const switchRecovery = () => {
    if (!alternate || !recovery || !ownership.canEdit() || saving) return
    state.current.recovery = alternate
    state.current.draftKey = state.current.draftKey === key + ':previous' ? key : key + ':previous'
    setAlternate(recovery); setRecovery(alternate); setCheckedReceipt(undefined); setUnconfirmed(false); setError('')
  }
  const restore = async (resubmit = false) => {
    const s = state.current, saved = s.recovery
    const checkingOnly = !ownership.canEdit()
    if (!saved || saving || (checkingOnly && (resubmit || !saved.pending))) return
    setCheckedReceipt(undefined)
    setError('')
    setSaving(true)
    try {
      if (!checkingOnly && alternate && s.draftKey === key + ':previous') {
        const oldKey = canvasRecoveryKey(projectId, canvasId)
        const raw = readLegacyCanvasItem(oldKey)
        if (raw && same(JSON.parse(raw), saved)) adoptCanvasItem(s.draftKey, oldKey, raw, saved)
      }
      // 先查本人原回执。查无记录可能仍在途，只有用户明确选择才能用原请求再次提交。
      let baseline = saved.baseline
      let assistantReceiptRevision: number | undefined
      let assistantAppliedGroups: string[] | undefined
      let recovered = saved.document
      const command = saved.pending
      let staged = !!command && (!!command.draftAssistantApproval || renameSave(command.request_id) || settingsSave(command.request_id) || initialStoryboardSave(command.request_id) || visualContinuitySave(command.request_id) || manualPromptSave(command.request_id) || !!command.scene || !!command.assistantProposalId)
      let recoveredSettings: CanvasSettingsChanges | undefined
      if (command) {
        try {
          let committed: CanvasRead & { assistantReceiptRevision?: number; assistantAppliedGroups?: string[] }
          if (ownership.canEdit() && resubmit && unconfirmed && !command.assistantAutomatic) {
            committed = await send(baseline, command)
          } else if (command.scene) {
            const scene = command.scene
            const { data } = await Directing.directingStoryboardReceipt({
              projectId, chapterId: scene.chapterId, sequenceId: scene.sequenceId, taskId: scene.taskId,
              requestBody: scene.action === 'apply' ? scene.choices : { request_id: command.request_id,
                expected_revision: command.expected_revision, direction: scene.action, document: command.document },
            })
            if (s !== state.current || s.recovery !== saved) return
            if (checkingOnly || !ownership.canEdit()) { setCheckedReceipt(!!data); return }
            if (!data) { setUnconfirmed(true); return false }
            if (data.id !== baseline.id || data.revision !== command.expected_revision + 1) throw new Error('invalid scene receipt')
            committed = data
          } else if (command.assistantProposalId) {
            const { data } = await chatClient.canvasConfirmationReceipt(approvalParams(baseline.id, command))
            if (s !== state.current || s.recovery !== saved) return
            if (checkingOnly || !ownership.canEdit()) { setCheckedReceipt(!!data); return }
            if (!data) {
              setUnconfirmed(true)
              return false
            } else {
              const latest = await readCanvas(baseline.id, false)
              if (!latest.data) return false
              committed = { ...latest.data, assistantReceiptRevision: latest.data.revision, assistantAppliedGroups: data }
            }
          } else {
            const { data } = await Canvases.canvasSaveReceipt({ projectId, canvasId: baseline.id, requestBody: {
              request_id: command.request_id, expected_revision: Math.max(0, command.expected_revision), document: command.document,
              start_assistant: command.startAssistant, assistant: command.draftAssistant, assistant_approval: command.draftAssistantApproval,
            } })
            if (s !== state.current || s.recovery !== saved) return
            if (checkingOnly || !ownership.canEdit()) { setCheckedReceipt(!!data); return }
            if (!data) {
              setUnconfirmed(true)
              return false
            }
            if (data.request_id !== command.request_id || data.canvas_id !== baseline.id) throw new Error('invalid receipt')
            committed = { ...baseline, revision: data.revision, document: data.document ?? command.document }
          }
          assistantReceiptRevision = committed.assistantReceiptRevision
          assistantAppliedGroups = committed.assistantAppliedGroups
          baseline = committed
          if (staged) recovered = baseline.document
        } catch (reason) {
          if (!resubmit && baseline.revision === -1 && reason instanceof ApiError && reason.status === 404) {
            const result = await readCanvas(baseline.id, true)
            if (s === state.current && result.data?.revision === -1) setUnconfirmed(true)
            return false
          }
          if (!resubmit || !settingsSave(command.request_id) || !rejectedSave(reason, true)) throw reason
          const draft = command.document as CanvasDocument
          recoveredSettings = {}
          if (draft.name !== saved.document.name) recoveredSettings.name = draft.name
          if ((draft.cover_file_id ?? null) !== (saved.document.cover_file_id ?? null)) {
            recoveredSettings.cover_file_id = draft.cover_file_id ?? null
          }
          staged = false
        }
      }
      const response = await readCanvas(baseline.id, baseline.revision === -1)
      if (checkingOnly || !response.data || s !== state.current || s.recovery !== saved || !ownership.canEdit()) return
      if (!staged && !preservesFixedSource(response.data.document, recovered)) {
        setError(uiText("本地内容的固定原文与服务器不同，请先核对后使用服务器内容"))
        return
      }
      if (!cleaner.current) {
        const catalog = await (baseline.revision === -1 ? Canvases.freeCanvasCatalog() : Canvases.canvasCatalog({ projectId, canvasId: baseline.id }))
        if (s !== state.current || !ownership.canEdit()) return
        if (!catalog.data) throw new Error('empty catalog')
        configureCatalog(catalog.data)
      }
      // 首次写入回执确认该修订属于原请求，以服务端补全默认字段后的文档为基线。
      if (command && baseline.revision === response.data.revision && baseline.revision >= 0) {
        if (staged || same(recovered, command.document)) recovered = response.data.document
        baseline = response.data
      }
      const changed = response.data.revision !== baseline.revision || !same(cleaner.current!(response.data.document), cleaner.current!(baseline.document))
      const settingsOnly = recoveredSettings && same(cleaner.current!(saved.document), cleaner.current!(saved.baseline.document))
      if (changed && (staged || settingsOnly)) recovered = response.data.document
      if (changed && !staged && !settingsOnly) {
        s.conflict = true; setConflict(true); setError(uiText("REVISION_CONFLICT: 服务器已有更新，本地恢复内容保留，请核对后选择"))
      }
      // 对照快照不推进保存依据，否则再次重开会跳过尚未解决的冲突。
      if (s.conflict) setConflictServer(response.data)
      s.current = s.conflict ? baseline : response.data
      s.document = cleaner.current!(recovered); s.pending = undefined; s.recovery = undefined
      history.current = { scope: key, past: [], future: [] }
      const approvedRevisions = command?.assistantConfirmationText ? assistantAppliedGroups?.length ?? 0 : 1
      if (!changed && staged && command && approvedRevisions > 0 && (!command.assistantProposalId ||
        assistantReceiptRevision === saved.baseline.revision + approvedRevisions &&
        response.data.revision === assistantReceiptRevision)) {
        recordConfirmedSave(command, saved.baseline.document, s.document, assistantAppliedGroups)
      }
      s.blocked = structuredClone(s.document)
      setUnconfirmed(false)
      if (!s.conflict) setError('')
      setSettingsDraft(recoveredSettings)
      setCurrent(s.current); setDocument(s.document); setRecovery(undefined); persist()
      return true
    } catch (reason) {
      if (s === state.current && s.recovery === saved) {
        if (ownership.canEdit() && resubmit && settingsSave(saved.pending?.request_id) && reason instanceof ApiError && reason.status === 404) {
          s.recovery = undefined; setRecovery(undefined); persist()
          s.current = undefined; s.document = undefined
          setCurrent(undefined); setDocument(undefined); setError(uiText("此画布已不可用"))
          return false
        }
        if (ownership.canEdit() && resubmit && reason instanceof ApiError && [400, 409, 422].includes(reason.status)) {
          if (renameSave(saved.pending?.request_id)) {
            s.recovery = undefined; setRecovery(undefined); persist()
          } else {
            saved.pending = undefined
            try { writeWorkDraft(s.draftKey ?? key, saved) } catch { setStorageError(uiText("本地恢复保护失败")) }
          }
        }
        setError(uiText("恢复失败：{{value1}}", { value1: describe(reason) }))
      }
    }
    finally { if (s === state.current) setSaving(false) }
  }
  const retireAssistantRecovery = (generation: number) => {
    const s = state.current
    const saved = s.recovery
    const command = saved?.pending
    if (!saved || !command?.assistantProposalId || (command.assistantGeneration ?? 0) >= generation) return
    const draft = same(saved.document, saved.baseline.document) ? undefined : { ...saved, pending: undefined }
    s.recovery = draft
    setRecovery(draft)
    setError('')
    if (ownership.canEdit()) {
      try {
        if (draft) writeWorkDraft(s.draftKey ?? key, draft)
        else removeWorkDraft(s.draftKey ?? key)
      } catch { setStorageError(uiText('本地恢复保护失败')) }
    }
  }
  const reload = async (keepLocal = false, preserveHandoff = false) => {
    const s = state.current
    if (s.pending || s.recovery?.pending) { setError(uiText("请先核实未明保存请求，再处理冲突或放弃内容")); return false }
    try {
      const snapshot = s.document
      const previous = s.current
      const recoveryAtStart = s.recovery
      const response = await readCanvas(canvasId!, s.current?.revision === -1)
      if (!response.data || s !== state.current) return false
      // 取得编辑权后的读取可能晚于首次输入或保存回执。
      if (s.document !== snapshot || s.current !== previous || s.recovery !== recoveryAtStart || s.pending || !ownership.canEdit()) return false
      if (keepLocal && s.conflict && conflictServer?.revision !== response.data.revision) {
        setConflictServer(response.data)
        setError(uiText("服务器内容已更新，请重新核对后再保存"))
        return false
      }
      keepLocal = keepLocal && !same(s.document, s.current?.document)
      if (keepLocal && s.document && !preservesFixedSource(response.data.document, s.document)) {
        setError(uiText("本地内容的固定原文与服务器不同，请先核对后使用服务器内容"))
        return false
      }
      const unchanged = s.current?.revision === response.data.revision
      s.current = response.data; if (!keepLocal) { s.document = response.data.document; if (!preserveHandoff || !unchanged) history.current = { scope: key, past: [], future: [] } }
      s.conflict = false; s.recovery = undefined
      setConflictServer(undefined)
      setCurrent(s.current); setDocument(s.document); setRecovery(undefined); setConflict(false); setError(''); persist()
      return keepLocal ? save() : true
    } catch (reason) { setError(describe(reason)); return false }
  }
  const [undoFeedback, setUndoFeedback] = useState<{ scope: string; message: string }>()
  const undoDelivery = async () => {
    const s = state.current
    const source = s.current?.document.fixed_source
    const revision = s.current?.delivery_undo_revision
    if (!source?.shooting_plan_id || !revision || !ownership.canEdit() || !s.current || s.scope !== key ||
      s.initialBefore || inFlight.current || s.pending || s.recovery || s.conflict || !same(s.document, s.current.document)) return false
    s.initialBefore = s.document
    setInitialApplying(true)
    setUndoFeedback(undefined)
    try {
      const { data } = await StudioChaptersService.undoDelivery({
        projectId, chapterId: source.chapter_id, planId: source.shooting_plan_id, canvasId: s.current.id,
        canvasRevision: s.current.revision, deliveryRevision: revision,
      })
      if (s !== state.current || !data || data.canvas_id !== s.current.id) return false
      if (!await reload()) return false
      setUndoFeedback({ scope: key, message: uiText('已撤销交付') + ' · ' + data.restored.length +
        (data.skipped.length ? ' · ' + uiText('未恢复') + ' · ' + data.skipped.join('；') : '') })
      return true
    } catch (reason) {
      if (s === state.current) setUndoFeedback({ scope: key, message: describe(reason) })
      return false
    } finally {
      if (s === state.current) {
        s.initialBefore = undefined
        setInitialApplying(false)
      }
    }
  }
  const refreshForLink = async () => {
    const s = state.current
    if (!ownership.canEdit() || !s.current || s.pending || s.recovery || s.conflict || !same(s.document, s.current.document)) return false
    const revision = s.current.revision
    return await reload(false, true) && s.current.revision === revision && ownership.canEdit()
  }
  const latestActions = useRef({ reload, persist }); latestActions.current = { reload, persist }
  useEffect(() => {
    if (!ownership.editable || !refreshOnOwnership) return
    const s = state.current
    if (s.current && !s.recovery && !s.pending && same(s.document, s.current.document)) void latestActions.current.reload(false, handoffHistory.current).finally(() => { handoffHistory.current = false })
  }, [ownership.editable, refreshOnOwnership])
  const applyInitialCandidate = async (candidate: StoryboardCandidate): Promise<'applied' | 'pending'> => {
    const s = state.current
    const next = candidate.document, taskId = next.storyboard?.task_id
    if (!taskId || !ownership.canEdit() || !s.current || !s.document || s.scope !== key || s.pending || s.recovery ||
      s.conflict || inFlight.current || s.current.id !== next.id || s.current.revision !== candidate.base_revision ||
      !same(s.document, s.current.document) || !preservesFixedSource(s.current.document, next)) return 'pending'
    // Stage only the command: the previous document remains visible until CAS is confirmed.
    s.initialBefore = s.document
    s.pending = { request_id: `storyboard:${taskId}`, expected_revision: candidate.base_revision, document: next }
    setInitialApplying(true); persist()
    const applied = await save()
    if (!applied && s === state.current && !s.pending) await reload()
    return applied ? 'applied' : 'pending'
  }
  // 名称只作为同一保存链上的已确认命令暂存，失败时不把旧文档当作新草稿。
  const renameSceneCanvas = async (name: string, scene: { chapterId: string; sequenceId: string }) => {
    const s = state.current
    const belongsToScene = () => s.current?.scene?.chapter_id === scene.chapterId && s.current.scene.sequence_id === scene.sequenceId
    if (!ownership.canEdit() || !belongsToScene() || s.scope !== key || inFlight.current) return undefined
    if (s.recovery || s.pending) {
      const original = s.pending ?? s.recovery?.pending
      if (!renameSave(original?.request_id)) return undefined
      const saved = s.recovery ? await restore() : await save()
      return saved ? s.current?.document.name : undefined
    }
    try {
      // 另一页可能在本弹窗打开后才留下恢复内容，取得锁后再核对一次。
      if (readWorkDraft(key)) { setError(uiText("请在画布中处理未保存的内容，再更名。")); return undefined }
    } catch { setError(uiText("无法核对本地恢复内容，请检查浏览器存储后重试。")); return undefined }
    if (!await reload() || s !== state.current || !s.current || !s.document || !belongsToScene() || !ownership.canEdit()) return undefined
    if (s.current.document.name === name) return name
    s.initialBefore = s.document
    s.pending = { request_id: `rename:${crypto.randomUUID()}`, expected_revision: s.current.revision,
      document: { ...s.current.document, name } }
    setInitialApplying(true); persist()
    return await save() ? s.current.document.name : undefined
  }
  const pendingCommand = state.current.pending ?? recovery?.pending
  const pendingRename = renameSave(pendingCommand?.request_id) ? (pendingCommand?.document as CanvasDocument).name : undefined
  // 设置随最新本地文档保存，只有收到回执才更新可见名称和封面。
  const commitSettings = async (changes: CanvasSettingsChanges) => {
    const s = state.current
    if (!ownership.canEdit() || !s.current || !s.document || s.current.scene || s.scope !== key || s.recovery || s.conflict) return false
    if (settingsSave(s.pending?.request_id)) return save()
    if ((inFlight.current || s.pending) && !await save()) return false
    if (s !== state.current || !s.current || !s.document || !ownership.canEdit() || s.initialBefore || s.recovery || s.conflict) return false
    const next = { ...s.document, ...changes }
    if (same(next, s.document)) return true
    s.initialBefore = s.document
    s.pending = { request_id: `settings:${crypto.randomUUID()}`, expected_revision: s.current.revision, document: next }
    setInitialApplying(true); persist()
    return save()
  }
  const pendingSettings = settingsSave(pendingCommand?.request_id)
  const prepareReview = async (): Promise<StoryboardReviewPreparation | undefined> => {
    const s = state.current
    if (!await save() || s !== state.current || !s.current || s.initialBefore) return undefined
    return { revision: s.current.revision, appliedTaskId: s.current.document.storyboard?.continuity_check_task_id
      ?? s.current.document.storyboard?.task_id ?? undefined }
  }
  const applyReviewedCandidate = (scene: StoryboardScope, choices: StoryboardApplication) => {
    const s = state.current
    if (!ownership.canEdit() || !s.current || !s.document || s.scope !== key || s.recovery ||
        s.conflict || s.current.revision !== choices.expected_revision) return Promise.resolve(false)
    if (s.pending?.scene?.action === 'apply' && s.pending.scene.taskId === scene.taskId) return save()
    if (inFlight.current || s.pending || !same(s.document, s.current.document)) return Promise.resolve(false)
    s.initialBefore = s.document
    s.pending = { request_id: `storyboard:${scene.taskId}`, expected_revision: choices.expected_revision, document: s.document,
      scene: { ...scene, action: 'apply', choices } }
    setInitialApplying(true); persist()
    return save()
  }
  const prepareCommittedEdit = async () => {
    const s = state.current
    if (!await save() || s !== state.current || !s.current || s.initialBefore) return undefined
    return s.current
  }
  // 和场次应用使用同一回执及撤销链，已确认前保持原文档可见。
  const commitTransformedDocument = (expectedRevision: number, id: string, transform: (before: CanvasDocument) => CanvasDocument) => {
    const s = state.current
    if (!ownership.canEdit() || !s.current || !s.document || s.scope !== key || s.recovery || s.conflict) return Promise.resolve(false)
    if (s.pending?.request_id === id) return save()
    if (inFlight.current || s.pending || !same(s.document, s.current.document) || s.current.revision !== expectedRevision) return Promise.resolve(false)
    const next = markStoryboardEdits(s.document, transform(s.document))
    if (same(next, s.document)) return Promise.resolve(true)
    s.initialBefore = s.document
    s.pending = { request_id: id, expected_revision: expectedRevision, document: next }
    setInitialApplying(true); persist()
    return save()
  }
  const commitManualPrompt = (revision: number, transform: (before: CanvasDocument) => CanvasDocument) =>
    commitTransformedDocument(revision, `manual-prompt:${crypto.randomUUID()}`, transform)
  const commitVisualContinuity = (revision: number, requestId: string, transform: (before: CanvasDocument) => CanvasDocument) =>
    commitTransformedDocument(revision, `visual-continuity:${requestId}`, transform)
  const commitAssistantLayoutGroup = (revision: number, group: NonNullable<CanvasDocument['groups']>[number]) =>
    commitTransformedDocument(revision, `assistant-layout:${group.id}`, before => ({ ...before, groups: [...(before.groups || []), group] }))
  const commitAssistantProposal = async (sourceId: string, conversationGeneration: number, groupIds?: string[], automatic?: boolean,
    approveLayout?: boolean, reviewCard?: string, confirmationText?: string, confirmationChoices?: CanvasAssistantConfirmationChoice[],
    versionChoices?: CanvasAssistantVersionConfirmationChoice[], confirmationId?: string) => {
    const s = state.current
    if (s.pending?.assistantProposalId === sourceId) {
      return (s.pending.assistantGeneration ?? 0) === conversationGeneration && same(s.pending.assistantGroupIds, groupIds) && !!s.pending.assistantApproveLayout === !!approveLayout
        && (!confirmationId || s.pending.assistantDecisionId === confirmationId)
        && s.pending.assistantReviewCard === reviewCard && s.pending.assistantConfirmationText === confirmationText
        && same(s.pending.assistantConfirmationChoices, confirmationChoices)
        && same(s.pending.assistantConfirmationVersionChoices, versionChoices) ? save() : false
    }
    if (s.pending?.draftAssistantApproval?.source_id === sourceId) {
      return same(s.pending.draftAssistantApproval?.group_ids, groupIds) ? save() : false
    }
    if (reviewCard && s.current?.revision === -1 && !await save(true, true)) return false
    const before = await prepareCommittedEdit()
    if (!before || s !== state.current || !s.document || !ownership.canEdit() || s.pending || s.recovery ||
      s.conflict || s.scope !== key || inFlight.current || !same(s.document, before.document)) return false
    s.initialBefore = s.document
    if (before.revision === -1) {
      if (!groupIds?.length || automatic || approveLayout) { s.initialBefore = undefined; return false }
      s.pending = { request_id: crypto.randomUUID(), expected_revision: -1, document: s.document,
        draftAssistant: draftAssistantSnapshot(before.id), draftAssistantApproval: { source_id: sourceId, group_ids: groupIds } }
    } else s.pending = { request_id: crypto.randomUUID(), expected_revision: before.revision, document: s.document,
      assistantProposalId: sourceId, assistantGeneration: conversationGeneration, assistantDecisionId: confirmationId ?? crypto.randomUUID(), assistantGroupIds: groupIds, assistantAutomatic: automatic,
      assistantApproveLayout: approveLayout, assistantReviewCard: reviewCard, assistantConfirmationText: confirmationText,
      assistantConfirmationChoices: confirmationChoices, assistantConfirmationVersionChoices: versionChoices }
    setInitialApplying(true); persist()
    return save()
  }
  const saveForAssistant = async () => {
    const s = state.current
    if (s.current?.revision === -1 && !await save(true, true)) return undefined
    if (s === state.current && s.current && s.current.revision >= 0) return s.current.revision
  }
  const requestLeave = async () => {
    const s = state.current
    if (s.recovery) return false
    if (s.pending || (s.document && s.current && !same(s.document, s.current.document))) return save()
    return !s.recovery
  }
  ownership.handoff.current = async action => {
    if (action === 'cancel' || !await verifyOwner() || !ownership.canEdit()) return 'failed'
    // 未决命令由接收页只读查回执，交接本身不能再次触发提交。
    if (state.current.pending || state.current.recovery?.pending) {
      const saved = readWorkDraft(state.current.draftKey ?? key)
      const pending = state.current.pending ?? state.current.recovery?.pending
      return saved?.pending?.request_id === pending?.request_id && same(saved.document, state.current.recovery?.document ?? state.current.document) ? 'ready' : 'failed'
    }
    if (action === 'save') return await save() ? 'ready' : 'failed'
    if (action === 'discard') return await reload() ? 'ready' : 'failed'
    const s = state.current
    return s.pending || s.recovery || (s.current && !same(s.document, s.current.document)) ? 'choice' : 'ready'
  }
  const latest = useRef({ save, dirty }); latest.current = { save, dirty }
  useEffect(() => { const timer = window.setInterval(() => { if (latest.current.dirty && !state.current.recovery && !same(state.current.blocked, state.current.document)) void latest.current.save() }, 1000); return () => clearInterval(timer) }, [key])
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (latest.current.dirty || state.current.pending || state.current.recovery) { latestActions.current.persist(); event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', leave); return () => window.removeEventListener('beforeunload', leave)
  }, [key])
  const needsLeaveProtection = () => {
    const s = state.current
    return !!(s.pending || s.recovery || s.current && !same(s.document, s.current.document))
  }
  const saveDiagnostic = failedDiagnostic?.scope === key && same(document, failedDiagnostic.document) ? failedDiagnostic.issue : undefined
  const handoffStoryboardApplication = () => {
    const s = state.current
    const entry = history.current.past[history.current.past.length - 1]
    if (s.current && entry && 'document' in entry && entry.scene && !s.pending && !s.recovery) {
      storyboardHandoffs.set(key, { revision: s.current.revision, entry,
        receipt: { taskId: entry.scene.taskId, before: entry.document } })
    }
  }
  const past = history.current.past
  const lastChange = history.current.scope === key ? past[past.length - 1] : undefined
  return { undoDelivery, undoFeedback: undoFeedback?.scope === key ? undoFeedback.message : undefined, refreshForLink, assistantUndone: undoLabels?.key === key ? undoLabels.ids : [], handoffStoryboardApplication, canUndoArrangement: !!lastChange && 'document' in lastChange && !!lastChange.arrangement, saveDiagnostic, configureCatalog, takeover, current, document, edit, recordAction, save, saveForAssistant, saving, initialApplying, storyboardApplication, applyInitialCandidate, applyReviewedCandidate, prepareReview, prepareCommittedEdit, commitManualPrompt, commitVisualContinuity, commitAssistantLayoutGroup, commitAssistantProposal, retireAssistantRecovery, dirty, error: error === '此画布已不可用' ? uiText(error) : error, storageError: storageError === '本地恢复记录无法读取；未覆盖服务器内容' ? uiText(storageError) : storageError, recovery, alternate, switchRecovery, viewingOld: state.current.draftKey === key + ':previous',
    checkedReceipt, unconfirmed, conflict, conflictServer, restore, reload, ownership, requestLeave, needsLeaveProtection, renameSceneCanvas, pendingRename, commitSettings, pendingSettings, settingsDraft, clearSettingsDraft: () => setSettingsDraft(undefined),
    undo: () => travel('past'), redo: () => travel('future'), canUndo: history.current.scope === key && !!history.current.past.length, canRedo: history.current.scope === key && !!history.current.future.length }
}
