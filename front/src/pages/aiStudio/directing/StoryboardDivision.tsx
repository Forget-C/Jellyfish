import { analysisGaps } from '../chapter/components/AnalysisScope'
import { useModelConfirmation, useStoryboardToolsBlocked } from './StoryboardToolAdmission'
import { useSceneContinuity } from './useSceneContinuity'
import { candidateChanged, useCandidateLoss } from './useCandidateEdits'
import { StoryboardSecondary } from './StoryboardSecondary'
import { storyboardImpact, useStoryboardImpact } from './useStoryboardImpact'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Grid, Dropdown, Input, Modal, Radio, Select, Space, Tooltip } from 'antd'
import { createPortal, flushSync } from 'react-dom'
import type { SaveDraftScenes } from '../project/ProjectWorkbench/tabs/useStoryboardAutosave'
import { useWorkspaceDraft } from './WorkspaceDrafts'
import { originalDivision } from './originalDivision'
import { useEffect, useMemo, useState } from 'react'
import { WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { ApiError, FilmService, StudioChaptersService, type DraftRead, type DivisionAnalysis, type SourceSpan, type SourceNote } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { CloseOutlined, CopyOutlined, MoreOutlined, PartitionOutlined } from '@ant-design/icons'
import { StoryboardRangeReview, invalidDivision, type RangeEdit } from './StoryboardRangeReview'
import { sameSpan } from './sourceSelection'
import { ChapterSourceSelection } from './ChapterSourceSelection'
import './workspace.css'
import './storyboard-division.css'

/** 新建时暂不持久化，首次保存仍由服务端核对所见版本。 */
export async function openDivision(projectId: string, chapterId: string, draftId: string): Promise<DraftRead> {
  if (draftId !== 'new') {
    const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
    if (!data) throw new Error('未找到分镜草稿')
    return data
  }
  const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
  if (!data?.raw_text?.trim() || data.project_id !== projectId) throw new Error('请先保存本章原文')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.raw_text))
  const id = crypto.randomUUID().replace(/-/g, '')
  const classifications = data.source_classifications ?? []
  const { scenes, notes } = classifications.length ? originalDivision(data.raw_text, classifications) : { scenes: [], notes: [] }
  return { id, revision: 0, adopted_understanding: { classifications }, source_notes: scenes.length ? notes : [], raw_text: data.raw_text, stage: 'division', scenes, name: data.next_canvas_name || data.title,
    source_version: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') }
}


type DivisionProps = {
  actions: HTMLDivElement | null
  initial: DraftRead
  initialFocus?: string
  projectId: string
  chapterId: string
  onConfigure: () => void
  onUpdate: (value: DraftRead) => void
  onSaved: (id: string, stage?: DraftRead['stage']) => void
  onEditing: (editing: boolean) => void
  autosave: SaveDraftScenes
  readOnly: boolean
  blocked: boolean
}

