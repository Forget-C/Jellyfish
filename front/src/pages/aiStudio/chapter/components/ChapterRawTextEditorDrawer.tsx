import { currentLanguage } from '../../../../i18n'
import { useUiText } from '../../../../uiText'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Alert, Button, Card, Collapse, Empty, Input, List, Modal, Popconfirm, Space, Spin, Tag, Select, Tooltip, message } from 'antd'
import { flushSync } from 'react-dom'
import {
  CloseCircleOutlined,
  CommentOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { FilmService, StudioChaptersService } from '../../../../services/generated'
import type { ChapterCreate, SourceExplanation, SourceSpan } from '../../../../services/generated'
import { SourceExplanationsEditor, sourceVersion, SOURCE_POLICY_VERSION } from './SourceExplanationsEditor'
import type { ScriptConsistencyCheckResult } from './scriptConsistencyResult'
import {
  CONSISTENCY_CHECK_RELATION_TYPE,
  SCRIPT_OPTIMIZATION_RELATION_TYPE,
  SCRIPT_SIMPLIFICATION_RELATION_TYPE,
  isActiveTaskStatus,
  useCancelableRelationTask,
} from '../../project/ProjectWorkbench/relationTasks'
import { executeAsyncTaskCreate, executeTaskCancel, notifyExistingTask } from '../../components/taskActionHelpers'
import { handleTaskResultSafely } from '../../components/taskResultHelpers'
import { useRelationTaskNotification } from '../../components/taskNotificationHelpers'
import { useTaskUiStore } from '../../components/taskUiStore'
import { useTaskPageContext } from '../../components/taskPageContext'
import { TASK_COPY } from '../../components/taskCopy'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { sourceSlice, textareaSpan } from '../../directing/sourceSelection'
import { useWorkspaceDraft } from '../../directing/WorkspaceDrafts'

import { ResourceEditorFrame } from '../../assets/components/ResourceEditorFrame'
import '../../assets/components/resourceEditor.css'
import './chapter-editor.css'

export type ChapterDraft = Pick<ChapterCreate, 'title' | 'raw_text' | 'condensed_text' | 'source_explanations'>

type EditorMode = 'raw' | 'condensed' | 'compare'

const checkTime = () => new Intl.DateTimeFormat(currentLanguage(), {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})

type HistoryItem = {
  id: string
  at: number
  rawText: string
  condensedText: string
}

export function ChapterRawTextEditorDrawer({
  open,
  onClose,
  chapterId,
  projectId,
  onSaved,
  onCreate,
  onReviewSequences,
}: {
  open: boolean
  onClose: () => void
  chapterId?: string
  projectId: string
  onSaved?: (next: { title?: string; rawText?: string; condensedText?: string }) => void
  onReviewSequences?: () => void
  onCreate?: (draft: ChapterDraft, enter: boolean) => Promise<void>
}) {
  const uiText = useUiText()
  const creating = !!onCreate
  const consistencyTaskCopy = TASK_COPY.consistencyCheck
  const simplifyTaskCopy = TASK_COPY.scriptSimplify
  const optimizeTaskCopy = TASK_COPY.scriptOptimize
  const drawerId = useId()
  const saveFeedback = useRef<HTMLDivElement>(null)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const [loading, setLoading] = useState(!!chapterId)
  const [saving, setSaving] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [checkingConsistency, setCheckingConsistency] = useState(false)
  const [optimizingScript, setOptimizingScript] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [simplifyOpen, setSimplifyOpen] = useState(false)
  const [readingSimplify, setReadingSimplify] = useState(false)
  const [simplifyResult, setSimplifyResult] = useState<{ source?: string; resumed?: boolean }>()
  const simplifyTrigger = useRef<HTMLButtonElement>(null)
  const simplifyInput = useRef<{ taskId: string; source: string }>()
  const simplifyRequest = useRef<{ chapterId: string; source: string; requestId: string }>()
  const simplifyRetryRequest = useRef<{ sourceTaskId: string; requestId: string }>()
  const pendingSourceRequests = useRef<Partial<Record<'check' | 'repair', { input: string; id: string }>>>({})
  const checkResults = useRef<HTMLDivElement>(null)
  const [chapterTitle, setChapterTitle] = useState('')
  const [savedTitle, setSavedTitle] = useState('')
  const [sequenceCount, setSequenceCount] = useState<number>()
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [retry, setRetry] = useState(0)
  const [confirmRaw, setConfirmRaw] = useState<string>()
  const [needsReview, setNeedsReview] = useState(false)

  const [mode, setMode] = useState<EditorMode>('raw')
  const compareReturn = useRef<'raw' | 'condensed'>('raw')
  const [pane, setPane] = useState<'body' | 'explanations'>('body')
  const layout = useRef<HTMLDivElement>(null)
  const [drawerBody, setDrawerBody] = useState<HTMLElement | null>(null)
  const [textFields, setTextFields] = useState<HTMLDivElement | null>(null)
  const tools = useRef<HTMLDivElement>(null)
  const textStats = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!drawerBody || !textFields) return
    const frame = drawerBody.parentElement
    const fitTextToDrawer = () => {
      const gutter = `${drawerBody.offsetWidth - drawerBody.clientWidth}px`
      if (frame && frame.style.getPropertyValue('--chapter-scrollbar-width') !== gutter) {
        frame.style.setProperty('--chapter-scrollbar-width', gutter)
      }
      const field = textFields.querySelector<HTMLElement>('label:not([hidden]) .chapter-editor-input')
      if (!field?.getClientRects().length) return
      const bottomPadding = parseFloat(getComputedStyle(drawerBody).paddingBottom)
      const statsSpace = textStats.current
        ? textStats.current.offsetHeight + parseFloat(getComputedStyle(textStats.current).marginTop)
        : 0
      const bottomGap = layout.current ? parseFloat(getComputedStyle(layout.current).marginBottom) : 0
      const card = field.closest('.chapter-source-card')
      const cardPadding = card ? parseFloat(getComputedStyle(card).paddingBottom) : 0
      // Measure in the drawer's content coordinates so scrolling does not resize the editor.
      const fieldTop = field.getBoundingClientRect().top - drawerBody.getBoundingClientRect().top + drawerBody.scrollTop
      const budget = drawerBody.clientHeight - bottomPadding - fieldTop - statsSpace - bottomGap - cardPadding
      const cap = `${Math.max(0, Math.floor(budget))}px`
      if (textFields.style.getPropertyValue('--chapter-text-budget') !== cap) {
        textFields.style.setProperty('--chapter-text-budget', cap)
      }
    }
    let nextFrame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(nextFrame)
      nextFrame = requestAnimationFrame(fitTextToDrawer)
    })
    observer.observe(drawerBody)
    observer.observe(textFields)
    if (drawerBody.firstElementChild) observer.observe(drawerBody.firstElementChild)
    if (tools.current) observer.observe(tools.current.parentElement ?? tools.current)
    drawerBody.querySelectorAll('.chapter-editor-name-row, .chapter-editor-pane-switch, .chapter-editor-feedback').forEach(element => observer.observe(element))
    fitTextToDrawer()
    return () => {
      cancelAnimationFrame(nextFrame)
      observer.disconnect()
    }
  }, [drawerBody, textFields, mode, pane])
  const readingPositions = useRef<Partial<Record<EditorMode | 'explanations', number>>>({})
  const pendingScroll = useRef<number>()
  const switchView = (nextMode: EditorMode, nextPane = pane) => {
    const compact = layout.current && getComputedStyle(layout.current).getPropertyValue('--chapter-editor-compact').trim() === '1'
    const readingView = (view: EditorMode, panel: typeof pane) =>
      compact && view !== 'compare' && panel === 'explanations' ? 'explanations' : view
    const previous = readingView(mode, pane)
    const next = readingView(nextMode, nextPane)
    if (drawerBody && previous !== next) {
      readingPositions.current[previous] = drawerBody.scrollTop
      pendingScroll.current = readingPositions.current[next] ?? 0
    }
    setMode(nextMode)
    setPane(nextPane)
  }
  useLayoutEffect(() => {
    if (drawerBody && pendingScroll.current !== undefined) {
      drawerBody.scrollTop = pendingScroll.current
      pendingScroll.current = undefined
    }
  }, [drawerBody, mode, pane])
  const [expandedExplanation, setExpandedExplanation] = useState<string>()
  const [editingExplanation, setEditingExplanation] = useState<string>()
  const focusExplanation = useRef(false)
  useLayoutEffect(() => {
    if (!focusExplanation.current) return
    layout.current?.querySelector<HTMLTextAreaElement>('textarea[data-explanation-editor]')?.focus()
    focusExplanation.current = false
  }, [editingExplanation, expandedExplanation, pane])
  const [selectingFor, setSelectingFor] = useState<string>()
  const [selectionTarget, setSelectionTarget] = useState<{ span?: SourceSpan; fromStart: boolean }>()
  const [rawSelection, setRawSelection] = useState<{ span: SourceSpan; whole: boolean; source: string }>()
  const reselectReturn = useRef<string>()
  useLayoutEffect(() => {
    const id = reselectReturn.current
    if (!id) return
    const trigger = layout.current?.querySelector<HTMLButtonElement>(`[data-reselect-id="${CSS.escape(id)}"]`)
    const target = trigger?.disabled ? layout.current?.querySelector<HTMLElement>('.chapter-explanation-heading h2') : trigger
    target?.focus()
    reselectReturn.current = undefined
  }, [selectingFor, pane])
  const rawInput = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const [rawText, setRawText] = useState('')
  const [condensedText, setCondensedText] = useState('')
  const selectedRaw = rawSelection?.source === rawText ? rawSelection : undefined
  const captureRawSelection = useCallback((input: HTMLTextAreaElement) => {
    if (document.activeElement !== input) return
    const { selectionStart, selectionEnd } = input
    const span = textareaSpan(rawText, selectionStart, selectionEnd)
    setRawSelection(span ? {
      span, whole: selectionStart === 0 && selectionEnd === input.value.length, source: rawText,
    } : undefined)
  }, [rawText])
  useEffect(() => {
    const input = rawInput.current?.resizableTextArea?.textArea
    if (creating || !textFields || !input) return
    const capture = () => captureRawSelection(input)
    // Textarea selectionchange also catches adjustments from touch selection handles.
    input.addEventListener('selectionchange', capture)
    return () => input.removeEventListener('selectionchange', capture)
  }, [captureRawSelection, creating, textFields])
  const selectInRaw = (span?: SourceSpan, fromStart = false) => {
    setRawSelection(undefined)
    switchView('raw', 'body')
    setSelectionTarget({ span, fromStart })
  }
  useLayoutEffect(() => {
    if (!selectionTarget) return
    const input = rawInput.current?.resizableTextArea?.textArea
    if (!input) return
    input.scrollIntoView({ block: 'nearest' })
    input.focus({ preventScroll: true })
    const span = selectionTarget.span
    if (span) {
      const prefix = sourceSlice(rawText, { start: 0, end: span.start }).replace(/\r\n?/g, '\n')
      const selected = sourceSlice(rawText, span).replace(/\r\n?/g, '\n')
      input.setSelectionRange(prefix.length, prefix.length + selected.length)
      // Measure the selected line with the same wrap and font as the editable text.
      const mirror = document.createElement('div')
      const style = getComputedStyle(input)
      Object.assign(mirror.style, {
        position: 'fixed', visibility: 'hidden', width: `${input.clientWidth}px`,
        boxSizing: 'border-box', padding: style.padding, font: style.font,
        letterSpacing: style.letterSpacing, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      })
      const marker = document.createElement('span')
      marker.textContent = selected || '\u200b'
      mirror.append(prefix, marker, input.value.slice(prefix.length + selected.length))
      input.parentElement?.appendChild(mirror)
      input.scrollTop = marker.offsetTop - input.clientHeight / 2
      mirror.remove()
      if (!creating) captureRawSelection(input)
    } else if (selectionTarget.fromStart) {
      input.setSelectionRange(0, 0)
      input.scrollTop = 0
    }
    setSelectionTarget(undefined)
  }, [captureRawSelection, creating, rawText, selectionTarget])

  const readRawSelection = () => {
    const input = rawInput.current?.resizableTextArea?.textArea
    return mode === 'raw' && input ? textareaSpan(rawText, input.selectionStart, input.selectionEnd) : undefined
  }
  const explanationBinding = (span?: SourceSpan) => ({
    start: span?.start, end: span?.end, excerpt: span ? sourceSlice(rawText, span) : '',
    source_version: span ? rawVersion : '',
  })
  const addExplanation = (span?: SourceSpan) => {
    const id = crypto.randomUUID()
    setRawSelection(undefined)
    setExplanations(items => [...items, { id, ...explanationBinding(span), text: '' }])
    focusExplanation.current = true
    setExpandedExplanation(id)
    setEditingExplanation(id)
    switchView(mode, 'explanations')
  }

  const finishReselect = (apply: boolean) => {
    if (!selectingFor) return
    const span = creating ? readRawSelection() : selectedRaw?.span
    if (apply && !span) { message.warning(uiText("请先选中一段原文")); return }
    if (apply) {
      const binding = explanationBinding(!creating && selectedRaw?.whole ? undefined : span)
      setExplanations(items => items.map(item => item.id === selectingFor
        ? { ...item, ...binding, policy_version: undefined } : item))
    }
    setSelectingFor(undefined)
    if (creating && !apply) return
    if (creating) focusExplanation.current = true
    else {
      setExpandedExplanation(selectingFor)
      reselectReturn.current = selectingFor
      setRawSelection(undefined)
    }
    switchView(mode, 'explanations')
  }

  const [savedRawText, setSavedRawText] = useState('')
  const [savedCondensedText, setSavedCondensedText] = useState('')
  const [explanations, setExplanations] = useState<SourceExplanation[]>([])
  const [basisVersion, setBasisVersion] = useState<string>()
  const [savedExplanations, setSavedExplanations] = useState<SourceExplanation[]>([])
  const [rawVersion, setRawVersion] = useState('')
  const [reviewVersion, setReviewVersion] = useState('')
  const [explanationVersion, setExplanationVersion] = useState('')
  const [decisions, setDecisions] = useState<Record<number, string>>({})
  const [intent, setIntent] = useState<Record<number, string>>({})
  const [repairPreview, setRepairPreview] = useState<{ text: string; source: string; explanationVersion?: string; policyVersion?: number; reviewVersion?: string }>()
  useEffect(() => {
    let active = true
    setRawVersion(''); setExplanationVersion('')
    void sourceVersion(rawText).then(async version => {
      const valid = explanations.filter(item => item.source_version === version && item.policy_version === SOURCE_POLICY_VERSION)
      const canonical = (items: SourceExplanation[]) => JSON.stringify(items.map(item => ({
        ...(typeof item.end === 'number' ? { end: item.end } : {}),
        excerpt: item.excerpt ?? '',
        id: item.id,
        kind: item.kind ?? 'explanation',
        ...(typeof item.policy_version === 'number' ? { policy_version: item.policy_version } : {}),
        source_version: item.source_version,
        ...(typeof item.start === 'number' ? { start: item.start } : {}),
        text: item.text,
      })))
      const stable = canonical(valid)
      const reviewHash = await sourceVersion(canonical(explanations))
      const explanationHash = await sourceVersion(stable)
      if (active) { setRawVersion(version); setExplanationVersion(explanationHash); setReviewVersion(reviewHash) }
    })
    return () => { active = false }
  }, [rawText, explanations])
  const [consistencyResult, setConsistencyResult] = useState<ScriptConsistencyCheckResult | null>(null)

  const applyConsistencyTaskResult = useCallback(async (taskId: string) => {
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("读取一致性检查结果失败"),
      failedFallbackMessage: uiText("一致性检查失败"),
      onSucceeded: (resultValue) => {
        setConsistencyResult(resultValue as ScriptConsistencyCheckResult)
        setDecisions({}); setIntent({})
        const result = resultValue as Record<string, any>
        if (result?.has_issues) {
          message.warning(uiText("发现 {{value1}} 个原文一致性问题", { value1: Array.isArray(result.issues) ? result.issues.length : 0 }))
        } else {
          message.success(uiText("未发现原文一致性问题"))
        }
      },
      onFailed: (errorMessage) => {
        message.error(errorMessage)
      },
      onReadError: () => {
        message.error(uiText("读取一致性检查结果失败"))
      },
    })
  }, [uiText])

  const applySimplifyResult = useCallback(async (taskId: string) => {
    const source = simplifyInput.current?.taskId === taskId ? simplifyInput.current.source : null
    simplifyInput.current = undefined
    setReadingSimplify(true)
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("读取智能精简结果失败"),
      failedFallbackMessage: uiText("智能精简失败"),
      onSucceeded: (resultValue) => {
        const result = resultValue as { simplified_script_text?: unknown } | null
        const simplified = typeof result?.simplified_script_text === 'string' ? result.simplified_script_text.trim() : ''
        if (!simplified) {
          message.error(uiText("智能精简失败：未返回有效内容"))
          return
        }
        setCondensedText(simplified)
        setSimplifyResult(source === null ? { resumed: true } : { source })
        message.success(uiText("智能精简完成"))
      },
      onFailed: (errorMessage) => {
        message.error(errorMessage)
      },
      onReadError: () => {
        message.error(uiText("读取智能精简结果失败"))
      },
    })
    setReadingSimplify(false)
  }, [uiText])

  const applyOptimizeResult = useCallback(async (taskId: string) => {
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("读取一键优化结果失败"),
      failedFallbackMessage: uiText("一键优化失败"),
      onSucceeded: (resultValue) => {
        const result = resultValue as Record<string, any>
        const optimized = String(result?.optimized_script_text ?? '')
        if (!optimized.trim()) {
          message.error(uiText("一键优化失败：未返回有效内容"))
          return
        }
        setRepairPreview({ text: optimized, source: String(result?.source_text ?? ''), explanationVersion: result?.explanation_version, policyVersion: result?.policy_version, reviewVersion: result?.review_version })
      },
      onFailed: (errorMessage) => {
        message.error(errorMessage)
      },
      onReadError: () => {
        message.error(uiText("读取一键优化结果失败"))
      },
    })
  }, [uiText])

  const { task: consistencyTask, settledTask: consistencySettledTask, trackTaskData: trackConsistencyTaskData, applyCancelData: applyConsistencyCancelData } = useCancelableRelationTask({
    enabled: open && !!chapterId,
    relationType: CONSISTENCY_CHECK_RELATION_TYPE,
    relationEntityId: chapterId,
    onTaskSettled: applyConsistencyTaskResult,
  })

  const [lastCheckAt, setLastCheckAt] = useState<number>()
  useEffect(() => {
    if (!open || !chapterId) return
    let live = true
    const request = FilmService.listTasksApiV1FilmTasksGet({
      targetType: CONSISTENCY_CHECK_RELATION_TYPE, targetId: chapterId, statuses: ['succeeded'], limit: 1,
    })
    void request.then(({ data }) => {
      const latest = data?.items[0]
      const time = latest?.started_at_ts ?? latest?.finished_at_ts
      if (live && typeof time === 'number') setLastCheckAt(previous => Math.max(previous ?? time, time))
    }).catch(() => undefined)
    return () => { live = false; request.cancel() }
  }, [chapterId, open])
  useEffect(() => {
    if (consistencySettledTask?.status !== 'succeeded') return
    const time = consistencySettledTask.startedAtTs ?? consistencySettledTask.finishedAtTs
    if (typeof time === 'number') setLastCheckAt(previous => Math.max(previous ?? time, time))
  }, [consistencySettledTask])

  const { task: simplifyTask, settledTask: simplifySettledTask, trackTaskData: trackSimplifyTaskData, applyCancelData: applySimplifyCancelData, setTrackedTask: setTrackedSimplifyTask } = useCancelableRelationTask({
    enabled: open && !!chapterId,
    relationType: SCRIPT_SIMPLIFICATION_RELATION_TYPE,
    streamEvents: true,
    relationEntityId: chapterId,
    onTaskSettled: applySimplifyResult,
  })

  const { task: optimizeTask, settledTask: optimizeSettledTask, trackTaskData: trackOptimizeTaskData, applyCancelData: applyOptimizeCancelData } = useCancelableRelationTask({
    enabled: open && !!chapterId,
    relationType: SCRIPT_OPTIMIZATION_RELATION_TYPE,
    relationEntityId: chapterId,
    onTaskSettled: applyOptimizeResult,
  })
  useTaskPageContext(
    open && chapterId
      ? [
          {
            relationType: CONSISTENCY_CHECK_RELATION_TYPE,
            relationEntityId: chapterId,
          },
          {
            relationType: SCRIPT_SIMPLIFICATION_RELATION_TYPE,
            relationEntityId: chapterId,
          },
          {
            relationType: SCRIPT_OPTIMIZATION_RELATION_TYPE,
            relationEntityId: chapterId,
          },
        ]
      : [],
  )

  const editorText = mode === 'condensed' ? condensedText : rawText
  const plainWordCount = useMemo(() => editorText.trim().length, [editorText])
  const paragraphCount = useMemo(() => editorText.split(/\n\s*\n/).filter((p) => p.trim()).length, [editorText])
  const rawLocked = loading || !!loadError || saving || checkingConsistency || optimizingScript || !!optimizeTask || !!consistencyTask
  const simplifyBusy = extracting || !!simplifyTask || readingSimplify
  const actionsLoading = rawLocked || simplifyBusy
  const sourceChangedSinceSimplify = simplifyResult?.source !== undefined && simplifyResult.source !== rawText
  const confirmSimplifyReplace = sourceChangedSinceSimplify || !!simplifyResult?.resumed
  const consistencyIssues = useMemo(() => {
    const list = consistencyResult?.issues ?? []
    return Array.isArray(list) ? list : []
  }, [consistencyResult])

  useEffect(() => {
    let active = true
    if (!open) return
    if (!chapterId) return
    setLoading(true); setLoadError(''); setSequenceCount(undefined)
    StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
      .then((res) => {
        const data = res.data
        if (!data || data.project_id !== projectId) throw new Error(uiText("章节不存在或不属于当前项目"))
        if (!active) return
        if (!Number.isInteger(data.sequence_count) || data.sequence_count! < 0) throw new Error(uiText("场次数量读取失败，请重试"))
        setSequenceCount(data.sequence_count)
        setChapterTitle(data.title); setSavedTitle(data.title)
        const nextRaw = data?.raw_text ?? ''
        const nextCondensed = data?.condensed_text ?? ''
        setRawText(nextRaw)
        setCondensedText(nextCondensed)
        setSimplifyResult(nextCondensed ? {} : undefined)
        setBasisVersion(data.basis_version)
        setExplanations(data.source_explanations ?? []); setSavedExplanations(data.source_explanations ?? [])
        setRepairPreview(undefined)
        setSavedRawText(nextRaw)
        setSavedCondensedText(nextCondensed)
        setMode('raw')
        setConsistencyResult(null)
      })
      .catch(cause => {
        if (active) setLoadError(apiErrorMessage(cause))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [uiText, open, chapterId, projectId, retry])

  const handleSmartSimplify = async () => {
    if (!chapterId) return
    if (!rawText.trim()) {
      message.warning(uiText("请先输入原文"))
      return
    }
    if (notifyExistingTask(simplifyTask, {
      cancellingMessage: uiText(simplifyTaskCopy.cancellingMessage),
      runningMessage: uiText(simplifyTaskCopy.runningMessage),
    })) {
      return
    }
    setExtracting(true)
    const previous = simplifyRequest.current
    const request = previous?.chapterId === chapterId && previous.source === rawText
      ? previous : { chapterId, source: rawText, requestId: crypto.randomUUID() }
    simplifyRequest.current = request
    try {
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await StudioChaptersService.createChapterSimplificationTask({
            chapterId,
            requestBody: {
              request_id: request.requestId,
              script_text: request.source,
            },
          })
          if (response.data) {
            simplifyInput.current = { taskId: response.data.task_id, source: request.source }
            if (simplifyRequest.current === request) simplifyRequest.current = undefined
          }
          return response
        },
        trackTaskData: data => {
          if (isActiveTaskStatus(data.status)) return trackSimplifyTaskData(data)
          void applySimplifyResult(data.task_id)
          return null
        },
        startedMessage: uiText(simplifyTaskCopy.startedMessage),
        reusedMessage: uiText(simplifyTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("智能精简失败"),
      })
    } catch {
      // executeAsyncTaskCreate 已统一处理错误提示
    } finally {
      setExtracting(false)
    }
  }

  const handleRetrySimplification = async () => {
    if (!chapterId || !simplifySettledTask || simplifyBusy) return
    const sourceTaskId = simplifySettledTask.taskId
    const knownSource = simplifySettledTask.status === 'succeeded' ? simplifyResult?.source : undefined
    const previous = simplifyRetryRequest.current
    const request = previous?.sourceTaskId === sourceTaskId ? previous : { sourceTaskId, requestId: crypto.randomUUID() }
    simplifyRetryRequest.current = request
    setExtracting(true)
    try {
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await StudioChaptersService.retryChapterSimplificationTask({
            chapterId, taskId: sourceTaskId, requestBody: { request_id: request.requestId },
          })
          if (response.data) {
            if (knownSource !== undefined) simplifyInput.current = { taskId: response.data.task_id, source: knownSource }
            if (simplifyRetryRequest.current === request) simplifyRetryRequest.current = undefined
          }
          return response
        },
        trackTaskData: data => {
          if (isActiveTaskStatus(data.status)) return trackSimplifyTaskData(data)
          void applySimplifyResult(data.task_id)
          return null
        },
        startedMessage: uiText(simplifyTaskCopy.startedMessage),
        reusedMessage: uiText(simplifyTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("智能精简失败"),
      })
    } finally {
      setExtracting(false)
    }
  }

  const replaceSourceWithSimplified = () => {
    if (actionsLoading || !condensedText.trim()) return
    setRawText(condensedText)
    switchView('raw', 'body')
    setSimplifyOpen(false)
  }

  const sourceTaskRequest = (kind: 'check' | 'repair', target: string, input: object) => {
    const contents = JSON.stringify([target, input])
    const previous = pendingSourceRequests.current[kind]
    if (previous?.input === contents) return previous
    const request = { input: contents, id: crypto.randomUUID() }
    pendingSourceRequests.current[kind] = request
    return request
  }

  const handleCheckConsistency = async () => {
    if (!chapterId) return
    const scriptText = rawText.trim()
    if (!scriptText) {
      message.warning(uiText("请先输入原文"))
      return
    }
    if (notifyExistingTask(consistencyTask, {
      cancellingMessage: uiText(consistencyTaskCopy.cancellingMessage),
      runningMessage: uiText(consistencyTaskCopy.runningMessage),
    })) {
      return
    }
    setCheckingConsistency(true)
    try {
      const input = { script_text: rawText, source_explanations: explanations }
      const request = sourceTaskRequest('check', chapterId, input)
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await StudioChaptersService.createChapterConsistencyCheckTask({
            chapterId, requestBody: { ...input, request_id: request.id },
          })
          if (response.data && pendingSourceRequests.current.check === request) delete pendingSourceRequests.current.check
          return response
        },
        trackTaskData: data => {
          if (isActiveTaskStatus(data.status)) return trackConsistencyTaskData(data)
          void applyConsistencyTaskResult(data.task_id)
          return null
        },
        startedMessage: uiText(consistencyTaskCopy.startedMessage),
        reusedMessage: uiText(consistencyTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("一致性检查失败"),
      })
    } catch {
      // executeAsyncTaskCreate 已统一处理错误提示
    } finally {
      setCheckingConsistency(false)
    }
  }

  const handleCancelConsistencyTask = async () => {
    if (!consistencyTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: consistencyTask.taskId,
        reason: '用户在原文编辑抽屉取消一致性检查任务',
        applyCancelData: applyConsistencyCancelData,
        cancelledImmediatelyMessage: uiText(consistencyTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(consistencyTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消一致性检查任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  const handleOneClickOptimize = async () => {
    if (!chapterId) return
    const scriptText = rawText.trim()
    if (!scriptText) {
      message.warning(uiText("请先输入原文"))
      return
    }
    if (!consistencyResult) {
      message.info(uiText("请先进行原文一致性检查"))
      return
    }
    if (notifyExistingTask(optimizeTask, {
      cancellingMessage: uiText(optimizeTaskCopy.cancellingMessage),
      runningMessage: uiText(optimizeTaskCopy.runningMessage),
    })) {
      return
    }
    if (consistencyResult.check_scope !== 'source_consistency' || consistencyResult.review_version !== reviewVersion || consistencyResult.policy_version !== SOURCE_POLICY_VERSION || consistencyResult.source_version !== rawVersion || consistencyResult.explanation_version !== explanationVersion) {
      message.warning(uiText("检查依据已变化或为旧版检查，请重新检查")); return
    }
    if ((consistencyResult.issues ?? []).some((item, index) => decisions[index] === 'repair' && item.classification === 'ambiguity' && !intent[index]?.trim())) {
      message.info(uiText("请先明确所选歧义的处理意见，或将其设为暂不确定")); return
    }
    const selected = (consistencyResult.issues ?? []).flatMap((item, index) => decisions[index] === 'repair' && item.target !== 'explanation' ? [{ ...item, resolution: 'repair' as const, instruction: intent[index] ?? '' }] : [])
    if (!selected.length) { message.info(uiText("请先选择已确认的原文异常")); return }
    setOptimizingScript(true)
    try {
      const input = { script_text: rawText, consistency: { ...consistencyResult, issues: selected }, source_explanations: explanations }
      const request = sourceTaskRequest('repair', chapterId, input)
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await StudioChaptersService.createChapterOptimizationTask({
            chapterId, requestBody: { ...input, request_id: request.id },
          })
          if (response.data && pendingSourceRequests.current.repair === request) delete pendingSourceRequests.current.repair
          return response
        },
        trackTaskData: data => {
          if (isActiveTaskStatus(data.status)) return trackOptimizeTaskData(data)
          void applyOptimizeResult(data.task_id)
          return null
        },
        startedMessage: uiText(optimizeTaskCopy.startedMessage),
        reusedMessage: uiText(optimizeTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("一键优化失败"),
      })
    } catch {
      // executeAsyncTaskCreate 已统一处理错误提示
    } finally {
      setOptimizingScript(false)
    }
  }

  const handleCancelSimplifyTask = async () => {
    if (!simplifyTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: simplifyTask.taskId,
        reason: '用户在原文编辑抽屉取消智能精简任务',
        applyCancelData: data => {
          const next = applySimplifyCancelData(data)
          if (next && !isActiveTaskStatus(next.status)) {
            setTrackedSimplifyTask(null)
            useTaskUiStore.getState().removeTask(next.taskId)
            if (next.status === 'succeeded') void applySimplifyResult(next.taskId)
          }
          return next
        },
        cancelledImmediatelyMessage: uiText(simplifyTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(simplifyTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消智能精简任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  const handleCancelOptimizeTask = async () => {
    if (!optimizeTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: optimizeTask.taskId,
        reason: '用户在原文编辑抽屉取消一键优化任务',
        applyCancelData: applyOptimizeCancelData,
        cancelledImmediatelyMessage: uiText(optimizeTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(optimizeTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消一键优化任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  useRelationTaskNotification({
    task: consistencyTask,
    settledTask: consistencySettledTask,
    title: uiText(consistencyTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(consistencyTaskCopy.runningDescription),
    cancellingDescription: uiText(consistencyTaskCopy.cancellingDescription),
    successDescription: uiText(consistencyTaskCopy.successDescription),
    cancelledDescription: uiText(consistencyTaskCopy.cancelledDescription),
    failedDescription: uiText(consistencyTaskCopy.failedDescription),
    onCancel: consistencyTask ? () => void handleCancelConsistencyTask() : null,
  })

  useRelationTaskNotification({
    task: simplifyTask,
    settledTask: simplifySettledTask,
    title: uiText(simplifyTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(simplifyTaskCopy.runningDescription),
    cancellingDescription: uiText(simplifyTaskCopy.cancellingDescription),
    successDescription: uiText(simplifyTaskCopy.successDescription),
    cancelledDescription: uiText(simplifyTaskCopy.cancelledDescription),
    failedDescription: uiText(simplifyTaskCopy.failedDescription),
    onCancel: simplifyTask ? () => void handleCancelSimplifyTask() : null,
  })

  useRelationTaskNotification({
    task: optimizeTask,
    settledTask: optimizeSettledTask,
    title: uiText(optimizeTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(optimizeTaskCopy.runningDescription),
    cancellingDescription: uiText(optimizeTaskCopy.cancellingDescription),
    successDescription: uiText(optimizeTaskCopy.successDescription),
    cancelledDescription: uiText(optimizeTaskCopy.cancelledDescription),
    failedDescription: uiText(optimizeTaskCopy.failedDescription),
    onCancel: optimizeTask ? () => void handleCancelOptimizeTask() : null,
  })

  const createChapter = async (enter: boolean): Promise<boolean> => {
    if (!onCreate || actionsLoading) return false
    if (!chapterTitle.trim()) { setSaveError(uiText("请输入章节名称")); return false }
    setSaving(true); setSaveError('')
    try {
      await onCreate({
        title: chapterTitle.trim(),
        raw_text: rawText,
        condensed_text: condensedText,
        source_explanations: explanations,
      }, enter)
      return true
    } catch (cause) {
      setSaveError(apiErrorMessage(cause))
      return false
    } finally {
      setSaving(false)
    }
  }

  const rawChanged = rawText !== savedRawText
  const hasUnsavedChanges = JSON.stringify(explanations) !== JSON.stringify(savedExplanations) || chapterTitle.trim() !== savedTitle || rawChanged || condensedText !== savedCondensedText
  const impact = rawChanged && !!sequenceCount
    ? uiText("修改章节原文不会自动更新已有场次的划分和原文范围。本章已有 {{count}} 个场次，保存后需要重新核对。已有设计和素材保留，继续试拍前还需核对相关设计与计划依据。", { count: sequenceCount })
    : undefined
  useEffect(() => { setConfirmRaw(undefined) }, [rawText])

  /** 所有视图共用变更判断；离开确认会展示同一影响说明，保存不会更新任何场次。 */
  const handleSave = async (confirmed = false): Promise<boolean> => {
    if (!chapterId || actionsLoading || sequenceCount === undefined) return false
    if (!hasUnsavedChanges) return true
    if (!chapterTitle.trim()) { setSaveError(uiText("请输入章节名称")); return false }
    if (impact && !confirmed) { setConfirmRaw(rawText); return false }
    setSaving(true); setSaveError('')
    try {
      const saved = await StudioChaptersService.updateChapterApiV1StudioChaptersChapterIdPatch({ chapterId, requestBody: {
        expected_basis_version: basisVersion,
        ...(chapterTitle.trim() !== savedTitle ? { title: chapterTitle.trim() } : {}),
        ...(rawChanged ? { raw_text: rawText } : {}),
        ...(JSON.stringify(explanations) !== JSON.stringify(savedExplanations) ? { source_explanations: explanations } : {}),
        ...(condensedText !== savedCondensedText ? { condensed_text: condensedText } : {}),
      } })
      flushSync(() => {
        setChapterTitle(chapterTitle.trim()); setSavedTitle(chapterTitle.trim())
        setRawText(rawText); setSavedRawText(rawText)
        setCondensedText(condensedText); setSavedCondensedText(condensedText)
        setBasisVersion(saved.data?.basis_version)
        setSavedExplanations(explanations)
        setConfirmRaw(undefined); setSaving(false)
        if (rawChanged && sequenceCount > 0) setNeedsReview(true)
      })
      onSaved?.({ title: chapterTitle.trim(), rawText: rawText, condensedText: condensedText })
      message.success(uiText("章节已保存"))
      return true
    } catch (cause) { setSaveError(apiErrorMessage(cause)); return false }
    finally { setSaving(false) }
  }
  const guard = useWorkspaceDraft({ name: uiText(creating ? '新建章节' : '章节编辑'), dirty: open && !loadError && hasUnsavedChanges,
    busy: actionsLoading && !loading && !loadError,
    saveWarning: impact, save: () => creating ? createChapter(false) : handleSave(true), discard: () => {
      flushSync(() => {
        setExplanations(savedExplanations); setChapterTitle(savedTitle); setRawText(savedRawText); setCondensedText(savedCondensedText); setConfirmRaw(undefined)
      })
    } })
  const handleRequestClose = () => guard(onClose)
  const showRawConfirmation = confirmRaw === rawText && !!impact
  useEffect(() => {
    if (saveError) saveFeedback.current?.scrollIntoView({ block: 'nearest' })
  }, [saveError])
  useEffect(() => {
    if (showRawConfirmation) saveFeedback.current?.scrollIntoView({ block: 'nearest' })
  }, [showRawConfirmation])

  const mockHistory: HistoryItem[] = useMemo(
    () => [
      {
        id: 'h-1',
        at: Date.now() - 1000 * 60 * 60 * 2,
        rawText: "【原文】示例版本 1（预置数据）",
        condensedText: "【精简】示例版本 1（预置数据）",
      },
      {
        id: 'h-2',
        at: Date.now() - 1000 * 60 * 22,
        rawText: "【原文】示例版本 2（预置数据）",
        condensedText: "【精简】示例版本 2（预置数据）",
      },
    ],
    [],
  )

  return (
    <>
      <ResourceEditorFrame id={drawerId} open={open} drawer className={creating ? 'chapter-editor-drawer' : 'chapter-editor-drawer chapter-editor-existing'} onBodyReady={setDrawerBody}
        title={creating ? uiText("新建章节") : savedTitle ? uiText("编辑章节 · {{savedTitle}}", { savedTitle }) : uiText("编辑章节")}
        titleExtra={!!sequenceCount && <span className="chapter-editor-title-note">{uiText("修改原文不会同步已有场次")}</span>}
        backLabel={uiText("返回")} onClose={simplifyOpen ? () => setSimplifyOpen(false) : historyOpen ? () => setHistoryOpen(false) : handleRequestClose}
        actions={creating
          ? <Button type="primary" loading={saving} onClick={() => void createChapter(true)}>{uiText("创建并继续")}</Button>
          : <Space wrap>
          <Button ref={historyTrigger} icon={<HistoryOutlined aria-hidden />} disabled={actionsLoading}
            onClick={() => setHistoryOpen(true)}>{uiText("版本历史")}</Button>
          <Button aria-label={uiText("保存")} type="primary" icon={<SaveOutlined aria-hidden />} loading={saving}
            disabled={actionsLoading || !hasUnsavedChanges} onClick={() => void handleSave()}>{uiText("保存")}</Button>
        </Space>}
      >
        {loadError && <Alert type="error" showIcon message={loadError} action={<Button onClick={() => setRetry(value => value + 1)}>{uiText("重试")}</Button>} />}
        {!loading && !loadError && <div className="chapter-editor-name-row">
          <label className="chapter-editor-field">{uiText("章节名称")}<Input aria-label={uiText("章节名称")} value={chapterTitle} disabled={actionsLoading} onChange={event => setChapterTitle(event.target.value)} /></label>
          {!creating && <Space wrap className="chapter-editor-tasks" aria-label={uiText("原文工具")} role="group">
            <Space wrap>
              {lastCheckAt !== undefined && <span className="chapter-editor-check-time">
                {uiText("上次检查")} <time dateTime={new Date(lastCheckAt * 1000).toISOString()}>{checkTime().format(lastCheckAt * 1000)}</time>
              </span>}
              <Button icon={<ReloadOutlined aria-hidden />} loading={checkingConsistency || !!consistencyTask}
                disabled={actionsLoading || !rawText.trim()} onClick={() => void handleCheckConsistency()}>
                {checkingConsistency || consistencyTask ? uiText("检查中") : uiText("原文一致性检查")}
              </Button>
            </Space>
            {consistencyTask && <Button danger disabled={consistencyTask.cancelRequested} onClick={() => void handleCancelConsistencyTask()}>
              {consistencyTask.cancelRequested ? uiText("正在取消") : uiText("取消检查")}
            </Button>}
            {consistencyResult && <Button onClick={() => {
              flushSync(() => switchView('raw', 'body'))
              checkResults.current?.focus({ preventScroll: true })
              checkResults.current?.scrollIntoView({ block: 'start' })
            }}>{uiText("查看检查结果")}</Button>}
            <Button ref={simplifyTrigger} icon={<ThunderboltOutlined aria-hidden />} loading={simplifyBusy}
              disabled={actionsLoading || !chapterId || (!simplifyResult && !rawText.trim())}
              onClick={() => simplifyResult ? setSimplifyOpen(true) : void handleSmartSimplify()}>
              {simplifyBusy ? uiText("精简中") : simplifyResult ? uiText("精简结果") : uiText("智能精简")}
            </Button>
            {!simplifyOpen && simplifyTask && <Button danger disabled={simplifyTask.cancelRequested} onClick={() => void handleCancelSimplifyTask()}>
              {simplifyTask.cancelRequested ? uiText("正在取消") : uiText("取消精简")}
            </Button>}
            {!simplifyOpen && (simplifySettledTask?.status === 'failed' || simplifySettledTask?.status === 'cancelled') &&
              <Button disabled={actionsLoading} onClick={() => void handleRetrySimplification()}>{uiText("按原输入重试")}</Button>}
          </Space>}
        </div>}
        <div className="chapter-editor-feedback" ref={saveFeedback}>
          {saveError && <Alert type="error" showIcon message={saveError} />}
          {showRawConfirmation && <Alert type="warning" showIcon message={impact} action={<Space wrap>
            <Button disabled={saving} onClick={() => setConfirmRaw(undefined)}>{uiText("继续编辑")}</Button>
            <Button type="primary" loading={saving} onClick={() => void handleSave(true)}>{uiText("确认保存原文")}</Button>
          </Space>} style={{ marginBottom: 12 }} />}
          {needsReview && <Alert type="warning" message={uiText("原文已保存，请逐场核对原文范围及设计与计划依据。")} action={<Button onClick={() => onReviewSequences && guard(onReviewSequences)}>{uiText("查看本章场次并核对")}</Button>} style={{ marginBottom: 12 }} />}
        </div>
        {loading ? (
          <div className="flex justify-center items-center py-10"><Spin /></div>
        ) : !loadError && (
          <div ref={layout} className="chapter-editor-layout" data-pane={pane} data-compare={mode === 'compare'}>
            <div className="chapter-editor-pane-switch" role="group" aria-label={uiText("章节内容")}>
              <Button aria-pressed={pane === 'body'} onClick={() => switchView(mode, 'body')}>{uiText("正文")}</Button>
              <Button aria-pressed={pane === 'explanations'} onClick={() => switchView(mode, 'explanations')}>{uiText("解释（{{count}}）", { count: explanations.length })}</Button>
            </div>
            <section className={creating ? 'chapter-editor-body-pane' : 'chapter-editor-body-pane chapter-source-card'}
              aria-label={uiText("正文编辑")} onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setRawSelection(undefined)
              }}>
              {!creating && <div ref={tools} className="chapter-source-tools chapter-source-heading">
                <h2 className="chapter-editor-label">{uiText("原文")}</h2>
                <span className="chapter-editor-meta">
                  {selectingFor ? uiText("请选择新的原文范围") : selectedRaw?.whole ? uiText("已选中全文，可添加全章解释") : uiText("选中文本后可添加解释")}
                </span>
              </div>}
              {creating && <div ref={tools} className="chapter-editor-tools">
                <Space wrap role="group" aria-label={uiText("正文视图")}>
                  <Button aria-label={uiText("原文")} aria-pressed={mode === 'raw'} disabled={actionsLoading} onClick={() => switchView('raw')}>{uiText("原文")}</Button>
                  <Button aria-pressed={mode === 'condensed'} disabled={actionsLoading} onClick={() => switchView('condensed')}>{uiText("精简内容")}</Button>
                  <Button aria-label={mode === 'compare' ? uiText("退出对比") : uiText("对比")} aria-pressed={mode === 'compare'} disabled={actionsLoading} onClick={() => {
                    if (mode === 'compare') switchView(compareReturn.current)
                    else { compareReturn.current = mode; switchView('compare') }
                  }}>{mode === 'compare' ? uiText("退出对比") : uiText("对比")}</Button>
                </Space>
                {mode === 'raw' && !selectingFor && <Button disabled={actionsLoading || !rawVersion || !rawText.trim()} onClick={() => {
                  const span = readRawSelection()
                  if (span) addExplanation(span)
                  else message.warning(uiText("请先选中一段原文"))
                }}>{uiText("选段添加解释")}</Button>}
                {selectingFor && mode === 'raw' && <Space wrap>
                  <Button disabled={actionsLoading || !rawVersion} onClick={() => finishReselect(true)}>{uiText("使用所选原文")}</Button>
                  <Button type="text" onClick={() => finishReselect(false)}>{uiText("取消选段")}</Button>
                </Space>}
              </div>}
              <div ref={setTextFields} className="chapter-editor-texts">
                <label hidden={mode === 'condensed'}>
                  {mode === 'compare' && <span className="chapter-editor-label">{uiText("原文")}</span>}
                  <span className="chapter-editor-input" data-text={rawText}>
                    <Input.TextArea ref={rawInput} aria-label={mode === 'compare' ? uiText("对比原文") : uiText("章节原文")}
                      value={rawText} onChange={event => {
                        setRawSelection(undefined)
                        setRawText(event.target.value)
                      }} onSelect={creating ? undefined : event => captureRawSelection(event.currentTarget)} disabled={rawLocked}
                      placeholder={uiText("编辑章节原文…")} className="chapter-editor-text" />
                  </span>
                </label>
                {creating && <label hidden={mode === 'raw'}>
                  {mode === 'compare' && <span className="chapter-editor-label">{uiText("精简内容")}</span>}
                  <span className="chapter-editor-input" data-text={condensedText}>
                    <Input.TextArea aria-label={mode === 'compare' ? uiText("对比精简内容") : uiText("精简内容")}
                      value={condensedText} onChange={event => setCondensedText(event.target.value)} disabled={actionsLoading}
                      placeholder={uiText("编辑精简内容…")} className="chapter-editor-text" />
                  </span>
                </label>}
              </div>
              {!creating && <div className="chapter-source-actions">
                {selectingFor ? <Space wrap>
                  {selectedRaw && <Button disabled={actionsLoading || !rawVersion} onPointerDown={event => event.preventDefault()}
                    onClick={() => finishReselect(true)}>{uiText("使用所选原文")}</Button>}
                  <Button type="text" onClick={() => finishReselect(false)}>{uiText("取消选段")}</Button>
                </Space> : selectedRaw && <Tooltip title={uiText("为所选原文添加解释")} trigger={['hover', 'focus']}>
                  <Button type="text" className="chapter-editor-icon" aria-label={uiText("选段添加解释")} icon={<CommentOutlined aria-hidden />}
                    disabled={actionsLoading || !rawVersion} onPointerDown={event => event.preventDefault()}
                    onClick={() => addExplanation(selectedRaw.whole ? undefined : selectedRaw.span)} />
                </Tooltip>}
              </div>}
              <div ref={textStats} className="chapter-editor-meta chapter-editor-stats">{plainWordCount} {uiText("字 ·")} {paragraphCount} {uiText("段")}</div>
            </section>
            <aside className="chapter-editor-explanations" aria-label={uiText("原文补充解释")}>
              <SourceExplanationsEditor flat={!creating} editing={editingExplanation} onEdit={setEditingExplanation} items={explanations} savedItems={savedExplanations} version={rawVersion} rawText={rawText} disabled={actionsLoading}
                onChange={setExplanations} expanded={expandedExplanation} onExpand={(id, focus) => {
                  if (selectingFor && id !== selectingFor) {
                    setSelectingFor(undefined)
                    setRawSelection(undefined)
                  }
                  if (focus) {
                    const input = layout.current?.querySelector<HTMLTextAreaElement>('textarea[data-explanation-editor]')
                    if (editingExplanation === id && expandedExplanation === id) input?.focus()
                    else focusExplanation.current = true
                  }
                  setExpandedExplanation(id)
                }}
                onAdd={creating ? () => addExplanation() : undefined} onLocate={span => {
                  if (!creating) setSelectingFor(undefined)
                  selectInRaw(span, !creating)
                }}
                onReselect={(id, span) => { setSelectingFor(id); selectInRaw(span, !creating) }} />
            </aside>
          </div>
        )}
        {!loading && !loadError && mode !== 'compare' && <div ref={checkResults} tabIndex={-1} className="chapter-editor-checks space-y-3" data-pane={pane}>
            {consistencyResult && (consistencyResult.review_version !== reviewVersion || consistencyResult.policy_version !== SOURCE_POLICY_VERSION || consistencyResult.source_version !== rawVersion || consistencyResult.explanation_version !== explanationVersion) && <Alert type="warning" message={uiText("检查结果已过期或为旧版检查，请重新检查后修复")} />}
            {repairPreview && <Card title={uiText("原文异常修复预览")}>
              <p>{uiText("修改前")}</p><pre className="chapter-editor-text" style={{ whiteSpace: 'pre-wrap' }}>{repairPreview.source}</pre>
              <p>{uiText("修改后")}</p><pre className="chapter-editor-text" style={{ whiteSpace: 'pre-wrap' }}>{repairPreview.text}</pre>
              <Space><Button disabled={repairPreview.reviewVersion !== reviewVersion || repairPreview.policyVersion !== SOURCE_POLICY_VERSION || repairPreview.source !== rawText || repairPreview.explanationVersion !== explanationVersion} onClick={() => { setRawText(repairPreview.text); setRepairPreview(undefined) }}>{uiText("应用修复稿")}</Button>
              <Button type="text" onClick={() => setRepairPreview(undefined)}>{uiText("放弃建议")}</Button></Space>
            </Card>}
            {consistencyResult ? (
              <Card
                size="small"
                title={consistencyResult.check_scope === 'source_consistency' ? uiText("原文一致性检查结果") : uiText("角色混淆检查结果（旧版）")}
                extra={
                  <Space wrap>
                    <Tag color={consistencyResult.has_issues ? 'red' : 'green'}>
                      {consistencyResult.has_issues ? uiText("发现问题") : uiText("无问题")}
                    </Tag>
                    <Tag>{uiText("问题：")}{consistencyIssues.length}</Tag>
                    <Button
                      size="small"
                      icon={<ThunderboltOutlined aria-hidden />}
                      loading={optimizingScript || !!optimizeTask}
                      disabled={actionsLoading || !!optimizeTask}
                      onClick={() => void handleOneClickOptimize()}
                    >
                      {optimizeTask ? uiText("生成中") : uiText("生成修复建议")}
                    </Button>
                    {optimizeTask ? (
                      <Button
                        size="small"
                        danger
                        icon={<CloseCircleOutlined aria-hidden />}
                        disabled={optimizeTask.cancelRequested}
                        onClick={() => void handleCancelOptimizeTask()}
                      >
                        {optimizeTask.cancelRequested ? uiText("正在取消") : uiText("取消优化")}
                      </Button>
                    ) : null}
                  </Space>
                }
              >
                {consistencyIssues.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={uiText("未发现原文一致性问题")} />
                ) : (
                  <List
                    size="small"
                    dataSource={consistencyIssues}
                    renderItem={(it, idx) => it.target === 'explanation' ? (
                      <List.Item><Space direction="vertical">
                        <Tag>{uiText("补充解释问题")}</Tag>
                        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{explanations.find(item => item.id === it.explanation_id)?.text ?? uiText("条目已移除")}</div>
                        <div>{it.description}</div><div>{uiText("建议：")}{it.suggestion}</div>
                        <Button disabled={actionsLoading || consistencyResult.review_version !== reviewVersion || consistencyResult.policy_version !== SOURCE_POLICY_VERSION || consistencyResult.source_version !== rawVersion} onClick={() => {
                          setExplanations(previous => previous.map(item => item.id === it.explanation_id ? { ...item, policy_version: undefined } : item))
                          message.info(uiText("已退出采用，解释内容保留待调整"))
                        }}>{uiText("确认越界，退出采用")}</Button>
                        <div>{uiText("若判断不成立，可保留解释；AI 疑点不会自动作废解释。需要修改时请在上方解释条目中编辑。")}</div>
                      </Space></List.Item>
                    ) : (
                      <List.Item>
                        <div className="min-w-0">
                          <div className="font-medium">
                            {uiText(({ language: '语言表达', semantics: '语义表达', character_confusion: '身份指代', spatial: '文字空间关系', action_time: '文字时序', prop_state: '道具描述', fact: '文本事实' } as Record<string, string>)[it.issue_type ?? ''] ?? "文字问题")} {uiText("· 问题")} {idx + 1}
                          </div>
                          <div className="text-sm">{it?.description}</div>
                          <Tag>{uiText(({ contradiction: '明确矛盾', ambiguity: '待确认歧义', optional: '可选补充' } as Record<string, string>)[it.classification ?? ''] ?? "待确认")}</Tag>
                          {it.excerpt && <blockquote>{it.excerpt}</blockquote>}
                          <Select aria-label={uiText("问题{{value1}}性质", { value1: idx + 1 })} placeholder={uiText("确认问题性质")} value={decisions[idx]} style={{ width: 210 }} onChange={value => {
                              setDecisions(previous => ({ ...previous, [idx]: value }))
                              setExplanations(previous => previous.filter(item => !(item.kind === 'normal' && item.excerpt === it.excerpt && item.source_version === rawVersion)))
                              const excerpt = it.excerpt
                              if (value === 'normal' && excerpt && rawVersion) setExplanations(previous => [...previous, { id: crypto.randomUUID(), policy_version: SOURCE_POLICY_VERSION, kind: 'normal', excerpt, text: '用户确认此处表述正常，无需处理。', source_version: rawText.split(excerpt).length === 2 ? rawVersion : '' }])
                            }}
                            options={[{ value: 'repair', label: uiText("原文异常，需要修复") }, { value: 'explain', label: uiText("正常表述，需要解释") }, { value: 'normal', label: uiText("正常，无需处理") }, { value: 'unknown', label: uiText("暂不确定") }]} />
                          {(decisions[idx] === 'repair' || decisions[idx] === 'explain') && <>
                            {!!it.candidates?.length && <Select aria-label={uiText("问题{{value1}}候选解释", { value1: idx + 1 })} placeholder={uiText("选择解释或填写处理意见")} style={{ width: '100%' }} options={it.candidates.map((text: string) => ({ value: text, label: text }))} onChange={value => setIntent(previous => ({ ...previous, [idx]: value }))} />}
                            <Input.TextArea aria-label={uiText("问题{{value1}}处理意见", { value1: idx + 1 })} placeholder={uiText("处理意见或原意解释；有多种解释时请明确意图")} value={intent[idx] ?? ''} onChange={event => setIntent(previous => ({ ...previous, [idx]: event.target.value }))} />
                          </>}
                          {decisions[idx] === 'explain' && <Button disabled={!intent[idx]?.trim() || consistencyResult.source_version !== rawVersion} onClick={() => {
                            setExplanations(previous => [...previous, { id: crypto.randomUUID(), policy_version: SOURCE_POLICY_VERSION, excerpt: it.excerpt ?? '', text: intent[idx], source_version: !it.excerpt || rawText.split(it.excerpt).length === 2 ? rawVersion : '' }])
                            setDecisions(previous => ({ ...previous, [idx]: 'normal' }))
                          }}>{uiText("确认并添加解释")}</Button>}

                          {it?.character_candidates?.length ? (
                            <div className="text-xs text-gray-500 mt-1">{uiText("候选角色：")}{it.character_candidates.join('、')}</div>
                          ) : null}
                          {it?.suggestion ? (
                            <div className="text-xs text-gray-500 mt-1">{uiText("建议：")}{it.suggestion}</div>
                          ) : null}
                          {it?.affected_lines ? (
                            <div className="text-xs text-gray-400 mt-1">
                              {uiText("影响范围：")}{it.affected_lines.start_line ?? '-'}–{it.affected_lines.end_line ?? '-'}
                            </div>
                          ) : null}
                        </div>
                      </List.Item>
                    )}
                  />
                )}
                {consistencyResult.summary ? (
                  <div className="text-xs text-gray-500 mt-2">{String(consistencyResult.summary)}</div>
                ) : null}
              </Card>
            ) : null}
        </div>}
      </ResourceEditorFrame>

      <Modal className="chapter-editor-simplify" title={uiText("精简结果")} open={simplifyOpen}
        width={960} onCancel={() => setSimplifyOpen(false)} maskClosable={false}
        focusTriggerAfterClose={false} afterClose={() => {
          const trigger = simplifyTrigger.current
          const target = trigger?.disabled ? drawerBody?.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>(`button[aria-label="${uiText("返回")}"]`) : trigger
          target?.focus({ preventScroll: true })
        }}
        footer={<div className="chapter-simplify-actions">
          <Button danger disabled={simplifyBusy} onClick={() => {
            setCondensedText('')
            setSimplifyResult(undefined)
            setSimplifyOpen(false)
          }}>{uiText("放弃精简结果")}</Button>
          {simplifyTask ? <Button danger disabled={simplifyTask.cancelRequested} onClick={() => void handleCancelSimplifyTask()}>
            {simplifyTask.cancelRequested ? uiText("正在取消") : uiText("取消精简")}
          </Button> : <Popconfirm title={uiText("重新精简将替换右侧精简内容")} okText={uiText("重新精简")} cancelText={uiText("取消")}
            disabled={!condensedText.trim()} onConfirm={() => void handleSmartSimplify()}>
            <Button loading={simplifyBusy} disabled={actionsLoading || !rawText.trim()}
              onClick={() => { if (!condensedText.trim()) void handleSmartSimplify() }}>{uiText("重新精简")}</Button>
          </Popconfirm>}
          {!simplifyTask && simplifySettledTask && <Button disabled={actionsLoading} onClick={() => void handleRetrySimplification()}>
            {uiText("按原输入重试")}
          </Button>}
          <Button aria-label={uiText("关闭")} onClick={() => setSimplifyOpen(false)}>{uiText("关闭")}</Button>
          <Popconfirm title={uiText("确认用精简稿替换当前原文？")} okText={uiText("确认替换")} cancelText={uiText("取消")}
            disabled={!confirmSimplifyReplace} onConfirm={replaceSourceWithSimplified}>
            <Button type="primary" disabled={actionsLoading || !condensedText.trim()} onClick={() => { if (!confirmSimplifyReplace) replaceSourceWithSimplified() }}>{uiText("用精简稿替换原文")}</Button>
          </Popconfirm>
        </div>}
      >
        {sourceChangedSinceSimplify && <Alert type="warning" showIcon message={uiText("原文在精简后有修改，可重新精简。")} />}
        {simplifyResult?.resumed && <Alert type="info" showIcon message={uiText("无法核对本次任务使用的原文，请对照当前原文后再采用。")} />}
        <div className="chapter-simplify-compare">
          <label><span className="chapter-editor-label">{uiText("当前原文")}</span>
            <Input.TextArea aria-label={uiText("当前原文")} className="chapter-editor-text" value={rawText} readOnly />
          </label>
          <label><span className="chapter-editor-label">{uiText("精简内容")}</span>
            <Input.TextArea aria-label={uiText("精简内容")} className="chapter-editor-text" value={condensedText} disabled={actionsLoading}
              onChange={event => setCondensedText(event.target.value)} />
          </label>
        </div>
      </Modal>

      <Modal className="chapter-editor-history"
        title={
          <div className="flex items-center gap-2">
            <HistoryOutlined aria-hidden /> {uiText("历史版本")}
          </div>
        }
        open={historyOpen}
        focusTriggerAfterClose={false}
        afterClose={() => historyTrigger.current?.focus({ preventScroll: true })}
        onCancel={() => setHistoryOpen(false)}
        width={920}
        footer={
          <Button type="primary" onClick={() => setHistoryOpen(false)}>
            {uiText("关闭")}
          </Button>
        }
        styles={{ body: { maxHeight: '70vh', overflow: 'auto' } }}
      >
        {/* TODO: 历史版本接口未接入，当前为预置数据；后续接入后按时间线渲染即可 */}
        <div className="text-xs text-gray-500 mb-3">{uiText("内容默认折叠，仅展示时间线节点。")}</div>
        <div className="space-y-3">
          {mockHistory.map((h) => (
            <div key={h.id} className="border border-gray-200 rounded-lg p-3 bg-white">
              <div className="chapter-editor-meta mb-2">{new Date(h.at).toLocaleString(currentLanguage())}</div>
              <Collapse
                items={[
                  {
                    key: 'content',
                    label: uiText("展开查看内容"),
                    children: (
                      <div className="chapter-compare grid grid-cols-2 gap-4">
                        <div>
                          <div className="chapter-editor-label">{uiText("原文内容")}</div>
                          <Input.TextArea
                            value={h.rawText}
                            readOnly
                            rows={8}
                            className="chapter-editor-text"
                          />
                        </div>
                        <div>
                          <div className="chapter-editor-label">{uiText("精简内容")}</div>
                          <Input.TextArea
                            value={h.condensedText}
                            readOnly
                            rows={8}
                            className="chapter-editor-text"
                          />
                        </div>
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          ))}
        </div>
      </Modal>
    </>
  )
}
