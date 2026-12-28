import { StoryboardAmbiguity } from './StoryboardAmbiguity'
import { useModelConfirmation, useStoryboardToolsBlocked } from '../../../directing/StoryboardToolAdmission'
import { useStoryboardObjectDeletion } from '../../../directing/useStoryboardObjectDeletion'
import { sourceSlice } from '../../../directing/sourceSelection'
import { useSceneContinuity } from '../../../directing/useSceneContinuity'
import { StoryboardReading } from '../../../directing/StoryboardReading'
import { ArrowLeftOutlined, InfoCircleOutlined, LoadingOutlined, MoreOutlined, ReadOutlined, WarningOutlined } from '@ant-design/icons'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { confirmCandidates, candidateChanged, hasCandidateChanges, useCandidateLoss } from '../../../directing/useCandidateEdits'
import { CanvasTextPreview } from '../../../../../components/workbench/CanvasTextPreview'
import '../../../../../components/workbench/workbenchUi.css'
import { StoryboardObjectDetail } from './StoryboardObjectDetail'
import { ShotAppearances } from './ShotAppearances'
import { StoryboardReferences, type CardPosition, type ReferenceTarget } from './StoryboardReferences'
import { StoryboardMenu, StoryboardSecondary } from '../../../directing/StoryboardSecondary'
import { CrossSceneObjects } from './CrossSceneObjects'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { StoryboardNoteExtraction } from '../../../directing/StoryboardNoteExtraction'
import { appliedNotes, notesChanged, pendingSuggestions, StoryboardNotes, useStoryboardAnalysis } from '../../../directing/StoryboardNotes'
import { useStoryboardSubmission } from './useStoryboardSubmission'
import { ObjectPreparationScope, StoryboardBatchActions, StoryboardRange } from './StoryboardRange'
import { StoryboardVideoModelDialog, VideoModelInfo } from '../../../directing/StoryboardVideoModel'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { Alert, Button, Checkbox, Dropdown, Input, InputNumber, Modal, Popover, Space, Tooltip } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { FilmService, StudioChaptersService, type DeliveryRequest, type AssetSummary, type CrossSceneItem, type GenerationRequest, type CandidateRevision, type DraftRead, type DraftScene, type DraftShootingNote, type SceneRun, type StoryboardAnswer, type StoryboardQuestion, type TemporaryChoice } from '../../../../../services/generated'
import { SceneEvidence, SceneHistory, SceneRecord, useSceneProgress } from './StoryboardProgress'
import { useUiText } from '../../../../../uiText'
import { createPortal } from 'react-dom'
import { WorkspaceLayout, WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import type { useStoryboardTemporary } from './useStoryboardTemporary'
import type { SaveDraftScenes } from './useStoryboardAutosave'

type Props = {
  temporary: ReturnType<typeof useStoryboardTemporary>
  sceneId?: string
  questionId?: string | null
  browsing: boolean
  retain: (input: string) => void
  initialNotes?: boolean
  destination: { current: string | undefined }
  readingDraft: React.MutableRefObject<string | undefined>
  onScene: (id: string, configure?: boolean, control?: string, member?: string) => void
  autosave: SaveDraftScenes
  blocked: boolean
  projectId: string
  chapterId: string
  draft: DraftRead
  progress: boolean
  onDeliver: (requestBody: DeliveryRequest) => Promise<void>
  referencePanel?: React.ReactNode
  referencesDirty: boolean
  detailBack: React.MutableRefObject<(() => void) | undefined>
  onUpdate: (value: DraftRead, started?: boolean) => void
  cross?: boolean
  onCross: (scene: string, member?: string) => void
  focusId?: string
  onContext: (id: string, objectId?: string, triggerId?: string) => void
  actions: HTMLDivElement | null
}

export function StoryboardGeneration({ temporary, projectId, chapterId, draft, progress, onDeliver, referencePanel, referencesDirty, detailBack, onUpdate, onContext, focusId, cross, onCross, actions, autosave, blocked, sceneId, questionId, browsing, retain, initialNotes, destination, readingDraft, onScene }: Props) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const chapterScene = useRef<string>()
  const readingKey = 'storyboard-reading:' + draft.id
  const [mode] = useState(() => {
    try { return localStorage.getItem(readingKey) } catch { return null }
  })
  const [fullSource, setFullSource] = useState(mode === 'chapter')
  const [target, setTarget] = useState(progress ? undefined : destination.current)
  const [reading, setReading] = useState(target ? /^(notes|edit-note|supplement)-/.test(target) : !focusId && (!!initialNotes || !!mode))
  useLayoutEffect(() => {
    if (!progress) readingDraft.current = reading ? draft.id : undefined
    if (progress || cross || focusId) return
    try { localStorage.setItem(readingKey, reading ? fullSource ? 'chapter' : 'scene' : '') } catch { /* 本次浏览仍可切换。 */ }
  }, [progress, draft.id, reading, readingDraft, readingKey, fullSource, cross, focusId])
  const [retime, setRetime] = useState<{ task: string; number: number }>()
  const [modelTarget, setModelTarget] = useState<DraftScene | 'batch'>()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [submitting, setBusy] = useState(false)
  const busy = submitting || !!draft.delivering || blocked || temporary.pending
  const [error, setError] = useState('')
  const { opinions, descriptions: edits } = temporary.inputs
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [discard, setDiscard] = useState<{ request: DeliveryRequest; objects: CrossSceneItem[] }>()
  const hasObjects = !!discard?.objects.length
  const unsavedShots = draft.runs?.flatMap(run => run.shots?.flatMap((shot, i) => {
    const value = edits[run.task_id]?.[i]
    return value !== undefined && value !== (run.descriptions?.[i] ?? shot)
      ? [{ scene: run.scene_id, number: i + 1 }] : []
  }) ?? []) ?? []
  for (const run of draft.runs ?? []) {
    if (opinions[run.task_id]?.text.trim() || Object.keys(opinions[run.task_id]?.decisions ?? {}).length) unsavedShots.push({ scene: run.scene_id, number: 0 })
  }
  for (const [scene, numbers] of Object.entries(draft.unselected_edits ?? {})) {
    for (const number of numbers.length ? numbers : [0]) unsavedShots.push({ scene, number })
  }
  const ready = !draft.expired_reference_ids?.length
    && draft.runs?.every(run => run.review_status === 'passed')
  const [objectChanged, setObjectChanged] = useState(false)
  const [object, setObject] = useState<ReferenceTarget>()
  const readingPositions = useRef(new Map<string, number>())
  const lastCard = useRef<CardPosition>()
  const addedCard = useRef<string>()
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const sceneKey = 'storyboard-scene:' + draft.id
  const [firstScene] = useState(() => {
    try {
      const saved = localStorage.getItem(sceneKey)
      if (saved && !target && !focusId && draft.scenes.some(row => row.id === saved)) return saved
    } catch { /* 使用首个勾选场次。 */ }
    return selected[0]?.id
  })
  const configured = draft.scenes.find(scene => scene.id === (sceneId ?? firstScene)) ?? draft.scenes[0]
  const returnToCard = useRef<HTMLElement | null>()
  useLayoutEffect(() => {
    if (object || busy || returnToCard.current === undefined) return
    const trigger = returnToCard.current
    returnToCard.current = undefined
    const frame = requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
      else document.getElementById('references-' + configured.id)?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [object, busy, configured.id])
  const closeObject = () => {
    if (!addedCard.current) returnToCard.current = object?.trigger ?? null
    setObject(undefined)
    setObjectChanged(false)
  }
  const report = useStoryboardAnalysis(projectId, chapterId, draft, reading && !progress)
  const manageTrigger = useRef<HTMLButtonElement>(null)
  const [editingNote, setEditingNote] = useState<string>()
  const noteRevision = useRef<number>()
  const [sharedNotes, setSharedNotes] = useState<DraftShootingNote[]>()
  const noteField = useRef<HTMLElement>()
  const noteTrigger = useRef<HTMLButtonElement>(null)
  const [supplement, setSupplement] = useState<string>()
  const [noteError, setNoteError] = useState('')
  const openNote = (note: DraftShootingNote) => {
    noteRevision.current = draft.revision
    setEditingNote(note.id)
    const items = draft.shooting_notes ?? []
    setSharedNotes(items.some(item => item.id === note.id) ? items : [...items, note])
  }
  const updatedNote = sharedNotes?.find(item => item.id === editingNote)
  const newNote = !!editingNote && !draft.shooting_notes?.some(item => item.id === editingNote)
  const noteChanged = newNote ? !!updatedNote?.text.trim() : sharedNotes ? JSON.stringify(sharedNotes) !== JSON.stringify(draft.shooting_notes ?? [])
    : supplement !== undefined && supplement.trim() !== (draft.contexts?.[configured.id]?.note ?? '')
  const continuityScene = draft.scenes.find(scene => scene.selected !== false && scene.predecessor_id &&
      notes[scene.id]?.trim() && notes[scene.id].trim() !== scene.continuity_text && !draft.runs?.some(run => run.scene_id === scene.id))

  useLayoutEffect(() => {
    if (!browsing) return
    if (noteChanged) retain([configured.title, supplement ?? sharedNotes?.map(item =>
      [item.text, item.scope && sourceSlice(draft.raw_text, item.scope)].filter(Boolean).join(' · ')).join('\n')].join('\n'))
    else if (continuityScene) retain([continuityScene.title, notes[continuityScene.id]].join('\n'))
  }, [browsing, noteChanged, configured.title, supplement, sharedNotes, draft.raw_text, continuityScene, notes, retain])
  const detailChanged = objectChanged || noteChanged || referencesDirty
  const localChanged = detailChanged || !!continuityScene
  const retrySave = !!draft.delivery_failed && ready
  const draftId = draft.id
  // 取消意图属于任务。只读取当前场次，轮询草稿时一并恢复其他窗口发起的取消。
  const [cancelState, setCancelState] = useState<{ task: string; requested: boolean }>()
  useEffect(() => {
    const task = draft.object_task_ids?.[configured.id]
    if (!task || draft.object_task_statuses?.[configured.id] !== 'running') return
    const request = FilmService.getTaskStatusApiV1FilmTasksTaskIdStatusGet({ taskId: task })
    void request.then(({ data }) => {
      if (!request.isCancelled && data) setCancelState({ task, requested: !!data.cancel_requested })
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [configured.id, draft])
  const extractions = Object.values(draft.object_task_statuses ?? {}).filter(status => ['running', 'queued'].includes(status)).length
  const [clueTask, clueStatus] = Object.entries(draft.clue_tasks ?? {})[0] ?? []
  const organizations = Object.entries(draft.organization_tasks ?? {})
  const organizing = organizations.find(([, status]) => status === 'running')?.[0]
  const cancelledOrganization = organizations.some(([, status]) => status === 'cancelled')
  const failedOrganization = organizations.find(([, status]) => status === 'failed')?.[0]
  const lastExtraction = useRef(draft)
  const [completion, setCompletion] = useState('')
  useEffect(() => {
    const previous = lastExtraction.current
    lastExtraction.current = draft
    if (previous.id !== draft.id || clueStatus || extractions || organizing || cancelledOrganization || failedOrganization) {
      setCompletion('')
      return
    }
    if (Object.values(previous.organization_tasks ?? {}).includes('running')) {
      setCompletion(uiText("整理完成"))
      return
    }
    const finished = draft.scenes.filter(({ id }) => draft.object_task_statuses?.[id] === 'succeeded' &&
      (previous.object_task_ids?.[id] !== draft.object_task_ids?.[id] || previous.object_task_statuses?.[id] !== 'succeeded'))
    if (finished.length) setCompletion((finished.length === 1 ? finished[0].title + ' · ' : '') + uiText("对象提取完成"))
  }, [draft, clueStatus, extractions, organizing, cancelledOrganization, failedOrganization, uiText])
  useEffect(() => {
    if (!completion) return
    const timer = setTimeout(() => setCompletion(''), 3000)
    return () => clearTimeout(timer)
  }, [completion])
  const running = clueStatus === 'running' || !!organizing || extractions > 0
    || draft.runs?.some(item => !item.question && ['running', 'queued'].includes(item.status))
  const updateRef = useRef(onUpdate)
  useLayoutEffect(() => { updateRef.current = onUpdate }, [onUpdate])
  useEffect(() => {
    if (!running || busy || referencePanel) return
    let active = true
    const timer = setTimeout(() => {
      void StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
        .then(({ data }) => { if (active && data) updateRef.current(data) })
        .catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    }, 1000)
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draftId, draft, running, busy, referencePanel])
  const withModel = useModelConfirmation()
  const update = async (send: (confirmation?: string) => Promise<{ data?: DraftRead | null }>, started = false) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { data } = await withModel(send) ?? {}
      if (data) {
        if (started && continuityScene && data.runs?.some(item => item.scene_id === continuityScene.id)) setNotes({})
        onUpdate(data, started)
        return true
      }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const location = { xStoryboardWindow, projectId, chapterId, draftId }
  const [openMissed, setOpenMissed] = useState('')
  const decideMissed = (taskId: string, id: string, choice: CandidateRevision['backfill_choice']) =>
    void update(() => StudioChaptersService.reviseChapterStoryboard({ ...location, requestBody: {
      task_id: taskId, revision: draft.revision, action: 'backfill', missed_id: id, backfill_choice: choice,
    } }), choice === 'repair')
  const loss = useCandidateLoss(draft)
  const [suggestions, setSuggestions] = useState<string[]>()
  const extract = (ids: string[], suggestionIds?: string[]) => update(xStoryboardModel => StudioChaptersService.extractStoryboardObjectBatch({ xStoryboardModel,
    ...location, requestBody: { revision: draft.revision, request_id: crypto.randomUUID(),
      discard_candidate_scenes: loss(ids).ids,
      suggestion_ids: suggestionIds ? { [ids[0]]: suggestionIds } : undefined,
      targets: Object.fromEntries(ids.map(id => [id, draft.object_task_ids?.[id] ?? null])) },
  }))
  useLayoutEffect(() => {
    if (progress || cross || !configured) return
    try { localStorage.setItem(sceneKey, configured.id) } catch { /* 不影响切场。 */ }
  }, [progress, cross, configured, sceneKey])
  const { current, blocker, summary, navigation, completed, nextTodo, todoCount } = useSceneProgress(draft, selected, sceneId, id => onScene(id))
  const run = current?.run
  const basis = run ?? (current && draft.comparison_evidence?.[current.scene.id])
  const affected = new Set(run ? [run.scene_id] : [])
  const downstream = selected.filter(scene => {
    if (!scene.predecessor_id || !affected.has(scene.predecessor_id)) return false
    affected.add(scene.id)
    return true
  }).map(scene => scene.title)
  const { unknown, send } = useStoryboardSubmission(projectId, chapterId, draftId)
  const unstarted = selected.filter(scene => !draft.runs?.some(run => run.scene_id === scene.id))
  const blockedScenes = unstarted.filter(scene => draft.blocked_scenes?.[scene.id])
  const waiting = unstarted.filter(scene => !draft.blocked_scenes?.[scene.id]
    && selected.some(previous => previous.id === scene.predecessor_id))
  const pending = unstarted.filter(scene => !blockedScenes.includes(scene) && !waiting.includes(scene))
  const authorized = waiting.filter(scene => draft.waiting_scene_ids?.includes(scene.id))
  const joining = waiting.filter(scene => !authorized.includes(scene))
  const starting = [...pending, ...joining]
  const submit = (body: GenerationRequest) => void update(confirmation => send(body, confirmation), true)
  const generate = (sceneId?: string, retryTaskId?: string, continuity?: GenerationRequest['continuity']) => {
    if (toolsBlocked || unknown || detailChanged || (continuityScene && !continuity)) return
    submit({ revision: draft.revision, request_id: crypto.randomUUID(), scene_id: sceneId,
      scene_ids: sceneId ? undefined : starting.map(scene => scene.id), retry_task_id: retryTaskId, continuity })
  }
  const confirmImpact = useStoryboardImpact(draft)
  const focusAfterEdit = useRef<string>()
  useLayoutEffect(() => {
    if (busy || sharedNotes || supplement !== undefined || !focusAfterEdit.current) return
    const key = focusAfterEdit.current
    focusAfterEdit.current = undefined
    const trigger = key === 'supplement' ? noteTrigger.current
      : document.getElementById(key) ?? manageTrigger.current
    requestAnimationFrame(() => trigger?.focus({ preventScroll: key !== 'supplement' }))
  }, [busy, sharedNotes, supplement])
  const closeNote = () => {
    if (supplement !== undefined) focusAfterEdit.current = 'supplement'
    else if (sharedNotes) focusAfterEdit.current = editingNote ? 'edit-note-' + editingNote : 'suggestions'
    setEditingNote(undefined)
    noteRevision.current = undefined
    setSharedNotes(undefined)
    setSupplement(undefined)
    setNoteError('')
  }
  const saveNote = async (items = sharedNotes) => {
    if (!noteChanged && items === sharedNotes) { closeNote(); return true }
    setBusy(true)
    setNoteError('')
    try {
      const affected = items ? draft.scenes.filter(item => notesChanged(draft.shooting_notes ?? [], items, item, draft)) : [configured]
      if (!await confirmImpact(affected.map(item => item.id))) return false
      const { data } = await StudioChaptersService.saveStoryboardContext({
        ...location, requestBody: { revision: noteRevision.current ?? draft.revision, scene_id: configured.id,
          scope: items ? 'shared_notes' : 'note', expected_impact: draft.object_impact ?? {},
          note: supplement, shooting_note_id: editingNote,
          shooting_notes: editingNote ? items?.filter(item => item.id === editingNote) : items },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onUpdate(data)
      closeNote()
      return true
    } catch (cause) {
      setNoteError(apiErrorMessage(cause))
      requestAnimationFrame(() => { if (document.activeElement === document.body) noteField.current?.focus() })
      return false
    }
    finally { setBusy(false) }
  }
  const transition = useWorkspaceDraft({
    name: sharedNotes ? uiText("管理解释") : uiText("本场补充"),
    dirty: !browsing && noteChanged, discard: closeNote, save: saveNote,
    saveBlockedReason: blocked || sharedNotes?.some(item => !item.text.trim() || item.scene_ids?.length === 0) ? uiText("请先核对当前修改。") : undefined,
    exitLabels: { title: uiText("有未保存的修改"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      description: uiText("保存拍摄解释或本场补充后继续？") },
  })
  useWorkspaceDraft({
    name: uiText("场次承接"), dirty: !browsing && !!continuityScene, discard: () => setNotes({}),
    save: continuityScene ? () => saveContinuity(continuityScene, notes[continuityScene.id].trim()) : undefined,
    exitLabels: { title: uiText("放弃未保存的修改？"), cancel: uiText("继续编辑"), confirm: uiText("放弃修改"),
      description: uiText("切换前请确认承接说明。") },
  })
  const leaveNote = (id?: string, control?: string, conflict?: ReferenceTarget['item']) => {
    if (submitting) return
    const leave = () => {
      if (conflict) {
        setObject({ item: conflict, saved: true, trigger: document.getElementById('object-' + conflict.id) })
        return
      }
      if (object) closeObject()
      else closeNote()
      const resolving = control?.startsWith('resolve-')
      setTarget(resolving || control?.startsWith('view-object-') ? control : undefined)
      if (control) setReading(control.startsWith('notes-'))
      if (id) onScene(id, !!control, control)
      if (!progress && id && control === 'continuity-' + id) {
        const scene = draft.scenes.find(item => item.id === id)
        if (scene) continuity.open(scene)
      }
      if (!progress && control && !resolving) requestAnimationFrame(() => document.getElementById(control)?.focus())
    }
    transition(leave, () => requestAnimationFrame(() => noteField.current?.focus()))
  }
  const switchView = () => transition(() => {
    closeNote()
    setReading(!reading)
    document.getElementById('storyboard-scene-' + configured.id)?.scrollIntoView({ block: 'start' })
  })
  useLayoutEffect(() => {
    detailBack.current = object || sharedNotes || supplement !== undefined ? () => leaveNote() : undefined
    return () => { detailBack.current = undefined }
  })
  const evidence = progress && current && basis && <SceneEvidence key={basis.task_id} basis={basis} draft={draft}
    scene={current.scene} disabled={busy} configure={id => leaveNote(current.scene.id, id)} />
  const chooseScene = (id: string) => {
    if (progress || referencePanel) onScene(id)
    else if (id !== configured.id) leaveNote(id)
  }
  const saveScenes = async (scenes: DraftRead['scenes']) => {
    const toggled = new Set(scenes.filter((scene, i) => scene.selected !== draft.scenes[i].selected).map(scene => scene.id))
    const changed = scenes.filter((scene, i) => scene.predecessor_id !== draft.scenes[i].predecessor_id ||
      scene.shooting_strategy !== draft.scenes[i].shooting_strategy ||
      scene.continuity_text !== draft.scenes[i].continuity_text ||
      (scene.predecessor_id && scene.continuity_text && toggled.has(scene.predecessor_id)))
    if (!await confirmImpact(changed.map(item => item.id), { toggled, proposed: scenes })) return false
    return autosave(scenes, 'configure')
  }
  const saveContinuity = async (scene: DraftScene, text: string) => {
    if (!text || !await saveScenes(draft.scenes.map(item => item.id === scene.id ? { ...item, continuity_text: text } : item))) return false
    setNotes({})
    return true
  }
  const continuityEditor = (scene: DraftScene, previous: DraftScene, close?: () => void) => {
    if (scene.selected === false || draft.runs?.some(item => item.scene_id === scene.id) || (close && scene.continuity_text && previous.selected === false)) return null
    const prior = draft.runs?.find(run => run.scene_id === previous.id)
    const ending = prior?.descriptions?.[prior.descriptions.length - 1]
    return <ContinuityEditor scene={scene} previous={previous} prior={prior} focus={!!close}
      busy={busy || detailChanged || !!unknown || blockedScenes.includes(scene) && previous.selected !== false}
      onAccept={prior && ending && ending.length <= 2000 && !scene.continuity_text && authorized.includes(scene) ? () => {
        close?.()
        submit({ revision: draft.revision, request_id: crypto.randomUUID(), scene_id: scene.id, confirm_continuity: true,
          continuity: { scene_id: previous.id, task_id: prior.task_id, text: ending } })
      } : undefined}
      note={notes[scene.id] ?? scene.continuity_text ?? ''} onChange={text => setNotes({ ...notes, [scene.id]: text })}
      onInclude={async () => {
        if (await saveScenes(draft.scenes.map(item => item.id === previous.id ? { ...item, selected: true } : item))) {
          setNotes({})
          close?.()
        }
      }} onConfirm={async (text, saveOnly) => {
        if (saveOnly) {
          if (await saveContinuity(scene, text)) close?.()
        } else {
          const changed = scene.continuity_text !== text
          const accepted = await confirmImpact(changed ? [scene.id] : [], { loss: uiText("仅生成「{{scene}}」", { scene: scene.title }),
              title: uiText("核对承接与生成范围"), okText: uiText("确认生成"), details: <p>{text}</p>,
            })
          if (!accepted) return
          close?.()
          generate(scene.id, undefined, { scene_id: previous.id, task_id: prior?.task_id, text })
        }
      }} />
  }
  const continuity = useSceneContinuity(draft.scenes, busy || localChanged, saveScenes, draft.scenes, continuityEditor, transition)
  useLayoutEffect(() => {
    if (!target || target.startsWith('resolve-') || !destination.current || busy) return
    destination.current = undefined
    if (target === 'continuity-' + configured.id) {
      continuity.open(configured)
      return
    }
    requestAnimationFrame(() => {
      const fallback = (reading ? 'notes-' : 'references-') + configured.id
      const control = document.getElementById(target) ?? document.getElementById(fallback)
      control?.focus()
    })
  }, [busy, configured, continuity, destination, reading, target])
  const stop = (taskId: string | null) => void update(() => StudioChaptersService.stopChapterStoryboard({
    ...location, requestBody: { revision: draft.revision, task_id: taskId },
  }))
  const select = (checked: boolean, sceneId?: string) => {
    saveScenes(draft.scenes.map(scene => !sceneId || scene.id === sceneId ? { ...scene, selected: checked } : scene))
  }
  const deliver = async (confirmed?: DeliveryRequest) => {
    if (busy || !draft.runs) return
    setBusy(true)
    setError('')
    setDiscard(undefined)
    try {
      if (confirmed) return await onDeliver(confirmed)
      const request = { revision: draft.revision, task_ids: draft.runs.map(run => run.task_id),
        defer: true, canvas_id: draft.canvas_id }
      let objects: CrossSceneItem[] = []
      if (hasCandidateChanges(draft)) {
        const { data } = await StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId })
        if (!data || data.revision !== draft.revision) throw new Error(uiText("请刷新并核对最新对象候选"))
        objects = data.items.filter(row => {
          const batch = draft.candidate_edits?.[row.scene_id]
          return !row.adopted && batch?.task_id === row.task_id && candidateChanged(batch.items[row.candidate.id])
        })
      }
      if (objects.length || unsavedShots.length) {
        setDiscard({ objects, request: { ...request, discard_edits_version: temporary.inputs.version,
          discard_candidate_edits: [...new Set(objects.map(row => row.scene_id))] } })
      } else await onDeliver(request)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const [deferred, setDeferred] = useState<string>()
  const choices = run && opinions[run.task_id]?.question_id === run.question?.id ? opinions[run.task_id]?.decisions ?? {} : {}
  const reply = (card: { id: string; draft_revision: string }) => ({
    ...choices[card.id], question_id: card.id, draft_revision: card.draft_revision,
  })
  const answer = (run: SceneRun, action: StoryboardAnswer['action'], alternative?: number) => {
    const question = run.question
    if (!question) return
    void update(() => StudioChaptersService.answerChapterStoryboard({ ...location, taskId: run.task_id,
      requestBody: { action, alternative, question_id: question.id, draft_revision: question.draft_revision,
        opinion: action === 'opinion' ? opinions[run.task_id]?.text : null },
    }))
  }
  const generateLabel = !pending.length && joining.length ? uiText("加入生成队列（{{count}} 场）", { count: joining.length })
    : draft.canvas_id ? uiText("生成剩余分镜（{{count}} 场）", { count: starting.length })
      : uiText("生成分镜（{{count}} 场）", { count: starting.length })
  const referenceIssue = (scene: DraftScene) => {
    if (draft.expired_reference_ids?.includes(scene.id)) return '请更新失效的对象参考'
    const context = draft.contexts?.[scene.id]
    const review = draft.object_review_states?.[scene.id]
    if (context?.objects?.length || context?.skipped_objects || review === 'reviewed' || review === 'empty') return
    if (review === 'pending') return '请确认对象或跳过'
    const status = draft.object_task_statuses?.[scene.id]
    if (status === 'failed') return '对象提取失败'
    if (status === 'cancelled') return '对象提取已取消'
  }
  // 受阻汇总由服务端按生成范围判定。范围外只展示本场能修复的对象和模型问题。
  const issuesFor = (scene: DraftScene): Record<string, string> => {
    if (scene.selected !== false) return draft.scene_blockers?.[scene.id] ?? {}
    const issues: Record<string, string> = {}
    if (draft.video_model_issues?.[scene.id]) issues.model = '模型不可用'
    const reference = referenceIssue(scene)
    if (reference) issues.references = reference
    return issues
  }
  const issueLabel = (scene: DraftScene) => {
    const kinds = Object.keys(issuesFor(scene))
    if (!kinds.length) return ''
    if (kinds.length > 1) return uiText("{{count}} 项待处理", { count: kinds.length })
    if (kinds[0] === 'ambiguity') return uiText("请先确定本场指代")
    if (kinds[0] === 'model') return uiText("模型不可用")
    if (kinds[0] === 'continuity') return uiText("请补充承接说明")
    if (kinds[0] === 'predecessor') return uiText("前场受阻")
    return uiText(referenceIssue(scene) ?? "提取中")
  }
  // 草稿只列出失效场次。仅多项关联时额外核对一次项目主图，避免重提候选覆盖已采用参考。
  const ambiguous = draft.expired_reference_ids?.find(id =>
    (draft.contexts?.[id]?.objects?.filter(item => item.asset_id).length ?? 0) > 1)
  const [images, setImages] = useState<AssetSummary[]>()
  useEffect(() => {
    setImages(undefined)
    if (!ambiguous) return
    const request = StudioChaptersService.storyboardObjectOptions({ projectId, chapterId, draftId, sceneId: ambiguous })
    void request.then(({ data }) => setImages(data?.assets ?? []))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draftId, draft.revision, ambiguous])
  const blockers = (label: string, primary = false, scenes = blockedScenes, compact = false, heading = false) => {
    const entries = scenes.flatMap(scene => Object.entries(issuesFor(scene)).map(([kind, reason]) => {
      const previous = kind === 'predecessor' && draft.scenes.find(item => item.id === scene.predecessor_id)
      const target = previous || scene
      const control = previous ? 'storyboard-scene' : kind === 'model' ? 'resolve-model' : kind === 'references' ? 'context' : kind
      const key = scene.id + '-' + kind
      const description = scene.title + ' · ' + (previous ? uiText("请先核对「{{scene}}」", { scene: previous.title }) : uiText(reason))
      if (kind === 'references' && draft.expired_reference_ids?.includes(scene.id)) {
        const linked = draft.contexts?.[scene.id]?.objects?.filter(item => item.asset_id) ?? []
        const expired = linked.filter(item => linked.length === 1 || images &&
          images.find(asset => asset.kind === item.kind && asset.id === item.asset_id)?.main_image_file_id !== item.image_file_id)
        const children = expired.map(item => ({
          key: key + '-' + item.id, label: item.name, onClick: () => leaveNote(scene.id, 'view-object-' + item.id),
        }))
        if (children.length === 1) return { key, label: description, onClick: children[0].onClick }
        if (children.length) return { key, label: description, children }
      }
      if (kind === 'references' && !draft.expired_reference_ids?.includes(scene.id)) {
        const retry = ['failed', 'cancelled'].includes(draft.object_task_statuses?.[scene.id] ?? '')
        const pending = draft.object_review_states?.[scene.id] === 'pending'
        const children = [
          { key: key + '-view', label: uiText(pending ? "查看候选" : "对象参考"), onClick: () => leaveNote(scene.id, 'references-' + scene.id) },
          ...(!browsing && retry ? [{ key: key + '-retry', label: uiText("重试提取"), disabled: toolsBlocked, onClick: () => leaveNote(scene.id, 'resolve-retry-' + scene.id) }] : []),
          ...(!browsing ? [{ key: key + '-skip', label: uiText("跳过对象参考"), onClick: () => leaveNote(scene.id, 'resolve-skip-' + scene.id) }] : []),
        ]
        return { key, label: description, children }
      }
      return { key, label: description, onClick: () => leaveNote(target.id, control + '-' + target.id) }
    }))
    const only = entries.length === 1 ? entries[0] : undefined
    const button = <Button className={heading ? 'storyboard-heading-warning' : undefined} icon={heading ? <WarningOutlined /> : undefined}
      size={primary ? "middle" : "small"} type={primary ? "primary" : "link"} disabled={!entries.length} aria-label={label}
      onClick={only?.onClick}>
      {compact ? <WarningOutlined /> : label}
    </Button>
    if (!entries.length || only?.onClick) return button
    return <Dropdown trigger={['click']} menu={{
      'aria-label': label, className: 'storyboard-blockers', triggerSubMenuAction: 'click', items: only?.children ?? entries,
    }}>{button}</Dropdown>
  }
  const group = (label: string, scenes: DraftScene[], reason?: (scene: DraftScene) => string, name = label) =>
    <Dropdown trigger={['click']} disabled={!scenes.length} menu={{
      'aria-label': name, items: scenes.map(scene => ({ key: scene.id, label: reason ? scene.title + ' · ' + reason(scene) : scene.title })),
      onClick: ({ key }) => chooseScene(key),
    }}>
      <Button size="small" type="link" disabled={!scenes.length} aria-label={name}>{label}</Button>
    </Dropdown>
  const extractScene = (sceneId: string) => {
    const { message } = loss([sceneId], true)
    const start = () => update(async () => {
      await StudioChaptersService.extractStoryboardObjects({ ...location, sceneId, requestId: crypto.randomUUID(),
        discardCandidateRevision: message ? draft.revision : undefined })
      return StudioChaptersService.storyboardDraft(location)
    })
    if (!message) return void start()
    Modal.confirm({ title: uiText("更新对象"), content: message, okText: uiText("确认提取"),
      cancelText: uiText("取消"), onOk: start })
  }
  const cancelExtraction = (taskId: string) => update(async () => {
    const { data } = await FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({ taskId, requestBody: {} })
    if (data?.cancel_requested) setCancelState({ task: taskId, requested: true })
    return StudioChaptersService.storyboardDraft(location)
  })
  const addObject = (trigger: HTMLElement | null) => setObject({
    adding: true, saved: false, trigger,
    item: { id: crypto.randomUUID(), kind: 'character', name: '', description: '', excerpt: '', span: null },
  })
  const confirmDeletion = useStoryboardObjectDeletion(projectId, chapterId, draft, onUpdate)
  const removeObject = async (item: CrossSceneItem) => {
    const submit = await confirmDeletion(item)
    if (submit) await update(submit)
  }
  const clearReferences = async (scene: DraftScene, action: 'discard' | 'skip', task?: string) => {
    const count = action === 'skip' ? draft.contexts?.[scene.id]?.objects?.length ?? 0 : 0
    const { message } = loss([scene.id])
    const warning = [message, count && uiText("将清除本场已确认的 {{count}} 个对象及其参考。本场和依赖它的后场需要重新生成。", { count })]
      .filter(Boolean).join(' ')
    if (!await confirmImpact(count ? [scene.id] : [], { loss: warning,
      title: uiText(action === 'skip' ? "跳过本场对象参考" : "放弃剩余候选"),
      okText: uiText(action === 'skip' ? "确认跳过" : "确认放弃"),
    })) return
    await update(() => StudioChaptersService.saveStoryboardContext({ ...location, requestBody: {
      scope: 'references', revision: draft.revision, scene_id: scene.id, object_action: action, object_task: task,
    } }))
  }
  // 保存解释后按最新草稿重新检查目标，避免沿用确认前的任务或修订。
  const resolveIssue = (key: string) => {
    destination.current = undefined
    setTarget(undefined)
    const issues = issuesFor(configured)
    if (key === 'resolve-model-' + configured.id && issues.model) {
      if (browsing) document.getElementById('capability-' + configured.id)?.focus()
      else if (!busy) setModelTarget(configured)
    }
    if (!issues.references || busy || browsing) return
    if (key === 'resolve-skip-' + configured.id) void clearReferences(configured, 'skip')
    if (key === 'resolve-retry-' + configured.id && ['failed', 'cancelled'].includes(draft.object_task_statuses?.[configured.id] ?? '')) {
      extractScene(configured.id)
    }
  }
  useLayoutEffect(() => {
    if (!progress && !submitting && target?.startsWith('resolve-')) resolveIssue(target)
  })
  const adopt = async (scene: DraftScene, rows: CrossSceneItem[], batch = false) => {
    if (!rows.length || !await confirmImpact([scene.id])) return false
    const confirmed = await update(() => confirmCandidates(projectId, chapterId, draft, rows, onUpdate))
    if (confirmed && !batch) addedCard.current = rows[0].candidate.id
    return !!confirmed
  }
  const submission =
    <div className="storyboard-submission">
      <strong>{uiText("本次新增授权 {{count}} 场", { count: starting.length })}
        {!!blockedScenes.length && ' · ' + uiText("受阻 {{count}} 场不授权", { count: blockedScenes.length })}</strong>
      <div>{uiText("立即生成（{{count}} 场）", { count: pending.length })} · {pending.map(scene => scene.title).join('、') || uiText("无")}</div>
      {!!joining.length && <div>{uiText("授权等待（{{count}} 场）", { count: joining.length })} · {joining.map(scene => scene.title).join('、')}</div>}
      {!!authorized.length && <div>{uiText("已授权等待（{{count}} 场）", { count: authorized.length })} · {authorized.map(scene => scene.title).join('、')}</div>}
      {!!blockedScenes.length && <>
        <div>{uiText("暂不生成（{{count}} 场）", { count: blockedScenes.length })} · {blockedScenes.map(scene => scene.title).join('、')}</div>
        <small>{uiText("补齐后请再次发起")}</small>
      </>}
    </div>
  const organization = <>
    {clueStatus === 'failed' && <BudgetRetry clue key={clueTask} taskId={clueTask} disabled={toolsBlocked || busy || browsing}
      onRetry={() => void update(xStoryboardModel => StudioChaptersService.retryStoryboardObjectOrganization({ xStoryboardModel,
        ...location, taskId: clueTask,
      }))} />}
    {clueStatus === 'running' && <small role="status">{uiText("分析章节线索")}</small>}
    {!!extractions && <small role="status">{uiText("提取中 {{count}} 场", { count: extractions })}</small>}
    {organizing && <>
      <small role="status"><LoadingOutlined /> {uiText("核对对象身份")}</small>
      <Button size="small" disabled={busy || browsing || (cancelState?.task === organizing && cancelState.requested)}
        onClick={() => void cancelExtraction(organizing)}>{uiText("取消整理")}</Button>
    </>}
    {cancelledOrganization && <small role="status">{uiText("整理已取消")}</small>}
    {completion && <small role="status">{completion}</small>}
    {failedOrganization && <BudgetRetry key={failedOrganization} taskId={failedOrganization}
      disabled={toolsBlocked || busy || browsing || !!organizing} onRetry={additionalRequests => void update(xStoryboardModel =>
        StudioChaptersService.retryStoryboardObjectOrganization({ xStoryboardModel, ...location, additionalRequests, taskId: failedOrganization }))} />}
  </>
  if (cross && !progress) return <WorkspaceLayout className="storyboard-generation" aria-label={uiText("全场对象管理")}>
    {actions && createPortal(organization, actions)}
    <CrossSceneObjects focusId={focusId}
      onAdd={draft.object_task_statuses?.[configured.id] === 'succeeded' ? () => {
        addObject(null)
        onScene(configured.id, true)
      } : undefined}
      onReturn={() => onScene(configured.id, true)} onScene={(scene, member) => onScene(scene, true, undefined, member)} blocked={busy} browsing={browsing} retain={retain} projectId={projectId} chapterId={chapterId} draft={draft} onUpdate={onUpdate}
      actions={actions} />
  </WorkspaceLayout>
  return <WorkspaceLayout className="storyboard-generation">
    {actions && createPortal(<>
      {progress && <StoryboardSecondary actions={[
          ...(nextTodo && starting.length ? [{ label: generateLabel, disabled: toolsBlocked || busy || localChanged || !!unknown, onClick: () => generate() }] : []),
          ...(authorized.length
            ? [{ label: uiText("停止后续生成"), disabled: busy, onClick: () => stop(null) }] : []),
        ]} />}
      {!!unstarted.length && <Popover trigger="click" onOpenChange={setDetailsOpen} placement="bottomRight" content={submission}>
        <Button type="link">{uiText("查看生成明细")}</Button>
      </Popover>}
      {unknown ? <Button type="primary" disabled={busy} title={uiText("发起结果未知，请核实原请求")}
        onClick={() => submit(unknown)}>{uiText("核实发起结果")}</Button>
        : progress && nextTodo
        ? <Button type="primary" onClick={() => onScene(nextTodo.scene.id)}>{uiText("处理待办（{{count}}）", { count: todoCount })}</Button>
        : !starting.length && blockedScenes.length
        ? blockers(uiText("处理受阻（{{count}} 场）", { count: blockedScenes.length }), true)
        : (!draft.canvas_id || starting.length > 0 || !selected.length) &&
          <Popover trigger={['hover', 'focus']} placement="bottomRight" content={detailsOpen ? null : submission}>
            <Button aria-label={generateLabel} disabled={toolsBlocked || busy || localChanged || !!unknown || !starting.length}
              type="primary" loading={submitting} onClick={() => generate()}>
              {generateLabel}
            </Button>
          </Popover>}
      {progress && !nextTodo && !starting.length && !blockedScenes.length && completed < selected.length &&
        <span role="status">{uiText("分镜生成进度 {{done}}/{{total}}", { done: completed, total: selected.length })}</span>}
      {!unknown && progress && !!selected.length && completed === selected.length && ready && <Space wrap>
        {ready && !retrySave && !draft.delivering && <span role="status">{uiText("待创建画布")}</span>}
        <Button type="primary" aria-label={retrySave ? uiText("重试创建") : uiText("创建画布")}
          loading={submitting || draft.delivering} disabled={busy || localChanged || !ready}
          onClick={() => void deliver()}>
          {retrySave ? uiText("重试创建") : uiText("创建画布")}
        </Button>
      </Space>}
    </>, actions)}
    <Modal open={!!discard} title={hasObjects ? uiText("尚未确认的修改") : uiText("尚未应用的镜头描述")}
      cancelText={uiText("返回处理")} okText={hasObjects ? uiText("放弃未确认修改并创建画布") : uiText("放弃这些修改并创建画布")}
      okButtonProps={{ disabled: busy || !ready, danger: true }} onOk={() => void deliver(discard?.request)}
      onCancel={() => {
        setDiscard(undefined)
        const first = discard?.objects[0]
        if (first) onContext(first.scene_id, first.candidate.id)
        else if (unsavedShots[0]) onScene(unsavedShots[0].scene, !!draft.unselected_edits?.[unsavedShots[0].scene])
      }}>
      {hasObjects && <p>{uiText("创建画布将结束整份草稿，放弃下列修改。选择场次或对象可返回处理。")}</p>}
      {discard?.objects.map(row => {
        const edit = draft.candidate_edits?.[row.scene_id]?.items[row.candidate.id]
        const fields = [edit?.story_id && uiText("所属分组"), edit?.appearance_id && uiText("形象"), edit?.reference_changed && uiText("参考图"),
          typeof edit?.name === 'string' && uiText("本场名称"), typeof edit?.description === 'string' && uiText("描述")]
        return <div key={row.scene_id + ':' + row.candidate.id}>
          <Button type="link" onClick={() => { setDiscard(undefined); onCross(row.scene_id, row.candidate.id) }}>
            {draft.scenes.find(scene => scene.id === row.scene_id)?.title} · {edit?.name ?? row.candidate.name}
          </Button>
          <small>{fields.filter(Boolean).join(' · ')}</small>
        </div>
      })}
      {!!Object.keys(draft.unselected_edits ?? {}).length && <p>{uiText("未勾选场次仍有修改，重新勾选后可继续处理。")}</p>}
      {unsavedShots.map(item => <div key={item.scene + ':' + item.number}>
        <Button type="link" onClick={() => { setDiscard(undefined); onScene(item.scene, !!draft.unselected_edits?.[item.scene]) }}>
          {draft.scenes.find(scene => scene.id === item.scene)?.title} · {item.number ? uiText("镜头") + ' ' + item.number : uiText("未发送意见")}
        </Button>
      </div>)}
    </Modal>
    {modelTarget && !browsing && <StoryboardVideoModelDialog scene={modelTarget === 'batch' ? undefined : modelTarget} draft={draft} chapterId={chapterId} projectId={projectId}
      onSaved={onUpdate} onClose={() => setModelTarget(undefined)} />}
    <div className="storyboard-progress">
    <div className="storyboard-sidebar">
      {progress ? <><Space wrap>{summary}
        {!!blockedScenes.length && blockers(uiText("受阻") + ' ' + blockedScenes.length)}
      </Space>{navigation}</> :
        <StoryboardRange saveScenes={saveScenes} projectId={projectId} chapterId={chapterId} cross={() => transition(() => {
          lastCard.current = undefined
          setObject(undefined)
          setObjectChanged(false)
          closeNote()
          onCross(configured.id)
        })} continuity={continuity} warning={scene => issueLabel(scene) &&
          blockers(uiText("受阻") + ' · ' + scene.title, false, [scene], true)} changeModel={setModelTarget} draft={draft} extract={extract} current={configured} busy={busy || localChanged} choose={chooseScene} select={select}
          summary={<div className="storyboard-range-summary">
            {group(uiText("已选") + ' ' + selected.length + '/' + draft.scenes.length, selected)}
            {group(uiText("立即") + ' ' + pending.length, pending, undefined, uiText("立即生成") + ' ' + pending.length)}
            {group(uiText("等待") + ' ' + waiting.length, waiting,
              scene => uiText("等待{{scene}}", { scene: selected.find(item => item.id === scene.predecessor_id)!.title })
                + ' · ' + (authorized.includes(scene) ? uiText("已授权") : uiText("本次新增")), uiText("等待承接") + ' ' + waiting.length)}
            {blockers(uiText("受阻") + ' ' + blockedScenes.length)}
          </div>}>
          <StoryboardBatchActions error={error} draft={draft} busy={busy || localChanged} extract={extract}
            changeModel={() => setModelTarget('batch')} />
        </StoryboardRange>}
    </div>
    {referencePanel}
    {object && <WorkspaceScrollPanel>
      <StoryboardObjectDetail readingPositions={readingPositions.current} key={object.item.id} locateConflict={item => leaveNote(undefined, undefined, item)} target={object} draft={draft} scene={configured} projectId={projectId} chapterId={chapterId}
        busy={busy || !!object.previewOnly} retain={browsing ? retain : undefined} setBusy={setBusy} onDirty={setObjectChanged} back={closeObject} onStaged={onUpdate}
        onAutosaved={data => {
          const item = data.contexts?.[configured.id]?.objects?.find(row => row.id === object.item.id)
          if (item) setObject({ ...object, item })
          onUpdate(data)
        }}
        onSaved={data => {
          if (object.adding) {
            const previous = new Set(draft.contexts?.[configured.id]?.objects?.map(item => item.id))
            addedCard.current = data.contexts?.[configured.id]?.objects?.find(item => !previous.has(item.id))?.id
          }
          onUpdate(data)
          closeObject()
        }} />
    </WorkspaceScrollPanel>}
    <WorkspaceScrollPanel hidden={!!referencePanel || !!object} key={progress ? current?.scene.id : configured.id}>
      {!selected.length && <Alert type="info" message={uiText("请选择至少一个场次")} />}
      {!progress && hasCandidateChanges(draft) && <span role="status">{uiText("有未采用修改")}</span>}
      {progress && !!draft.expired_reference_ids?.length && <Alert type="error"
        message={uiText("项目参考已失效，请更新对象参考")} action={<Space wrap>
          {selected.filter(scene => draft.expired_reference_ids?.includes(scene.id)).map(scene =>
            <Button key={scene.id} id={'update-reference-' + scene.id} disabled={busy}
              onClick={event => onContext(scene.id, undefined, event.currentTarget.id)}>
              {uiText("更新「{{scene}}」的对象参考", { scene: scene.title })}
            </Button>)}
        </Space>} />}
      {error && !unknown && <Alert type="error" message={error} action={<Button onClick={() => void update(() => StudioChaptersService.storyboardDraft(location))}>{uiText("刷新")}</Button>} />}
      {draft.scenes.map((scene, index) => {
        if (scene !== (progress ? current?.scene : configured)) return null
        const context = draft.contexts?.[scene.id]
        const taskId = draft.object_task_ids?.[scene.id]
        const extraction = draft.object_task_statuses?.[scene.id]
        const extracting = extraction === 'queued' || extraction === 'running'
        const checking = extraction === 'running' && taskId !== cancelState?.task
        const cancelling = extracting && cancelState?.task === taskId && cancelState?.requested
        const extractionLabel = cancelling ? "取消中" : extraction === 'queued' ? "排队中" : extraction === 'running'
          ? draft.object_review_states?.[scene.id] ? "重新提取中" : "提取中"
          : extraction === 'failed' ? "重试提取" : taskId ? "重新提取" : "提取对象"
        const shared = appliedNotes(draft.shooting_notes ?? [], scene, draft)
        const options = draft.production_suggestions?.[scene.id] ?? []
        const linked = Object.values(draft.contexts ?? {}).flatMap(row => row.objects ?? [])
        const previous = draft.scenes.find(item => item.id === scene.predecessor_id)
        const warning = issueLabel(scene)
        return <section className="storyboard-scene-overview" key={scene.id} id={"storyboard-scene-" + scene.id} tabIndex={-1}>
          {progress ? <header>
            <h3>{scene.title}</h3>
            {draft.scenes.length > 1 && pending.includes(scene) &&
              <Button disabled={toolsBlocked || !!unknown || busy || localChanged} onClick={() => generate(scene.id)}>{uiText("生成本场分镜")}</Button>}
          </header> : <header className="storyboard-scene-tools" role="toolbar" aria-label={uiText("本场操作")}>
            <div className="storyboard-scene-name">
              <Tooltip title={scene.title} trigger={['hover', 'focus', 'click']}>
                <h3 tabIndex={0}><span>{index + 1}</span><span>{scene.title}</span></h3>
              </Tooltip>
              {warning && blockers(warning, false, [scene], false, true)}
            </div>
            <section aria-label={uiText("目标视频模型")}>
              <Button id={'model-' + scene.id} aria-label={uiText("更换模型")} disabled={busy || localChanged}
                onClick={() => setModelTarget(scene)}>
                <span>{context?.model_name || uiText("仅生成分镜设计")}</span>
              </Button>
              <Popover trigger={['click', 'hover', 'focus']} title={context?.model_name || uiText("仅生成分镜设计")} content={<>
                <small>{context?.individual_model ? uiText("单独设置") : context?.batch_model ? uiText("批量设置") : uiText("初始预选")}</small>
                <VideoModelInfo model={context?.model_id} />
              </>}>
                <span><Button type="text" id={'capability-' + scene.id} aria-label={uiText("更多能力")} icon={<InfoCircleOutlined />} /></span>
              </Popover>
            </section>
            <Button className="storyboard-scene-toggle" aria-label={uiText(reading ? "返回对象" : "原文与解释")}
              icon={reading ? <ArrowLeftOutlined /> : <ReadOutlined />} onClick={switchView} disabled={busy && !browsing}>
              {uiText(reading ? "返回对象" : "原文与解释")}
            </Button>
            {pending.includes(scene) && <>
              <Button className="storyboard-scene-generate" disabled={toolsBlocked || !!unknown || busy || localChanged}
                onClick={() => generate(scene.id)}>{uiText("生成本场分镜")}</Button>
              <StoryboardMenu menu={{ items: [
                { key: 'generate', label: uiText("生成本场分镜"), disabled: toolsBlocked || !!unknown || busy || localChanged, onClick: () => generate(scene.id) },
              ] }}>
                <Button className="storyboard-scene-more" aria-label={uiText("本场操作")} icon={<MoreOutlined />} />
              </StoryboardMenu>
            </>}
          </header>}
          <StoryboardAmbiguity chapterId={chapterId} draft={draft} scene={scene} disabled={busy || browsing}
            save={async (question_id, decision) => {
              setBusy(true)
              setError('')
              try {
                const { data } = await StudioChaptersService.saveStoryboardContext({
                  ...location, requestBody: { revision: draft.revision, scene_id: scene.id,
                    scope: 'decision', question_id, decision, expected_impact: {} },
                })
                if (data) onUpdate(data)
              } catch (cause) { setError(apiErrorMessage(cause)) }
              finally { setBusy(false) }
            }} />
          {progress && draft.video_model_issues?.[scene.id] === 'missing' && <Alert type="error"
            message={uiText("视频模型「{{model}}」已删除或类别已变更，请重新选择或仅生成分镜设计", { model: context?.model_name })} />}
          {progress && run?.review_status === 'passed' && draft.video_model_issues?.[scene.id] === 'unavailable' &&
            <Alert type="warning" message={uiText("视频模型「{{model}}」不可用，已完成的分镜可保留，生成视频前请更换模型。", { model: context?.model_name })} />}
          {draft.stale_scene_ids?.includes(scene.id) && <>
            <Alert type="warning" message={uiText("依据已变化，请重新生成")} />
            {!!draft.comparison_shots?.[scene.id]?.length && <details>
              <summary>{uiText("旧镜头 · 仅供对照")}</summary>
              {draft.comparison_shots[scene.id].map((text, i) => <p key={i}>{i + 1} · {text}</p>)}
            </details>}
          </>}
          {!run && evidence && <>{evidence}<h4>{uiText("当前配置")}</h4></>}
          {(!progress || !run) && <>
            {progress && <div className="storyboard-scene-settings">
              {progress && <section aria-label={uiText("目标视频模型")}>
                <h4>{uiText("目标视频模型")}</h4>
                <Space wrap>
                  <span>{context?.model_name || uiText("仅生成分镜设计")}</span>
                  <small>{context?.individual_model ? uiText("单独设置") : context?.batch_model ? uiText("批量设置") : uiText("初始预选")}</small>
                </Space>
                <VideoModelInfo compact model={context?.model_id} />
              </section>}
              {index > 0 && previous && scene.selected !== false && <section>
                <h4>{uiText("场次承接")}</h4>
                {continuityScene === scene && <p role="status">{uiText("切换前请确认承接说明。")}</p>}
                {continuityEditor(scene, previous)}
                {blocker && <Button style={{ maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere', height: 'auto' }} onClick={() => onScene(blocker.scene.id)}>
                  {uiText("前往「{{scene}}」处理{{status}}", { scene: blocker.scene.title, status: blocker.status })}
                </Button>}
              </section>}
            </div>}
            {progress && <>
            <section>
              <h4>{uiText("场次原文")}</h4>
              <CanvasTextPreview lines={3} label={uiText("场次原文")} text={Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')} />
            </section>
            <section>
              <h4>{uiText("拍摄解释")}</h4>
              {shared.map(note => <div key={note.id}>
                <small>{note.scene_ids ? uiText("指定场次") : note.scope ? uiText("选段") : uiText("全章")} · {note.choice === 'delegate' ? uiText("交由生成设计") : uiText("采用解释")}</small>
                <CanvasTextPreview lines={2} label={uiText("拍摄解释")} text={note.text} />
                {note.implementation && <CanvasTextPreview lines={2} label={uiText("方案实现")} text={note.implementation} />}
              </div>)}
              {!shared.length && <div>{uiText("未指定")}</div>}
              <small>{uiText("本场补充")}</small>
              {context?.note && <CanvasTextPreview lines={2} label={uiText("本场补充")} text={context.note} />}
            </section>
            </>}
            {!progress && reading && <StoryboardReading chapterScene={chapterScene} initialNotes={!!target} draft={draft} scene={scene} full={fullSource} setFull={setFullSource}
              editId={editingNote} value={updatedNote} onEdit={openNote} disabled={busy || supplement !== undefined}
              error={noteError} save={saveNote} cancel={closeNote} field={noteField}
              change={value => setSharedNotes(sharedNotes?.flatMap(item => item.id !== editingNote ? [item] : value ? [value] : []))}
              suggestions={sharedNotes && !editingNote && report.analysis ? locate =>
                <>
                  <Space wrap role="toolbar" aria-label={uiText("建议操作")}>
                    <Button autoFocus disabled={submitting} onClick={() => leaveNote()}>{uiText("返回解释")}</Button>
                    <span>{uiText("{{count}} 条建议", { count: pendingSuggestions(report.analysis!, sharedNotes).length })}</span>
                    <Button type="primary" aria-label={uiText("保存修改")} loading={submitting}
                      disabled={busy || !noteChanged} onClick={() => void saveNote()}>{uiText("保存修改")}</Button>
                  </Space>
                  {noteError && <Alert type="error" message={noteError} />}
                  <div role="region" aria-label={uiText("管理解释")}>
                    <fieldset disabled={busy && !browsing} style={{ border: 0, margin: 0, padding: '12px 0', minWidth: 0 }}>
                      <StoryboardNotes readOnly={browsing} analysis={report.analysis!} draft={draft} notes={sharedNotes} locate={locate}
                        onChange={setSharedNotes} dirty={noteChanged} saveBatch={saveNote} />
                    </fieldset>
                  </div>
                </> : undefined}
              actions={<>
                {!!draft.source_notes?.length && <StoryboardNoteExtraction key={draft.revision} draft={draft} projectId={projectId}
                  chapterId={chapterId} disabled={busy || browsing || supplement !== undefined || !!editingNote}
                  save={saveNote} saveError={noteError} />}
                <Button loading={report.busy} disabled={busy || supplement !== undefined || !!editingNote}
                  onClick={() => void report.analyze()}>{report.analysis?.report ? uiText("重新分析") : uiText("智能分析")}</Button>
                {report.analysis?.report && <Button type="link" aria-label={uiText("查看建议")} ref={manageTrigger} disabled={(busy && !browsing) || supplement !== undefined || !!editingNote}
                  onClick={() => { noteRevision.current = draft.revision; setSharedNotes(draft.shooting_notes ?? []) }}>{uiText("查看建议")} ({pendingSuggestions(report.analysis, draft.shooting_notes ?? []).length})</Button>}
                {report.error && <Alert type="error" message={report.error} />}
              </>}>
              {target?.startsWith('edit-note-') && !shared.some(note => 'edit-note-' + note.id === target) &&
                <Alert type="info" message={uiText("该解释已不在本场，请核对当前拍摄解释")} />}
              <small>{uiText("本场补充")}</small>
              {supplement === undefined ? <>
                {context?.note && <CanvasTextPreview lines={2} label={uiText("本场补充")} text={context.note} />}
                <Button id={'supplement-' + scene.id} ref={noteTrigger} type="link" disabled={busy || !!editingNote} onClick={() => {
                  noteRevision.current = draft.revision
                  setSupplement(context?.note ?? '')
                }}>
                  {uiText("编辑本场补充")}
                </Button>
              </> : <>
                <Input.TextArea autoFocus onFocus={event => { noteField.current = event.target }} aria-label={uiText("本场补充")} rows={3} maxLength={10000}
                  disabled={busy} value={supplement} onChange={event => setSupplement(event.target.value)} />
                {noteError && <Alert type="error" message={noteError} />}
                {noteChanged && <p>{uiText("请先保存或取消本场补充，再发起生成。")}</p>}
                <Space wrap>
                  <Button aria-label={uiText("取消本场补充")} disabled={submitting} onClick={closeNote}>{uiText("取消")}</Button>
                  <Button type="primary" aria-label={uiText("保存本场补充")} disabled={busy} loading={submitting} onClick={() => void saveNote()}>
                    {uiText("保存本场补充")}
                  </Button>
                </Space>
              </>}
            </StoryboardReading>}
            {(progress || !reading) && <section>
              {!progress && !browsing && !extracting && <ObjectPreparationScope draft={draft} scenes={[scene]} />}
              {!progress && !browsing && !!options.length && <>
                <Button type="link" disabled={toolsBlocked || busy || extracting || supplement !== undefined}
                  onClick={() => setSuggestions([])}>{uiText("制作对象建议")}</Button>
                {suggestions && <Modal open title={uiText("制作对象建议")} cancelText={uiText("取消")}
                  okText={uiText("准备所选对象")} okButtonProps={{ disabled: !suggestions.length || busy }}
                  onCancel={() => setSuggestions(undefined)} onOk={() => {
                    setSuggestions(undefined)
                    void extract([scene.id], suggestions)
                  }}>
                  <p>{uiText("仅勾选需要独立制作的对象。参与事件不代表实际出镜。")}</p>
                  <p>{uiText("只准备勾选对象，不补分析跨场线索。")}</p>
                  {draft.object_review_states?.[scene.id] === 'pending' && <Alert type="warning"
                    message={loss([scene.id], true).message || uiText("准备后将替换本场待确认候选")} />}
                  <Space direction="vertical" style={{ maxHeight: '50dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
                    {options.map(item => {
                      const member = item.identity_id && linked.find(row => row.source_identity_id === item.identity_id)
                      return <Checkbox key={item.id} checked={suggestions.includes(item.id)}
                        onChange={event => setSuggestions(event.target.checked
                          ? [...suggestions, item.id] : suggestions.filter(id => id !== item.id))}>
                        {item.name} · {uiText(item.role)} · 「{item.excerpt}」
                        {member && <> · {uiText("可复用")} {draft.story_names?.[member.story_id || member.id] || member.name}</>}
                      </Checkbox>
                    })}
                  </Space>
                </Modal>}
              </>}
              <StoryboardReferences onReturn={() => setTarget(undefined)} locate={target?.startsWith('view-object-') ? target.slice('view-object-'.length) : undefined}
                projectId={projectId} chapterId={chapterId} focusId={focusId} lastCard={lastCard} addedCard={addedCard}
                draft={draft} sceneId={scene.id} browsing={browsing} disabled={busy || supplement !== undefined}
                onUpdate={onUpdate} setBusy={setBusy}
                skip={progress ? undefined : () => void clearReferences(scene, 'skip')}
                adopt={progress ? undefined : (rows, batch) => adopt(scene, rows, batch)}
                edit={target => progress ? onContext(scene.id, target.item.id)
                  : target.review?.match_ids?.length ? onCross(scene.id, target.item.id) : setObject(target)}
                remove={progress ? undefined : removeObject}
                tools={(compactObjects, candidateTask) => <>
                  {!progress && organization}
                  {!progress && (taskId && extracting ? <StoryboardMenu menu={{ items: [
                    { key: 'cancel', label: uiText("取消提取"), onClick: () => void cancelExtraction(taskId) },
                  ] }}>
                    <Button className="storyboard-extract" disabled={busy || checking || cancelling} icon={<LoadingOutlined />}
                      aria-label={uiText(extractionLabel)}>{uiText(extractionLabel)}</Button>
                  </StoryboardMenu> : <Button className="storyboard-extract" disabled={toolsBlocked || busy}
                    onClick={() => extractScene(scene.id)}>{uiText(extractionLabel)}</Button>)}
                  {!progress && compactObjects !== 'narrow' && <Button disabled={busy || supplement !== undefined}
                    onClick={event => addObject(event.currentTarget)}>{uiText("添加对象")}</Button>}
                  {progress && <Button disabled={busy || supplement !== undefined} id={'context-' + scene.id}
                    onClick={() => onContext(scene.id)}>{uiText("核对身份与参考")}</Button>}
                  {!progress && <StoryboardMenu menu={{ items: [
                    ...(compactObjects === 'narrow' ? [{ key: 'add', label: uiText("添加对象"), disabled: busy || supplement !== undefined,
                      onClick: () => addObject(document.getElementById('context-' + scene.id)) }] : []),
                    { key: 'references', disabled: browsing, label: uiText("核对身份与参考"), onClick: () => onContext(scene.id) },
                    ...(!browsing && context?.rejected_objects && Object.keys(context.rejected_objects).length ? [{
                      key: 'rediscover', label: uiText("允许重新识别本场已删除对象"), disabled: extracting,
                      onClick: () => Modal.confirm({ title: uiText("允许重新识别本场已删除对象"),
                        content: uiText("下次提取可再次识别：{{names}}", { names: Object.values(context.rejected_objects ?? {}).join('、') }),
                        okText: uiText("允许重新识别"), cancelText: uiText("取消"),
                        onOk: () => update(() => StudioChaptersService.saveStoryboardContext({ ...location, requestBody: {
                          scope: 'allow_rediscovery', revision: draft.revision, scene_id: scene.id,
                        } })),
                      }),
                    }] : []),
                    ...(candidateTask || !context?.skipped_objects ? [{ type: 'divider' as const }] : []),
                    ...(!browsing && candidateTask ? [{ key: 'discard', label: uiText("放弃剩余候选"), disabled: extracting,
                      title: extracting ? uiText("正在重新提取，上一批候选暂时只读") : undefined,
                      onClick: () => void clearReferences(scene, 'discard', candidateTask) }] : []),
                    ...(!browsing && (!context?.skipped_objects || candidateTask) ? [{ key: 'skip', label: uiText("跳过对象参考"),
                      onClick: () => void clearReferences(scene, 'skip') }] : []),
                  ] }}>
                    <Button id={'context-' + scene.id} disabled={busy && !(browsing && compactObjects)}
                      icon={<MoreOutlined />} aria-label={uiText("更多操作")} />
                  </StoryboardMenu>}
                </>} />
              {progress && draft.object_review_states?.[scene.id] === 'empty' && !context?.objects?.length &&
                draft.object_task_statuses?.[scene.id] === 'succeeded' && <Space wrap>
                <span>{uiText("未识别到对象，可直接生成分镜")}</span>
              </Space>}
            </section>}
          </>}
      </section>})}
      {progress && <>
        {run && <section key={run.task_id} id={"storyboard-run-" + run.scene_id} tabIndex={-1}>
          <SceneRecord run={run} status={current.status} deliverable={!!ready && completed === selected.length} />
          {['running', 'queued'].includes(run.status) &&
            <Button disabled={busy || run.cancel_requested} onClick={() => stop(run.task_id)}>
              {run.cancel_requested ? uiText("取消中") : uiText("取消任务")}
            </Button>}
          {run.repair_impact && <p style={{ overflowWrap: 'anywhere' }}>
            {run.repair_impact.unchanged ? uiText("承接依据未变，保留成果和授权") : uiText("承接依据有变化或无法核实，请重新核对")}
            {' · '}{run.repair_impact.scenes.join('、')}
          </p>}
          {!!run.previous_shots?.length && <Alert type="info" message={uiText("保留原候选")}
            description={<>
              {run.previous_shots.map((text, i) => <p key={i}>{i + 1} · {text}</p>)}
              {['failed', 'cancelled'].includes(run.status) && <Button disabled={busy}
                onClick={() => void update(() => StudioChaptersService.reviseChapterStoryboard({
                  ...location, requestBody: { revision: draft.revision, task_id: run.task_id, action: 'restore' },
                }))}>{uiText("沿用原候选")}</Button>}
            </>} />}
          {['failed', 'cancelled'].includes(run.status) &&
            <Space wrap>
              <BudgetRetry scene taskId={run.task_id} disabled={toolsBlocked || busy || localChanged || !!unknown}
                onRetry={() => generate(run.scene_id, run.task_id)} />
              <Button disabled={busy} onClick={() => onContext(run.scene_id)}>{uiText("修改配置")}</Button>
              <SceneRedo disabled={toolsBlocked || busy || localChanged || !!unknown} failed
                onRedo={() => void update(() => StudioChaptersService.reviseChapterStoryboard({
                  ...location, requestBody: { revision: draft.revision, task_id: run.task_id, action: 'scene' },
                }))} />
            </Space>}
          {run.question && <Button type="link" disabled={temporary.pending}
            onClick={() => setDeferred(deferred === run.question!.id ? undefined : run.question!.id)}>
            {deferred === run.question.id ? uiText("继续答复") : uiText("暂时搁置")}
          </Button>}
          {run.question && deferred !== run.question.id && <DecisionCards
            key={JSON.stringify([run.question.id, questionId])} question={run.question} questionId={questionId}
            title={draft.scenes.find(item => item.id === run.scene_id)?.title} choices={choices}
            busy={busy} blocked={blocked} text={opinions[run.task_id]?.text ?? ''}
            onSelect={(card, action, opinion) => temporary.change({ opinions: { ...opinions, [run.task_id]: {
              question_id: run.question!.id, draft_revision: run.question!.draft_revision,
              text: run.question!.independent?.length ? '' : opinion ?? '',
              decisions: run.question!.independent?.length ? { ...choices, [card]: { action, opinion } } : {},
            } } })}
            onAnswer={(action, alternative) => answer(run, action, alternative)}
            onSubmit={() => void update(() => StudioChaptersService.answerChapterStoryboard({ ...location, taskId: run.task_id,
              requestBody: { ...reply(run.question!), independent: run.question!.independent!.map(reply) },
            }))} />}
          {run.status === 'succeeded' && <>
            {run.backfill?.map(item => {
              const key = run.task_id + ':' + item.missed_id
              return <section key={key} style={{ overflowWrap: 'anywhere' }}>
                <Button type="link" aria-expanded={openMissed === key}
                  onClick={() => setOpenMissed(openMissed === key ? '' : key)}>
                  {uiText("查看{{name}}补漏详情", { name: item.appearance ? item.name + ' · ' + item.appearance : item.name })}
                </Button>
                {item.required && item.choice !== 'repair' && <strong>{uiText("必要引用待解决")}</strong>}
                {openMissed === key && <>
                  <p>{item.excerpt}</p>
                  {!item.member_id && <p>{uiText("请在全场对象中核对补漏成员")}</p>}
                  <p>{uiText("影响镜头")} · {item.shot_ids.join('、') || '—'}</p>
                  {item.choice === 'confirm' && <p>{uiText("已确认对象，草案尚未更新")}</p>}
                  {item.choice === 'reject' && <p>{uiText("不作为独立对象处理")}</p>}
                  {item.choice === 'repair' && <p>{uiText("已更新镜头引用")} · {item.source_task_id}</p>}
                  {item.member_id && item.shot_ids.length > 0 && (!item.choice || item.choice === 'confirm') && <>
                    <p>{uiText("续修会调用文本模型，仅更新所列镜头的引用并复查。")}</p>
                    {!!downstream.length && <p>{uiText("末态变化时须重新核对")} · {downstream.join('、')}</p>}
                    <Button disabled={busy || toolsBlocked || localChanged} onClick={() => decideMissed(run.task_id, item.missed_id, 'repair')}>
                      {item.choice ? uiText("继续修复") : uiText("确认并继续修复")}
                    </Button>
                  </>}
                  {!item.choice && item.member_id && <Space wrap>
                    <Button disabled={busy || localChanged} onClick={() => decideMissed(run.task_id, item.missed_id, 'confirm')}>
                      {uiText("仅确认对象")}
                    </Button>
                    <Button disabled={busy || localChanged} onClick={() => decideMissed(run.task_id, item.missed_id, 'reject')}>
                      {uiText("不作为独立对象处理")}
                    </Button>
                  </Space>}
                </>}
              </section>
            })}
            {run.issues?.map((issue, i) => <div key={i}>
              <strong>{issue.kind === 'suggestion' ? uiText("普通建议")
                : run.review_status === 'pending' ? uiText("待确认事项")
                  : issue.kind === 'conflict' ? uiText("设计冲突") : uiText("依据不足")}</strong>
              <p>{issue.requirements}</p>
              <p>{uiText("影响镜头")} · {issue.shot_ids.join('、')}</p>
              <p>{uiText("推荐方案")} · {issue.suggestion}</p>
            </div>)}
            {run.review_status === 'pending' && <Button disabled={busy}
              onClick={() => void update(() => StudioChaptersService.confirmStoryboardReview({
                ...location, taskId: run.task_id, candidate: run.candidate_revision!,
              }))}>{uiText("确认本场警告")}</Button>}
            {run.production_blocked ? <section>
              {Object.entries(run.retime_options ?? {}).map(([key, seconds]) => {
                const number = Number(key)
                const label = uiText("镜头 {{number}} 调整为 {{seconds}} 秒", { number, seconds })
                return retime?.task === run.task_id && retime.number === number ? <div key={key}>
                  <p>{label} · {uiText("覆盖指定时长并调用文本模型复查，依赖的后场需重新核对。")}</p>
                  <Space wrap>
                    <Button disabled={busy} onClick={() => setRetime(undefined)}>{uiText("取消调整")}</Button>
                    <Button disabled={busy || localChanged || toolsBlocked} onClick={() => void update(() =>
                      StudioChaptersService.reviseChapterStoryboard({ ...location,
                        requestBody: { task_id: run.task_id, revision: draft.revision, action: 'retime', number },
                      }))}>{uiText("确认调整时长并复查")}</Button>
                  </Space>
                </div> : <Button key={key} disabled={busy || localChanged || toolsBlocked}
                  onClick={() => setRetime({ task: run.task_id, number })}>{label}</Button>
              })}
              {!!Object.keys(run.production_alternatives ?? {}).length && <>
                <p>{uiText("更换本场视频模型，保留镜头和时长，调用文本模型复查，不生成视频。")}</p>
                <Space wrap>{Object.entries(run.production_alternatives ?? {}).map(([id, model]) =>
                  <Button key={id} disabled={busy || localChanged || toolsBlocked} onClick={() => void update(() =>
                    StudioChaptersService.reviseChapterStoryboard({ ...location,
                      requestBody: { task_id: run.task_id, revision: draft.revision, action: 'change_model', video_model_id: id },
                    }))}>{uiText("改用 {{model}} 并复查", { model })}</Button>)}</Space>
              </>}
              <p>{uiText("保留本场原镜头和时长，调用文本模型复查。暂不规划视频制作，可稍后在画布中设置。")}</p>
              <Button disabled={busy || localChanged || toolsBlocked} onClick={() => void update(() =>
                StudioChaptersService.reviseChapterStoryboard({ ...location,
                  requestBody: { task_id: run.task_id, revision: draft.revision, action: 'design_only' },
                }))}>{uiText("仅完成分镜设计")}</Button>
            </section> : run.review_status === 'blocked' && <p><strong>{uiText("必须解决")}</strong> · {uiText("请先修正结构错误或重做本场")}</p>}
            {run.review_status === 'passed' && run.issues?.some(issue => issue.kind !== 'suggestion') && <p>{uiText("本场警告已确认")}</p>}
            <h4>{uiText("镜头草案")}</h4>
            <CandidateShots draft={draft} downstream={downstream} edited={edits[run.task_id] ?? {}} setEdited={value => temporary.change({ descriptions: { ...edits, [run.task_id]: value } })}
              inputDisabled={submitting || blocked}
              run={run} busy={busy} title={draft.scenes.find(item => item.id === run.scene_id)!.title}
              onRevise={change => void update(() => StudioChaptersService.reviseChapterStoryboard({
                ...location, requestBody: { ...change, task_id: run.task_id, revision: draft.revision },
              }))} />
          </>}
          {evidence}
          <SceneHistory run={run} />
        </section>}
      </>}
    </WorkspaceScrollPanel>
    </div>
  </WorkspaceLayout>
}


function CandidateShots({ draft, run, title, busy, inputDisabled, onRevise, edited, setEdited, downstream }: {
  draft: DraftRead
  downstream: string[]
  inputDisabled: boolean
  edited: Record<number, string>
  setEdited: (value: Record<number, string>) => void
  run: SceneRun
  title: string
  busy: boolean
  onRevise: (change: Omit<CandidateRevision, 'revision' | 'task_id'>) => void
}) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const [operation, setOperation] = useState<{ index: number; action: 'split' | 'merge' | 'reorder' }>()
  const [cut, setCut] = useState(2)
  const timings = run.shot_timings ?? []
  const total = timings.length && timings.every(item => typeof item.estimated_seconds === 'number')
    ? timings.reduce((sum, item) => sum + item.estimated_seconds!, 0) : null
  const duration = (seconds?: number | null) => typeof seconds !== 'number' ? uiText("时长待定") : uiText("预计 {{seconds}} 秒", { seconds })
  return <>
    <strong>{uiText("{{count}} 镜", { count: run.shots?.length ?? 0 })} · {duration(total)} · {uiText("{{count}} 个制作片段", {
      count: timings.reduce((sum, item) => sum + item.segment_seconds.length, 0),
    })}</strong>
    {run.shots?.map((shot, i) => {
    const chars = Array.from(shot)
    const next = run.shots?.[i + 1]
    const description = run.descriptions?.[i] ?? shot
    const value = edited[i] ?? description
    const timing = timings[i]
    const supplements = run.shot_supplements?.[i]
    return <details key={i}>
      <summary><span>{uiText("镜头")} {i + 1} · {shot}</span> · {duration(timing?.estimated_seconds)}</summary>
      {supplements && <>
        <p>{uiText("原稿")} · {shot}</p>
        <p>{uiText("模型补充")} · {supplements.join(' · ') || uiText("无")}</p>
        <p>{uiText("人工修改")} · {run.manual_descriptions?.[i] ?? uiText("无")}</p>
        <p>{uiText("实际采用")} · {description}</p>
      </>}
      {timing?.segment_seconds.map((seconds, index) => <p key={index}>
        {uiText("第 {{number}} 段", { number: index + 1 })} · {typeof seconds !== 'number' ? uiText("时长待定") : uiText("{{seconds}} 秒", { seconds })}
      </p>)}
      {run.review_status === 'passed' && <ShotAppearances draft={draft} run={run} index={i} downstream={next ? [] : downstream}
        disabled={busy || inputDisabled || !!operation} onRevise={onRevise} />}
      <Input.TextArea aria-label={uiText("{{scene}}镜头 {{number}} 描述", { scene: title, number: i + 1 })}
        disabled={inputDisabled} maxLength={4000} autoSize={{ minRows: 1, maxRows: 5 }} value={value}
        onChange={event => setEdited({ ...edited, [i]: event.target.value })} />
      {value !== description && !next && !!downstream.length &&
        <p>{uiText("末态变化时须重新核对")} · {downstream.join('、')}</p>}
      {value !== description && <Button disabled={toolsBlocked || busy || !value.trim()}
        onClick={() => onRevise({ action: 'describe', number: i + 1, description: value.trim() })}>{uiText("保存镜头描述")}</Button>}
      {!operation && !supplements && <Space wrap>
        {chars.length > 1 && <Button aria-label={uiText("拆镜")} disabled={toolsBlocked || busy} onClick={() => { setCut(2); setOperation({ index: i, action: 'split' }) }}>
          {uiText("拆镜")}
        </Button>}
        {next && <>
          <Button disabled={toolsBlocked || busy} onClick={() => setOperation({ index: i, action: 'merge' })}>{uiText("与下一镜合并")}</Button>
          <Button disabled={toolsBlocked || busy} onClick={() => setOperation({ index: i, action: 'reorder' })}>{uiText("与下一镜换序")}</Button>
        </>}
      </Space>}
      {operation?.index === i && <Alert type="info" message={uiText("核对受影响的镜头及承接")} description={<>
        <p>{uiText("影响镜头")} · {operation.action === 'split' ? i + 1 : [i + 1, i + 2].join('、')}</p>
        <p>{uiText("依赖后场")} · {downstream.join('、') || uiText("无")}</p>
        {operation.action === 'split' && <label>{uiText("后一个镜头从第几个字开始")}
          <InputNumber min={2} max={chars.length} precision={0} value={cut} onChange={value => setCut(value ?? 2)} />
        </label>}
        <p>{operation.action === 'split' ? chars.slice(0, cut - 1).join('') + ' → ' + chars.slice(cut - 1).join('')
          : operation.action === 'merge' ? shot + ' + ' + next : next + ' → ' + shot}</p>
        <Space>
          <Button disabled={busy} onClick={() => setOperation(undefined)}>{uiText("取消")}</Button>
          <Button disabled={toolsBlocked || busy} onClick={() => onRevise({ number: i + 1, action: operation.action,
            split_at: operation.action === 'split' ? cut - 1 : undefined })}>{uiText("确认定向重做")}</Button>
        </Space>
      </>} />}
    </details>
  })}
    <SceneRedo disabled={toolsBlocked || busy || !!operation} onRedo={() => onRevise({ action: 'scene' })} />
  </>
}

function SceneRedo({ disabled, failed, onRedo }: { disabled: boolean; failed?: boolean; onRedo: () => void }) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  return <>
    <Button disabled={disabled} onClick={() => setOpen(true)}>{failed ? uiText("重新生成本场") : uiText("重做本场")}</Button>
    <Modal open={open} title={uiText("重新生成本场")} onCancel={() => setOpen(false)} cancelText={uiText("取消")}
      okText={uiText("确认重做本场")} okButtonProps={{ disabled }} onOk={() => { setOpen(false); onRedo() }}>
      {uiText("按当前配置重新生成本场全部镜头，可能产生费用。依赖本场的后场需重新核对，原有效候选保留到新候选通过。")}
    </Modal>
  </>
}


/** 未勾选前场时允许手填依据，勾选后须等前场结果通过。 */
function ContinuityEditor({ scene, previous, prior, focus, busy, note, onChange, onInclude, onConfirm, onAccept }: {
  scene: DraftScene
  previous: DraftScene
  prior?: SceneRun
  focus: boolean
  busy: boolean
  note: string
  onChange: (value: string) => void
  onInclude: () => void
  onAccept?: () => void
  onConfirm: (value: string, saveOnly?: boolean) => void
}) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const manual = previous.selected === false
  if (!manual && prior?.review_status !== 'passed') {
    return <p>{uiText("等待「{{scene}}」确认承接", { scene: previous.title })}</p>
  }
  return <Space wrap>
    {!!prior?.descriptions?.length && <p>{uiText("前场末镜")} · {prior.descriptions[prior.descriptions.length - 1]}</p>}
    {onAccept && !note.trim() && <Button disabled={busy} onClick={onAccept}>{uiText("确认承接状态")}</Button>}
    {manual && <Button disabled={busy} onClick={onInclude}>
      {uiText("补选「{{scene}}」", { scene: previous.title })}
    </Button>}
    {manual && scene.continuity_text ? <span>{scene.continuity_text}</span> : <>
      <Input disabled={busy} autoFocus={focus} id={'continuity-' + scene.id} aria-label={uiText("{{scene}}承接说明", { scene: scene.title })} maxLength={2000}
        placeholder={uiText("填写「{{scene}}」的结束状态", { scene: previous.title })}
        value={note} onChange={event => onChange(event.target.value)} />
      <Button disabled={busy || !note.trim() || note.trim() === scene.continuity_text}
        onClick={() => onConfirm(note.trim(), true)}>{uiText("保存说明")}</Button>
      <Button disabled={toolsBlocked || busy || !note.trim()} onClick={() => onConfirm(note.trim())}>
        {uiText("保存并继续生成")}
      </Button>
    </>}
  </Space>
}

function DecisionCards({ question, questionId, title, choices, text, busy, blocked, onSelect, onAnswer, onSubmit }: {
  question: StoryboardQuestion; questionId?: string | null; title?: string; choices: Record<string, TemporaryChoice>
  text: string; busy: boolean; blocked: boolean
  onSelect: (id: string, action: TemporaryChoice['action'], opinion?: string) => void
  onAnswer: (action: StoryboardAnswer['action'], alternative?: number) => void
  onSubmit: () => void
}) {
  const uiText = useUiText()
  const cards = [question, ...question.independent ?? []]
  const batch = cards.length > 1
  const [index, setIndex] = useState(() => cards.findIndex(card => card.id === questionId))
  const [expanded, setExpanded] = useState(false)
  const active = batch && index >= 0
  const entry = useRef<HTMLButtonElement>(null)
  const activeId = active ? cards[index].id : undefined
  const returning = useRef(false)
  useLayoutEffect(() => {
    if (activeId) document.getElementById('storyboard-question-' + activeId)?.focus()
    else if (returning.current) entry.current?.focus()
    returning.current = active
  }, [active, activeId])
  const selected = cards.filter(({ id }) => choices[id] &&
    (choices[id].action !== 'opinion' || choices[id].opinion?.trim())).length
  return <section aria-label={uiText("创作取舍")} style={{ overflowWrap: 'anywhere' }}>
    <strong style={{ display: 'flex', gap: 4 }}>
      <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
        {uiText("创作取舍")} · {title}
      </span>
      {active && <span style={{ flexShrink: 0 }}>{index + 1}/{cards.length}</span>}
    </strong>
    {batch && !active && <div><Space wrap>
      <span>{uiText("已答复 {{done}} / {{total}} 项", { done: selected, total: cards.length })}</span>
      <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? uiText("收起明细") : uiText("查看明细")}
      </Button>
      <Button ref={entry} onClick={() => setIndex(0)}>{uiText("逐项答复")}</Button>
    </Space></div>}
    {(active ? [cards[index]] : !batch || expanded ? cards : []).map(card => {
      const choice = batch ? choices[card.id] : undefined
      const decide = (action: 'agree' | 'reject') => batch ? onSelect(card.id, action) : onAnswer(action)
      return <div key={card.id} id={"storyboard-question-" + card.id} tabIndex={-1}>
        <h4>{card.question}</h4>
        <p>{uiText("影响范围")} · {card.impact}</p>
        {card.evidence && <p>{uiText("判断依据")} · {card.evidence}</p>}
        <p>{uiText("推荐方案")} · {card.suggestion}</p>
        {card.alternatives?.map((label, option) => <p key={label}>{label}{' '}
          <Button disabled={busy} onClick={() => onAnswer('agree', option)}>
            {uiText("采用备选方案 {{number}}", { number: option + 1 })}
          </Button>
        </p>)}
        <Space wrap>
          {(['agree', 'reject'] as const).map(action => <Button key={action} disabled={busy}
            type={choice?.action === action ? 'primary' : 'default'} aria-pressed={batch ? choice?.action === action : undefined}
            onClick={() => decide(action)}>{action === 'agree' ? uiText("同意建议") : uiText("拒绝建议")}</Button>)}
          <Input disabled={blocked} value={batch ? choice?.opinion ?? '' : text} maxLength={16000} aria-label={uiText("其他意见")}
            onChange={event => onSelect(card.id, 'opinion', event.target.value)} />
          {!batch && <Button disabled={busy || !text.trim()} onClick={() => onAnswer('opinion')}>{uiText("提交意见")}</Button>}
        </Space>
      </div>
    })}
    {active && <Space wrap>
      <Button disabled={!index} onClick={() => setIndex(index - 1)}>{uiText("上一项")}</Button>
      <Button disabled={index === cards.length - 1} onClick={() => setIndex(index + 1)}>{uiText("下一项")}</Button>
      <Button onClick={() => setIndex(-1)}>{uiText("返回总览")}</Button>
    </Space>}
    <p>{uiText("同意后按所选方案继续处理本场，拒绝则保留原要求。答复不创建画布，也不生成图片或视频。")}</p>
    {batch && <Button disabled={busy || selected !== cards.length} onClick={onSubmit}>{uiText("提交全部答复")}</Button>}
  </section>
}

function BudgetRetry({ taskId, disabled, onRetry, scene, clue }: { clue?: boolean; scene?: boolean; taskId: string; disabled: boolean; onRetry: (additionalRequests?: number) => void }) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [repair, setRepair] = useState(false)
  const [unknown, setUnknown] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [modelError, setModelError] = useState('')
  const [status, setStatus] = useState<{ reason: string; issues: string[]; pending: boolean; done: number; remaining: number; requests: number; seconds: number } | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
    void request.then(({ data }) => {
      setUnknown(data?.error_code === 'chapter_request_unknown' || !!data?.result?.pending_request)
      const result = data?.result
      setBlocked(!scene && !clue && result?.repair_stop === 'no_progress')
      setRepair(!!result?.storyboard_structure?.draft)
      setModelError(result?.model_changed || (data?.error_code === 'chapter_model_changed' && data.error) || '')
      setStatus(result?.stop_reason ? { reason: result.stop_reason, pending: !!result.pending_request,
        issues: (result.review ?? result.review_repair?.report)?.issues?.map((issue: { requirements: string }) => issue.requirements) ?? [],
        done: scene ? (result.review_draft ?? result.storyboard_structure?.draft)?.shots?.length ?? 0 : result.completed_batches,
        remaining: result.failed_batches?.length, requests: result.request_limit, seconds: result.seconds_limit } : null)
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [taskId, scene, clue])
  if (status === undefined) return error ? <small role="status">{error}</small> : null
  if (blocked) return <small role="status">{uiText("整理未取得新依据，请核对后再处理")}</small>
  if (unknown && !scene && !clue) return <small role="status">{uiText("整理结果未核实，重试可能重复计费")}</small>
  if (!status) return <>
    {unknown && <small role="status">{scene || clue ? uiText("模型请求结果未核实，重试可能重复计费，请确认后再重试") : uiText("整理结果未核实，重试可能重复计费")}</small>}
    {scene && <small>{repair ? uiText("沿用原生成依据和保留的草案，仅修复未解决的问题，可能产生费用。")
      : uiText("沿用原生成依据，重试失败步骤，可能产生费用。")}</small>}
    {modelError && !scene && <small role="status">{modelError}</small>}
    <Button type={scene && repair ? "primary" : "default"} size={scene ? "middle" : "small"} disabled={disabled} onClick={() => onRetry()}>
      {scene ? repair ? uiText("继续修复") : uiText("重试本场") : clue ? uiText("全章线索分析未完成 · 重试") : uiText("重试失败范围")}
    </Button>
  </>
  const allowIncrement = !scene && !clue && status.requests < 12
  return <>
    <Button size="small" onClick={() => setOpen(true)}>{scene ? uiText("查看本场限额") : uiText("整理达到限额")}</Button>
    <Modal open={open} title={scene ? uiText("本场达到限额") : uiText("整理达到限额")} onCancel={() => setOpen(false)}
      cancelText={uiText("结束本次处理")} okText={uiText("追加额度并继续")} okButtonProps={{ disabled }}
      footer={allowIncrement ? undefined : <Button onClick={() => setOpen(false)}>{uiText("结束本次处理")}</Button>}
      onOk={() => { setOpen(false); if (allowIncrement) onRetry(1) }}>
      <p>{uiText(status.reason)}</p>
      {status.issues.length > 0 && <ul>{status.issues.map((item, i) => <li key={i}>{item}</li>)}</ul>}
      {status.pending && <p>{uiText("模型请求结果未核实，重试可能重复计费，请确认后再重试")}</p>}
      <p>{scene ? uiText("已保留 {{done}} 个镜头。", { done: status.done })
        : uiText("已完成 {{done}} 批，剩余 {{remaining}} 批", { done: status.done, remaining: status.remaining })}</p>
      {allowIncrement && <p>{uiText("本次整理的请求上限从 {{before}} 次增至 {{after}} 次，其他限额不变，可能产生费用。", {
        before: status.requests, after: status.requests + 1,
      })}</p>}
      {scene && <p>{uiText("本场上限为 {{requests}} 次模型请求、{{seconds}} 秒。重试不会增加额度。", {
        requests: status.requests, seconds: status.seconds,
      })}</p>}
    </Modal>
  </>
}