/** 所有位置统一使用 Unicode 字符索引，原文只读。 */
export function DivisionEditor({ actions, initial, initialFocus, projectId, chapterId, onConfigure, onUpdate, onSaved, onEditing, autosave, readOnly, blocked }: DivisionProps) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const [latestVersion, setLatestVersion] = useState<string>()
  const [switching, setSwitching] = useState(false)
  useEffect(() => {
    if (!initial.revision) return
    let active = true
    void openDivision(projectId, chapterId, 'new').then(latest => {
      if (active && latest.source_version !== initial.source_version) setLatestVersion(latest.source_version)
    }).catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [initial, projectId, chapterId])
  const name = initial.name
  const submittedName = !initial.revision && name === initial.name ? undefined : name
  const [scenes, setScenes] = useState(initial.scenes)
  useEffect(() => setScenes(initial.scenes), [initial.scenes])
  const [notes, setNotes] = useState<SourceNote[]>(initial.source_notes ?? [])
  const [conversion, setConversion] = useState<{ scenes: DraftRead['scenes']; note?: SourceNote; scene?: DraftRead['scenes'][number]; key: string }>()
  const [notesOpen, setNotesOpen] = useState(false)
  useEffect(() => setNotes(initial.source_notes ?? []), [initial.source_notes])
  const explanations = notes.filter(note => note.category !== 'excluded')
  const excluded = notes.filter(note => note.category === 'excluded')
  const categories = {
    excluded: uiText("主动排除"),
    production: uiText("制作说明"), background: uiText("背景设定"), shooting: uiText("拍摄要求"),
    continuity: uiText("连续性说明"), cross_episode: uiText("跨集说明"), pending: uiText("待定事项"), other: uiText("其他说明"),
  }
  const noteItems = Object.entries(categories).filter(([key]) => key !== 'excluded').map(([key, label]) => ({ key, label }))
  const noteLabel = (n: number) => uiText("说明 {{n}}", { n })
  const [span, setSpan] = useState<SourceSpan>()
  const [focus, setFocus] = useState<string | undefined>(initialFocus)
  const [edit, setEdit] = useState<RangeEdit>()
  const [renaming, setRenaming] = useState<string>()
  const [fontSize, setFontSize] = useState(16)
  const [showImpact, setShowImpact] = useState(false)
  const [manual, setManual] = useState(false)
  const [list, showList] = useState(false)
  const [locate, setLocate] = useState<SourceSpan>()
  const [submitting, setSaving] = useState(false)
  const saving = submitting || blocked
  const [error, setError] = useState('')
  const [confirmStage, setConfirmStage] = useState<DraftRead['stage']>()
  const [leaving, setLeaving] = useState(false)
  // 已完成保存的内部导航先解除退出保护，避免同一修改被重复确认。
  const saved = (id: string, stage?: DraftRead['stage']) => {
    flushSync(() => setLeaving(true))
    onSaved(id, stage)
  }
  const [analysis, setAnalysis] = useState<DivisionAnalysis>()
  const withModel = useModelConfirmation()
  const [modelError, setModelError] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [checking, setChecking] = useState(!!initial.analysis_task_id)
  const running = checking
  const failed = !!analysis && !checking && analysis.status !== 'succeeded'
  const candidate = analysis?.status === 'succeeded'
  useEffect(() => {
    setModelError('')
    setUnconfirmed(false)
    setChecking(!!initial.analysis_task_id)
    setAnalysis(undefined)
  }, [initial.analysis_task_id])
  useEffect(() => {
    if (!checking) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardDivisionAnalysis({ projectId, chapterId, draftId: initial.id })
        if (!active) return
        if (!data || data.task_id !== initial.analysis_task_id) throw new Error(uiText("分析任务已变化，请刷新后核对"))
        setAnalysis(data)
        if (data.status === 'queued' || data.status === 'running') {
          timer = setTimeout(poll, 1000)
          return
        }
        if (data.status === 'succeeded') {
          setScenes(data.candidates)
          setNotes(data.source_notes)
        } else if (data.status === 'failed') {
          const [latest, receipt] = await Promise.all([
            openDivision(projectId, chapterId, initial.id),
            FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: data.task_id }),
          ])
          if (!active) return
          if (receipt.data?.error_code === 'chapter_model_changed') setModelError(receipt.data.error ?? '')
          setUnconfirmed(receipt.data?.error_code === 'chapter_request_unknown')
          // 父级更新会重启轮询，须先取得原请求回执再同步补分析。
          if (latest.revision === initial.revision) onUpdate({ ...initial, adopted_understanding: latest.adopted_understanding })
        }
      } catch (cause) {
        if (active) { setError(apiErrorMessage(cause)); setAnalysis(undefined) }
      }
      if (active) setChecking(false)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [checking, projectId, chapterId, initial, onUpdate, uiText])
  const analyze = async () => {
    setSaving(true)
    setError('')
    const request = { xStoryboardWindow, projectId, chapterId, draftId: initial.id,
      acceptDuplicateChargeFor: unconfirmed ? analysis?.task_id : undefined,
      requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes, source_notes: notes, stage: 'division' as const } }
    try {
      if (unconfirmed) {
        const confirmed = await new Promise<boolean>(resolve => Modal.confirm({
          zIndex: 2200, title: uiText("重试划分"), content: uiText("划分结果未核实，重试可能重复计费"),
          okText: uiText("确认重试"), cancelText: uiText("取消"),
          onOk: () => resolve(true), onCancel: () => resolve(false),
        }))
        if (!confirmed) return
      }
      const receipt = await withModel(async xStoryboardModel => {
        try {
          return await StudioChaptersService.submitStoryboardDivisionAnalysis({ ...request, xStoryboardModel })
        } catch (cause) {
          if (cause instanceof ApiError && cause.status < 500) throw cause
          // 提交结果未知时只重放同一草稿、同一修订的请求。
          return StudioChaptersService.submitStoryboardDivisionAnalysis({ ...request, xStoryboardModel })
        }
      })
      if (!receipt) return
      onUpdate(await openDivision(projectId, chapterId, initial.id))
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const original = useMemo(() => originalDivision(initial.raw_text, initial.adopted_understanding?.classifications ?? []),
    [initial.raw_text, initial.adopted_understanding])
  const chars = Array.from(initial.raw_text)
  // 说明可与场次相交，扫描并集时只推进最远的右端点。
  const gaps: (SourceSpan & { text: string })[] = []
  let cursor = 0
  let covered = 0
  const ranges = [...scenes, ...notes].map(item => item.span).sort((a, b) => a.start - b.start)
  for (const range of [...ranges, { start: chars.length, end: chars.length }]) {
    // 间隙边缘的空白无需补选，也不计入已覆盖的区间并集。
    covered += Math.max(0, range.end - Math.max(cursor, range.start))
    if (range.start > cursor) {
      let end = range.start
      while (cursor < end && !chars[cursor].trim()) cursor++
      while (cursor < end && !chars[end - 1].trim()) end--
      if (cursor < end) gaps.push({ start: cursor, end, text: chars.slice(cursor, end).join('') })
    }
    cursor = Math.max(cursor, range.end)
  }
  const locatedGap = gaps.find(gap => locate && sameSpan(gap, locate))
  const missing = gaps.reduce((count, gap) => count + gap.end - gap.start, 0)
  const segments = [
    ...scenes.map((scene, i) => ({ ...scene.span, id: scene.id, label: uiText("场次 {{n}}", { n: i + 1 }) })),
    ...explanations.map((note, i) => ({ ...note.span, id: note.id, label: noteLabel(i + 1) })),
    ...excluded.map(note => ({ ...note.span, id: note.id, label: categories.excluded })),
    ...gaps.map(gap => ({ ...gap, id: undefined, label: uiText("未覆盖原文") + ` ${gap.start + 1}–${gap.end}` })),
  ].sort((a, b) => a.start - b.start)
  const showSource = (range: SourceSpan, id?: string) => {
    if (id) document.getElementById('division-row-' + id)?.scrollIntoView({ block: 'nearest' })
    setFocus(id)
    setLocate({ start: range.start, end: range.end })
    showList(false)
  }
  const showScene = (id: string) => {
    if (notes.some(note => note.id === id)) setNotesOpen(true)
    setLocate(undefined)
    setFocus(id)
    showList(true)
    requestAnimationFrame(() => document.getElementById('division-row-' + id)?.scrollIntoView({ block: 'nearest' }))
  }
  const confirmImpact = useStoryboardImpact(initial)
  const loss = useCandidateLoss(initial)
  const lostCandidates = (values: DraftRead['scenes']) => loss(initial.scenes.filter(old =>
    !values.some(item => sameSpan(item.span, old.span))).map(old => old.id))
  const divisionLoss = lostCandidates(scenes)
  const persist = (values: DraftRead['scenes'], nextNotes = notes) => {
    setNotes(nextNotes)
    setScenes(values)
    setChecking(false)
    if (candidate || conversion) return
    setAnalysis(undefined)
    if (initial.stage === 'configure') return
    if (!values.length || !invalidDivision(values, chars)) {
      void autosave(values, 'division', nextNotes)
    }
  }
  const exclude = ({ start, end }: SourceSpan) => {
    const note: SourceNote = { id: crypto.randomUUID(), category: 'excluded', span: { start, end } }
    persist(scenes, [...notes, note].sort((a, b) => a.span.start - b.span.start))
    setSpan(undefined)
    setLocate(undefined)
  }
  const changed = new Set<string>()
  for (const old of initial.scenes) {
    const scene = scenes.find(item => sameSpan(item.span, old.span))
    if (!scene || old.title !== scene.title || old.predecessor_id !== scene.predecessor_id
        || JSON.stringify(old.references ?? []) !== JSON.stringify(scene.references ?? [])) changed.add(old.id)
  }
  for (const scene of scenes) {
    if (!initial.scenes.some(old => sameSpan(scene.span, old.span))) changed.add(scene.id)
  }
  const dirty = (changed.size > 0 && scenes !== analysis?.candidates)
    || (notes !== analysis?.source_notes && JSON.stringify(notes) !== JSON.stringify(initial.source_notes ?? []))
  useEffect(() => {
    onEditing(saving || checking || !!analysis || dirty || !!span || !!edit)
    return () => onEditing(false)
  }, [saving, checking, analysis, dirty, span, edit, onEditing])
  const partial = scenes.length > 0 && gaps.length > 0
  const consequence = uiText("未覆盖部分本次不生成分镜。画布仍保留整章原文，交付后可用画布助手追加。")
  const confirmed = initial.stage === 'configure' && !dirty && !analysis && !checking
  const warn = dirty || (partial && !confirmed) || !!span || !!edit
  const uncovered = gaps.map(gap => `${gap.start + 1}–${gap.end} ${gap.text.slice(0, 24)}`).join('、')
  useWorkspaceDraft({
    name: uiText("场次划分"), dirty: !leaving && warn, busy: !leaving && submitting,
    saveWarning: partial ? uiText("未覆盖原文") + ' ' + uncovered : undefined,
    exitLabels: {
      title: uiText("离开划分"), cancel: uiText("继续划分"), confirm: uiText("确认离开"),
      description: [partial && consequence, (dirty || blocked || span || edit) && uiText("离开将放弃未保存的修改或选区。")].filter(Boolean).join(' '),
    },
    discard: () => setLeaving(true),
  })
  const [mergeChoices, setMergeChoices] = useState<Record<string, string>>()
  const conflicts = (values: DraftRead['scenes']) => values.flatMap(scene => {
    const sources = initial.scenes.filter(item => item.span.start < scene.span.end && scene.span.start < item.span.end)
    const models = new Set(sources.map(item => initial.contexts?.[item.id]?.model_id ?? null))
    return models.size > 1 ? [{ scene, sources }] : []
  })
  const merges = mergeChoices ? conflicts(scenes) : []
  const lostNotes = (values: DraftRead['scenes'], sources: SourceNote[]) => {
    const kept = new Set(initial.scenes.filter(old => values.some(item => sameSpan(item.span, old.span))).map(scene => scene.id))
    return (initial.shooting_notes ?? []).filter(note =>
      [...(note.scene_ids ?? []), ...(note.excluded ?? [])].some(id => !kept.has(id))
      || note.source_note_ids?.some(id => !sources.some(item => item.id === id)))
  }
  const save = async (stage: DraftRead['stage'], values = scenes, choices?: Record<string, string>, sourceNotes = notes, discardAnalysis = false) => {
    if (stage === 'configure' && !choices && conflicts(values).length) {
      setMergeChoices({})
      return
    }
    setMergeChoices(undefined)
    const accepting = candidate && !discardAnalysis ? analysis : undefined
    const lost = lostNotes(values, sourceNotes)
    const affected = initial.scenes.filter(old => lost.some(note =>
      (note.choice === 'adopt' || note.choice === 'delegate') && !note.excluded?.includes(old.id)
      && (!note.scene_ids || note.scene_ids.includes(old.id))
      && (!note.scope || (note.scope.start < old.span.end && note.scope.end > old.span.start)))
      || accepting?.shooting_notes.some(note =>
      note.choice === 'adopt' && note.source_note_ids?.every(id => sourceNotes.some(item => item.id === id))
      && (!note.scene_ids || note.scene_ids.includes(old.id))) || !values.some(item =>
      sameSpan(item.span, old.span) && item.predecessor_id === old.predecessor_id))
    const { ids, message } = lostCandidates(values)
    if (!await confirmImpact(affected.map(item => item.id), { loss: gaps.length ? '' : message, proposed: values })) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.saveStoryboardDivision({ xStoryboardWindow, projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes: values, source_notes: sourceNotes, stage,
          confirmed_analysis_id: accepting?.task_id, merge_model_sources: choices, discard_candidate_scenes: ids } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      setConversion(undefined)
      if (stage === 'division') {
        setAnalysis(undefined)
        setScenes(values)
        onUpdate(data)
      } else saved(data.id, stage)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const switchSource = async () => {
    if (!latestVersion) return
    setSaving(true)
    try {
      await StudioChaptersService.saveStoryboardDivision({ xStoryboardWindow, projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: latestVersion, name, scenes: [], stage: 'division', discard_candidate_scenes: lostCandidates([]).ids } })
      saved(initial.id)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false); setSwitching(false) }
  }
  const submit = (stage: DraftRead['stage']) => gaps.length ? setConfirmStage(stage) : void save(stage)
  const overlaps = span ? scenes.flatMap((scene, i) => scene.span.start < span.end && scene.span.end > span.start
    ? [uiText("场次 {{n}}", { n: i + 1 })] : []) : []
  const conflict = overlaps.length ? uiText("选区重叠：{{scenes}}", { scenes: overlaps.join('、') }) : ''
  const invalid = invalidDivision(scenes, chars)
  const reason = span || edit ? uiText("请先完成或取消当前操作") : invalid ? uiText(invalid) : ''
  const valid = name.trim() && scenes.every(scene => scene.title.trim())
  const locked = saving || readOnly
  const continuity = useSceneContinuity(scenes, locked || !valid, setScenes, initial.scenes)
  const previous = new Map(initial.scenes.map(scene => [scene.id, scene.predecessor_id]))
  const review = scenes.flatMap((scene, i) => !scene.continuity_source &&
    (analysis?.review_scene_ids.includes(scene.id) || (previous.get(scene.id) ?? null) !== (scene.predecessor_id ?? null))
    ? [{ key: scene.id, label: continuity.title(scene, i), onClick: () => {
      showScene(scene.id)
      continuity.open(scene)
    } }] : [])
  const impact = (proposal: DraftRead['scenes']) => {
    const kept = new Set<string>()
    const changedRanges: string[] = []
    const removed: string[] = []
    const dependent: string[] = []
    const repeat: string[] = []
    const review = new Set<string>()
    const reusable: string[] = []
    for (const old of initial.scenes) {
      const match = proposal.find(scene => sameSpan(scene.span, old.span))
      if (match && old.predecessor_id === match.predecessor_id && (!old.predecessor_id || kept.has(old.predecessor_id))) {
        reusable.push(old.title)
        kept.add(old.id)
      } else {
        if (!match) {
          const overlaps = proposal.some(item => old.span.start < item.span.end && item.span.start < old.span.end)
          if (overlaps) changedRanges.push(old.title)
          else removed.push(old.title)
        }
        if (old.predecessor_id && !kept.has(old.predecessor_id)) dependent.push(old.title)
        review.add(old.title)
        if (initial.runs?.some(run => run.scene_id === old.id)) repeat.push(old.title)
      }
    }
    for (const scene of proposal) if (!initial.scenes.some(old => kept.has(old.id) && sameSpan(scene.span, old.span))) review.add(scene.title)
    const lost = lostNotes(proposal, notes)
    const { message } = lostCandidates(proposal)
    return <div className="storyboard-impact">
      {message && <p>{message}</p>}
      {!!lost.length && <p>{uiText("解释范围需核对")} · {lost.map(note => note.text).join('、')}</p>}
      {!!removed.length && <p>{uiText("移除场次")} · {removed.join('、')}</p>}
      {!!changedRanges.length && <p>{uiText("范围变化")} · {changedRanges.join('、')}</p>}
      <p>{uiText("可复用")} · {reusable.join('、') || uiText("无")}</p>
      <p>{uiText("需重新核对")} · {[...review].join('、') || uiText("无")}</p>
      <p>{uiText("依赖后场")} · {dependent.join('、') || uiText("无")}</p>
      <p>{uiText("需重新生成")} · {repeat.join('、') || uiText("无")}</p>
    </div>
  }
  const select = (value?: SourceSpan) => { setLocate(undefined); setSpan(value) }
  const revised = (initial.stage === 'configure' || !!conversion) && dirty && !candidate
  const onlyNotes = !scenes.length && !!notes.length
  const saveNotes = onlyNotes && (candidate || revised)
  const missingAnalysis = analysisGaps(chars, initial.adopted_understanding?.classifications ?? [])
  const [showRanges, setShowRanges] = useState(false)
  const automatic = failed || !scenes.length && !candidate && !revised
  const discard = () => {
    setConversion(undefined)
    setShowImpact(false)
    setRenaming(undefined)
    setFocus(initialFocus)
    select(undefined)
    setNotes(initial.source_notes ?? [])
    if (initial.analysis_task_id) void save(initial.stage, initial.scenes, undefined, initial.source_notes ?? [], true)
    else setScenes(initial.scenes)
  }
  const secondary = () => {
    if (automatic) return { label: uiText("手动划分"), disabled: locked, onClick: () => {
      showList(false)
      setManual(true)
      setAnalysis(undefined)
    } }
    if (candidate || revised) return {
      label: candidate ? uiText("放弃候选") : uiText("放弃修改"), disabled: locked || !!edit || !!span, onClick: discard,
    }
    return { label: confirmed ? uiText("重新划分") : uiText("智能划分"),
      disabled: toolsBlocked || !valid || locked || !!span || !!edit, onClick: () => void analyze() }
  }
  const convert = async (id: string) => {
    const scene = scenes.find(item => item.id === id)
    const note = notes.find(item => item.id === id)
    if (!scene && !note) return
    const span = (scene ?? note!).span
    const previous = initial.scenes.find(item => sameSpan(item.span, span))
    let details
    if (scene && previous && initial.stage === 'configure') {
      setSaving(true)
      try {
        const { data } = await StudioChaptersService.storyboardCrossSceneObjects({ chapterId, draftId: initial.id, projectId })
        if (!data) throw new Error(uiText("草稿读取失败"))
        const members = data.items.filter(item => item.scene_id === previous.id)
        const pending = members.filter(item => !item.adopted)
        const manual = Object.values(initial.candidate_edits?.[previous.id]?.items ?? {}).filter(candidateChanged)
        const impact = storyboardImpact(initial, [previous.id])
        details = <>
          <p>{uiText("将移出对象管理 · {{count}} 个候选", { count: pending.length })}</p>
          <p>{uiText("已确认对象")} · {members.filter(item => item.adopted).map(item => item.candidate.name).join('、') || uiText("无")}</p>
          <p>{uiText("候选修改")} · {manual.length} · {uiText("参考图片")} · {members.filter(item => item.image_file_id).length}</p>
          <p>{uiText("本场补充")} · {initial.contexts?.[previous.id]?.note || uiText("无")}</p>
          <p>{uiText("需重新生成")} · {[...impact.direct, ...impact.dependent].join('、') || uiText("无")}</p>
          <p>{uiText("撤销等待授权")} · {impact.revoked.join('、') || uiText("无")}</p>
        </>
      } catch (cause) {
        setError(apiErrorMessage(cause))
        return
      } finally { setSaving(false) }
    }
    Modal.confirm({
      zIndex: 2200, title: uiText(scene ? "转为说明" : "转为场次"), okText: uiText("预览转换"), cancelText: uiText("取消"),
      content: <div style={{ maxHeight: '50dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
        {details}
        <p>{uiText("确认后保留原文、项目资源和历史任务。转回场次不保证恢复原候选。")}</p>
      </div>,
      onOk: () => {
        const key = crypto.randomUUID()
        setConversion({ scenes, scene, note, key: scene ? key : previous?.id ?? key })
        setFocus(key)
        select(undefined)
        if (scene) {
          setScenes(scenes.filter(item => item !== scene).map(item => item.predecessor_id !== id ? item : {
            ...item, predecessor_id: null, continuity_reason: null, continuity_text: null, continuity_source: null,
          }))
          setNotes([...notes, { id: key, span, manual: true }].sort((a, b) => a.span.start - b.span.start))
          setNotesOpen(true)
        } else {
          setNotes(notes.filter(item => item !== note))
          setScenes([...scenes, previous ?? { id: key, span, title: uiText("场次 {{n}}", { n: scenes.length + 1 }) }]
            .sort((a, b) => a.span.start - b.span.start))
        }
      },
    })
  }
  const primary = () => {
    if (running) return uiText("划分中…")
    if (automatic) return failed ? uiText("重试划分") : uiText("智能划分")
    if (saveNotes) return uiText("保存说明")
    if (confirmed) return uiText("进入拍摄准备")
    return revised ? uiText("确认修改") : uiText("确认划分")
  }
  const summary = () => {
    if (running) return uiText("正在分析原文…")
    if (failed && modelError) return modelError
    if (failed && unconfirmed) return uiText("划分结果未核实，重试可能重复计费")
    if (failed) return uiText("智能划分失败，请重试或手动划分")
    const count = scenes.length
    if (candidate || conversion || (!initial.revision && scenes.length && original.markers.length)) return missing ? uiText("{{count}} 场 · 待确认 · 未覆盖 {{missing}} 字", { count, missing })
      : uiText("{{count}} 场 · 待确认 · 全部覆盖", { count })
    if (!missing) return uiText("{{count}} 场 · 全部覆盖", { count })
    return uiText("{{count}} 场 · 已覆盖 {{covered}} 字 · 未覆盖 {{missing}} 字", { count, covered, missing })
  }
  const wide = Grid.useBreakpoint().md
  const scopeNotice = !running && (automatic || (!candidate && !revised)) && !readOnly && <Alert type="info" role="note"
        message={!missingAnalysis.length || (failed && analysis?.retry_reuses_analysis) ? uiText("智能划分将复用已有理解，无需补分析。")
          : missingAnalysis.length === 1 && missingAnalysis[0].start === 0 && missingAnalysis[0].end === chars.length
            ? uiText("智能划分将先补分析全文，共用本次操作额度。")
            : <>{uiText("智能划分将先补分析 {{count}} 处缺口，共用本次操作额度。", { count: missingAnalysis.length })}
              <Button type="link" size="small" onClick={() => setShowRanges(true)}>{uiText("查看范围")}</Button></>} />
  return <WorkspaceLayout className="management-workspace">
    {actions && createPortal(<>
      {!running && <StoryboardSecondary actions={[secondary()]} />}
      <Button id="confirm-storyboard-division" type="primary" disabled={(automatic && toolsBlocked) || locked || running || !valid || !!span || !!edit || (!automatic && !saveNotes && !!invalid)}
        onClick={() => automatic ? void analyze() : saveNotes ? void save('division') : confirmed ? onConfigure() : submit('configure')}>
        {primary()}
      </Button>
    </>, actions)}
    <WorkspaceScrollPanel className="management-division">
      {!wide && <div className="storyboard-division-notice">{scopeNotice || <span role="status">{summary()}</span>}</div>}
      <Modal open={showRanges} title={uiText("补分析范围")} footer={null} onCancel={() => setShowRanges(false)}>
        {missingAnalysis.map(({ start, end }) => <p key={start}>{start + 1}–{end} · {chars.slice(start, end).join('')}</p>)}
      </Modal>
      {error && <Alert type="error" message={error} />}
      {latestVersion && <Alert type="info" message={uiText("章节原文已更新，当前仍沿用原版本")}
        action={<Space wrap>
          <Button onClick={() => setLatestVersion(undefined)}>{uiText("沿用原版")}</Button>
          <Button disabled={saving} onClick={() => setSwitching(true)}>{uiText("改用最新原文")}</Button>
        </Space>} />}
      <Modal open={switching} title={uiText("改用最新原文")} onCancel={() => setSwitching(false)}
        confirmLoading={saving} okButtonProps={{ disabled: readOnly }} okText={uiText("确认切换并重新划分")} onOk={() => void switchSource()}>
        {uiText("改用新版需重新划分，重新核对拍摄解释、对象参考和生成成果。原任务仍保留，其他方案不受影响。")}
        {impact([])}
      </Modal>
      <div className={list ? 'storyboard-division-columns show-list' : 'storyboard-division-columns show-source'}>
        <ChapterSourceSelection projectId={projectId} chapterId={chapterId} browseKey={JSON.stringify([chapterId, initial.id.replace(/-/g, '')])} raw={initial.raw_text}
          marks={[...scenes.map(scene => ({ ...scene, label: scene.title })),
            ...excluded.map(note => ({ ...note, excluded: true, label: categories.excluded })),
            ...explanations.map((note, i) => ({ ...note, noteNumber: i + 1, label: categories[note.category ?? 'other'] }))]} span={span} focusId={focus}
          readOnly={readOnly} fontSize={fontSize} locate={locate} preserveFocusScroll={!!locate || list} onSelect={select} onScene={showScene}
          onGap={start => {
            const gap = gaps.find(item => item.start <= start && start < item.end)
            if (gap && scenes.length) showSource(gap)
          }} actions={<>
            <div className="chapter-source-tools-label">
              {span ? <>
                <strong role="status">{uiText("已选 {{count}} 字", { count: span.end - span.start })}</strong>
                {conflict && <Tooltip title={conflict} trigger={['click', 'hover', 'focus']}>
                  <button type="button" className="chapter-overlap">{conflict}</button>
                </Tooltip>}
              </> : manual && !scenes.length
                ? <span role="status">{uiText("选择连续原文后，点击「添加场次」。")}</span>
                : <strong>{uiText("章节原文")}</strong>}
              <Button className="storyboard-division-toggle" onClick={() => showList(true)}>{uiText("场次列表")}</Button>
            </div>
            {!span ? <Select aria-label={uiText("原文字号")} value={fontSize} onChange={setFontSize}
              options={[14, 16, 18, 20, 24].map(value => ({ value, label: uiText("{{value}} 号", { value }) }))} />
              : <><div className="chapter-selection-actions">
                <Button disabled={locked || !!conflict || !chars.slice(span.start, span.end).join('').trim()}
                  onClick={() => {
                    const scene = { id: crypto.randomUUID(), title: uiText("场次 {{n}}", { n: scenes.length + 1 }), span }
                    persist([...scenes, scene].sort((a, b) => a.span.start - b.span.start))
                    setSpan(undefined)
                    setFocus(scene.id)
                  }}>{uiText("添加场次")}</Button>
                <Dropdown trigger={['click']} disabled={locked || !chars.slice(span.start, span.end).join('').trim()}
                  menu={{ items: noteItems, onClick: ({ key }) => {
                    const existing = notes.find(note => sameSpan(note.span, span))
                    const note = { id: existing?.id ?? crypto.randomUUID(), category: key as SourceNote['category'], span }
                    persist(scenes, [...notes.filter(item => item !== existing), note].sort((a, b) => a.span.start - b.span.start))
                    setSpan(undefined)
                    setFocus(note.id)
                  } }}>
                  <Button>{uiText("标记为说明")}</Button>
                </Dropdown>
                {!conflict && !notes.some(note => note.span.start < span.end && note.span.end > span.start) &&
                  <Button disabled={locked || !chars.slice(span.start, span.end).join('').trim()}
                    onClick={() => exclude(span)}>{uiText("主动排除此段")}</Button>}
                {!!scenes.length && <Dropdown trigger={['click']} disabled={locked || !chars.slice(span.start, span.end).join('').trim()}
                  menu={{ items: scenes.map(scene => ({
                    key: scene.id, label: scene.title, disabled: scene.references?.some(ref => sameSpan(ref, span)),
                  })), onClick: ({ key }) => {
                    persist(scenes.map(scene => scene.id !== key ? scene : {
                      ...scene, references: [...(scene.references ?? []), span].sort((a, b) => a.start - b.start),
                    }))
                    setSpan(undefined)
                    setFocus(key)
                  } }}>
                  <Button>{uiText("引用到场次")}</Button>
                </Dropdown>}
                {!conflict && scenes.map((scene, index) => (scene.span.start === span.end || scene.span.end === span.start) &&
                  <Button disabled={locked} key={scene.id} onClick={() => setEdit({ index, action: 'append', selection: span })}>
                    {uiText("并入场次 {{n}}", { n: index + 1 })}
                  </Button>)}
              </div>
                <Button className="selection-utility" aria-label={uiText("复制选区")} title={uiText("复制选区")} icon={<CopyOutlined />} onClick={() => void navigator.clipboard.writeText(chars.slice(span.start, span.end).join(''))
                  .catch(cause => setError(apiErrorMessage(cause)))} />
                <Button className="selection-utility" aria-label={uiText("取消选区")} title={uiText("取消选区")} icon={<CloseOutlined />} onClick={() => select(undefined)} />
              </>}
          </>} />
        <section className="storyboard-division-panel" aria-label={uiText("场次列表")}>
          {wide && scopeNotice}
          <div className="storyboard-division-summary">
            <span role="status">{summary()}</span>
            {conversion && <Button type="link" disabled={locked || !!edit || !!span} onClick={() => {
              const restoredScenes = scenes.filter(scene => scene.id !== conversion.key)
              const restoredNotes = notes.filter(note => note.id !== conversion.key)
              const original = conversion.scene
              if (original) {
                restoredScenes.push(original)
                for (const prior of conversion.scenes.filter(item => item.predecessor_id === original.id)) {
                  const child = restoredScenes.find(item => item.id === prior.id)
                  if (child && !child.predecessor_id && !child.continuity_source) {
                    restoredScenes[restoredScenes.indexOf(child)] = { ...prior, title: child.title, span: child.span }
                  }
                }
              } else {
                const old = conversion.note
                if (old) restoredNotes.push(old)
              }
              restoredScenes.sort((a, b) => a.span.start - b.span.start)
              if (restoredScenes.length && invalidDivision(restoredScenes, chars)) {
                setError(uiText("选区与已有场次重叠"))
                return
              }
              setScenes(restoredScenes)
              setNotes(restoredNotes.sort((a, b) => a.span.start - b.span.start))
              setConversion(undefined)
            }}>{uiText("撤回转换")}</Button>}
            {!!review.length && <Dropdown trigger={['click']} menu={{ items: review }}>
              <Button type="link">{uiText("{{count}} 场承接需核对", { count: review.length })}</Button>
            </Dropdown>}
            <Button className="storyboard-division-toggle" onClick={() => showList(false)}>{uiText("查看原文")}</Button>
            {reason && !!scenes.length && <span role="status">{reason}</span>}
            {initial.stage === 'configure' && changed.size > 0 && <>
              <span>{uiText("{{count}} 场变化", { count: changed.size })}</span>
              <Button type="link" aria-expanded={showImpact} onClick={() => setShowImpact(!showImpact)}>{uiText("查看影响范围")}</Button>
              {showImpact && impact(scenes)}
            </>}
            {partial && <Button type="link" onClick={() => {
              const i = gaps.findIndex(gap => gap.start === locate?.start)
              showSource(gaps[(i + 1) % gaps.length])
            }}>{uiText("定位未覆盖原文")}</Button>}
            {locatedGap && !span && <Button type="link" disabled={locked || !!edit}
              onClick={() => exclude(locatedGap)}>{uiText("主动排除此段")}</Button>}
            {!!scenes.length && <div role="group" aria-label={uiText("场次分布")} className="storyboard-distribution">
              {segments.map(segment => <button key={segment.id ?? segment.start} type="button" title={segment.label} aria-label={segment.label}
                aria-pressed={segment.id ? segment.id === focus : locate?.start === segment.start}
                data-gap={!segment.id} onClick={() => showSource(segment, segment.id)}
                style={{ left: segment.start / chars.length * 100 + '%', width: (segment.end - segment.start) / chars.length * 100 + '%' }} />)}
            </div>}
          </div>
          <div className="storyboard-division-scenes">
            {!scenes.length && !running && !failed && <div className="storyboard-division-empty">
              <PartitionOutlined aria-hidden />
              {!initial.revision && !notes.length && original.scenes.length > 0 &&
                <Button disabled={locked || !!span} onClick={() => {
                  setScenes(original.scenes)
                  setNotes(original.notes)
                }}>{uiText("沿用原稿")}</Button>}
              <strong>{uiText(onlyNotes ? "未识别到可拍摄内容" : "还没有场次")}</strong>
              <span>{uiText("可使用智能划分，或在原文中手动选段添加场次。")}</span>
            </div>}
            {scenes.map((scene, i) => <div key={scene.id}>
              <article id={'division-row-' + scene.id}
              aria-label={uiText("场次 {{n}}", { n: i + 1 })} data-active={focus === scene.id}>
              {continuity.node(scene, i)}
              {renaming === scene.id ? (
                <Input autoFocus disabled={locked} aria-label={uiText("场次名称")} maxLength={255} value={scene.title} onFocus={() => setFocus(scene.id)}
                  onBlur={event => {
                    if (scene.title.trim()) setRenaming(undefined)
                    if (dirty && event.relatedTarget?.id !== 'confirm-storyboard-division') persist(scenes)
                  }}
                  onPressEnter={event => { if (!event.nativeEvent.isComposing) event.currentTarget.blur() }}
                  onChange={event => {
                    if (running) { setChecking(false); setAnalysis(undefined) }
                    setScenes(scenes.map((item, index) => index === i ? { ...item, title: event.target.value } : item))
                  }} />
              ) : (
                <button type="button" className="storyboard-scene-link" aria-pressed={focus === scene.id}
                  aria-label={uiText("定位场次 {{n}} 原文", { n: i + 1 })} onClick={() => showSource(scene.span, scene.id)}>
                  <b title={scene.title}>{scene.title}</b>
                  <small>{scene.selected === false && <><em>{uiText("本批未选")}</em> · </>}
                    {analysis?.uncertain_scene_ids.includes(scene.id) && uiText("待核对") + ' · '}
                    {uiText("{{n}} 字", { n: scene.span.end - scene.span.start })}</small>
                  {original.markers.length > 0 && <span>{original.markers.filter(row => row.start >= scene.span.start && row.end <= scene.span.end)
                    .map(row => row.excerpt).join(' · ')}</span>}
                  <span>{chars.slice(scene.span.start, scene.span.end).join('')}</span>
                </button>
              )}
              <Dropdown trigger={['click']} disabled={locked || !valid} menu={{ items: [
                continuity.menu(scene),
                { key: 'convert', label: uiText("转为说明") },
                { key: 'rename', label: uiText("编辑场次名称") },
                { key: 'range', label: uiText("调整范围") },
                { key: 'split', label: uiText("拆分场次") },
                { key: 'merge', label: uiText("与后场合并"), disabled: !scenes[i + 1] },
                { key: 'remove', label: uiText("移除场次"), danger: true },
              ], onClick: ({ key }) => {
                if (key === 'continuity') return
                if (key === 'convert') return void convert(scene.id)
                if (key === 'rename') setRenaming(scene.id)
                else setEdit({ action: key as RangeEdit['action'], index: i, selection: span })
              } }}>
                <Button id={'continuity-menu-' + scene.id} type="text" aria-label={uiText("场次 {{n}} 操作", { n: i + 1 })} icon={<MoreOutlined />} />
              </Dropdown>
              </article>
              {scene.references?.map((ref, index) => <div className="storyboard-coverage-range" key={index}>
                <Button type="link" onClick={() => showSource(ref)}>
                  {uiText("引用原文")} · {chars.slice(ref.start, ref.end).join('')}
                </Button>
                <Button type="text" disabled={locked} onClick={() => persist(scenes.map(item => item !== scene ? item :
                  { ...item, references: item.references?.filter(value => value !== ref) }))}>{uiText("取消引用")}</Button>
              </div>)}
            </div>)}
            {excluded.map(note => <div className="storyboard-coverage-range" key={note.id} id={'division-row-' + note.id}>
              <Button type="link" onClick={() => showSource(note.span, note.id)}>
                {categories.excluded} · {chars.slice(note.span.start, note.span.end).join('')}
              </Button>
              <Button type="text" disabled={locked} onClick={() => persist(scenes, notes.filter(item => item !== note))}>
                {uiText("取消排除")}
              </Button>
            </div>)}
            {!!explanations.length && <Button type="text" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
              {uiText("说明 {{count}} 条", { count: explanations.length })}{notes.some(note => note.needs_review) && ' · ' + uiText("待核对")}
            </Button>}
            {notesOpen && analysis?.shooting_notes.map(item => item.source_note_ids?.every(id => notes.some(note => note.id === id))
              && <div key={item.id} className="storyboard-explanation-preview">
                <div>{uiText(item.conflict_span ? "正文冲突" : item.choice === 'adopt' ? "确认后生效" : "待采用")} · {item.text}</div>
                <small>{item.scene_ids ? scenes.filter(scene => item.scene_ids!.includes(scene.id)).map(scene => scene.title).join('、')
                  || uiText("待核对") : uiText("全章")}</small>
                {explanations.map((note, i) => item.source_note_ids?.includes(note.id) &&
                  <Button key={note.id} type="link" size="small" onClick={() => showSource(note.span, note.id)}>{noteLabel(i + 1)}</Button>)}
              </div>)}
            {notesOpen && explanations.map((note, i) => <article key={note.id} id={'division-row-' + note.id}
              aria-label={noteLabel(i + 1)} data-active={focus === note.id}>
              <button type="button" className="storyboard-scene-link" aria-pressed={focus === note.id}
                aria-label={uiText("定位说明 {{n}} 原文", { n: i + 1 })} onClick={() => showSource(note.span, note.id)}>
                <b>{categories[note.category ?? 'other']}</b>
                <small>{note.needs_review && uiText("待核对")}</small>
                <span>{chars.slice(note.span.start, note.span.end).join('')}</span>
              </button>
              <Dropdown trigger={['click']} disabled={locked} menu={{ items: [
                { key: 'convert', label: uiText("转为场次"),
                  disabled: scenes.some(item => item.span.start < note.span.end && item.span.end > note.span.start) },
                ...noteItems,
                { key: 'remove', danger: true, label: uiText("移除说明") }], onClick: ({ key }) => {
                if (key === 'convert') return void convert(note.id)
                persist(scenes, key === 'remove' ? notes.filter(item => item !== note) : notes.map(item => item !== note
                  ? item : { ...item, manual: true, needs_review: false, category: key as SourceNote['category'] }))
              } }}>
                <Button type="text" aria-label={uiText("说明 {{n}} 操作", { n: i + 1 })} icon={<MoreOutlined />} />
              </Dropdown>
            </article>)}
          </div>
        </section>
      </div>
      {continuity.panel}
      {edit && <StoryboardRangeReview readOnly={readOnly} scenes={scenes} raw={initial.raw_text} edit={edit} onCancel={() => setEdit(undefined)}
        onApply={values => {
          persist(values)
          setEdit(undefined)
          select(undefined)
          setFocus(values[edit.index]?.id)
        }} />}
    </WorkspaceScrollPanel>
    {mergeChoices && <Modal open title={uiText("选择合并后的目标视频模型")} zIndex={2000}
      cancelText={uiText("取消合并")} okText={uiText("采用所选模型")}
      okButtonProps={{ disabled: locked || merges.some(({ scene }) => !mergeChoices[scene.id]) }}
      onCancel={() => { setMergeChoices(undefined); setScenes(initial.scenes) }}
      onOk={() => void save('configure', scenes, mergeChoices)}>
      {merges.map(({ scene, sources }) => <section key={scene.id}>
        <h4>{scene.title}</h4>
        <Radio.Group aria-label={scene.title} value={mergeChoices[scene.id]}
          onChange={event => setMergeChoices({ ...mergeChoices, [scene.id]: event.target.value })}>
          <Space direction="vertical">
            {sources.map(item => <Radio key={item.id} value={item.id}>
              {item.title} · {initial.contexts?.[item.id]?.model_name || uiText("仅生成分镜设计")}
            </Radio>)}
          </Space>
        </Radio.Group>
      </section>)}
    </Modal>}
    <Modal open={!!confirmStage} title={uiText("离开划分")} okText={uiText("确认离开")}
      cancelText={uiText("继续划分")} okButtonProps={{ disabled: saving || readOnly }}
      onCancel={() => setConfirmStage(undefined)}
      onOk={() => {
        setConfirmStage(undefined)
        if (confirmStage) void save(confirmStage)
      }}>
      <p>{consequence}</p>
      {divisionLoss.message && <p>{divisionLoss.message}</p>}
      {!!gaps.length && <p>{uiText("未覆盖原文")} {uncovered}</p>}
    </Modal>
  </WorkspaceLayout>
}
