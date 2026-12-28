import { DiscardPlan, ShootingPlanList, useShootingPlans } from './ShootingPlanList'
import { OpenShootingPlan } from '../../../chapter/components/ShootingPreparation'
import { StoryboardReadOnly, useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { chapterCanvasLocation } from '../../../directing/chapterNavigation'
import { rememberCanvas } from '../recentCanvas'
import { currentProgress, useStoryboardLocation } from './storyboardNavigation'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import { StoryboardToolAdmission } from '../../../directing/StoryboardToolAdmission'
import { StoryboardGeneration } from './StoryboardGeneration'
import { ChapterCanvasRow } from './ChapterCanvasRow'
import { ChapterCanvasList } from './ChapterCanvasList'
import { ChapterCanvasActions } from './ChapterCanvasActions'
import { CloseOutlined, SyncOutlined } from '@ant-design/icons'
import { Alert, Button, Dropdown, Input, Modal, Popover, Typography } from 'antd'
import { useRef, useState, useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ResourceEditorFrame } from '../../../assets/components/ResourceEditorFrame'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type DraftRead, type SourceSpan, type SyncPreview, type SyncRequest, type StoryboardDraftSummary } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

import { DivisionEditor, openDivision } from '../../../directing/StoryboardDivision'
import { StoryboardReferenceEditor } from '../../../directing/StoryboardReferenceEditor'
import { useWorkspaceDraftStatus } from '../../../directing/WorkspaceDrafts'
import { useStoryboardTemporary } from './useStoryboardTemporary'
import { useStoryboardEditor } from './useStoryboardEditor'
import { useStoryboardAutosave } from './useStoryboardAutosave'
import './storyboard-flow.css'

type Props = {
  projectId: string
  chapter: { id: string; title: string; rawText?: string }
  onClose: () => void
  onDeleted: () => void
}

/** 用户主动核对时才读取最新正式依据，暂缓只关闭本地预览。 */
function PlanSyncPreview({ draft, projectId, chapterId, disabled, onUpdate }: {
  draft: DraftRead; projectId: string; chapterId: string; disabled: boolean; onUpdate: (value: DraftRead) => void
}) {
  const [reviewed, setReviewed] = useState<Record<string, SourceSpan>>({})
  const [redivide, setRedivide] = useState(false)
  const [choices, setChoices] = useState<SyncRequest['choices']>({})
  const [requestId, setRequestId] = useState('')
  const scope = { projectId, chapterId, draftId: draft.id }
  const uiText = useUiText()
  const [preview, setPreview] = useState<SyncPreview>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const inspect = async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.storyboardSyncPreview({ projectId, chapterId, draftId: draft.id })
      setReviewed({})
      setRedivide(false)
      setChoices({})
      setRequestId(crypto.randomUUID())
      setPreview(data ?? undefined)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  const title = (key: string) => draft.scenes.find(s => s.id === key)?.title ?? key
  const list = (keys: string[]) => keys.map(title).join('、') || uiText("无")
  const position = (span: SourceSpan | null) => span ? `${span.start + 1}–${span.end}` : uiText("待核对")
  const close = () => { if (!loading) { setPreview(undefined); setError('') } }
  const conflicts = Object.entries(preview?.conflicts ?? {}).flatMap(([id, keys]) => keys.map(key => ({ id, key })))
  const chars = Array.from(preview?.latest_text ?? '')
  const ready = !disabled && preview?.revision === draft.revision && (redivide || (
    conflicts.every(({ id, key }) => choices[id]?.[key]) && preview.unresolved.every(key => {
      const span = reviewed[key]
      return span && span.start >= 0 && span.end <= chars.length && chars.slice(span.start, span.end).join('').trim()
    })))
  const submit = async () => {
    if (!preview || !ready || loading) return
    setLoading(true)
    try {
      await StudioChaptersService.syncStoryboardUnderstanding({ ...scope, xStoryboardWindow,
        requestBody: { request_id: requestId, version: preview.version, redivide, choices: redivide ? {} : choices, reviewed: redivide ? {} : reviewed } })
      const { data } = await StudioChaptersService.storyboardDraft(scope)
      if (data) onUpdate(data)
      close()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setPreview(undefined)
      setError(apiErrorMessage(cause))
    } finally { setLoading(false) }
  }
  return <>
    <Button type="link" aria-label={uiText("预览同步影响")} loading={loading}
      title={uiText("章节依据已更新，当前方案仍沿用原理解")} icon={<SyncOutlined />} onClick={inspect} />
    <Modal centered className="storyboard-decision-dialog" open={!!preview || !!error} title={uiText("章节依据已更新，当前方案仍沿用原理解")} onCancel={close}
      footer={<>
        <Button disabled={loading} onClick={close}>{uiText("暂缓同步")}</Button>
        {preview && !preview.same_text && <Button disabled={loading} onClick={() => setRedivide(!redivide)}>
          {uiText(redivide ? "返回增量同步" : "重新划分")}</Button>}
        {preview && <Button type="primary" danger={redivide} disabled={!ready} loading={loading} onClick={submit}>
          {uiText(preview.same_text ? "同步理解" : redivide ? "确认切换并重新划分" : "增量同步")}</Button>}
      </>}>
      {error && <Alert type="error" message={error} />}
      {preview && redivide && <>
        <Alert type="warning" message={uiText("重新划分将清空本方案的场次、配置、改编和参考，撤下全部成果与等待授权。历史任务保留。")} />
        <p>{uiText("已有成果")} · {list(draft.retained_scene_ids ?? [])}</p>
        <p>{uiText("等待授权")} · {list(draft.waiting_scene_ids ?? [])}</p>
        <p>{preview.latest_text}</p>
      </>}
      {preview && !redivide && <>
        <p>{uiText("直接影响")} · {list(preview.direct)}</p>
        {preview.candidate_losses.length > 0 &&
          <p>{uiText("以下场次的对象候选和暂存修改将失效，请重新提取并核对")} · {list(preview.candidate_losses)}</p>}
        <p>{uiText("承接影响")} · {list(preview.dependent)}</p>
        <p>{uiText("已有成果")} · {list(preview.results)}</p>
        <p>{uiText("等待授权")} · {list(preview.waiting)}</p>
        <p>{uiText("人工决定冲突")} · {Object.entries(preview.conflicts).flatMap(([id, keys]) => keys.map(key => {
          const [start, end] = key.split('-').map(Number)
          return title(id) + '「' + Array.from(draft.raw_text).slice(start, end).join('') + '」'
        })).join('、') || uiText("无")}</p>
        <>
          <p>{uiText("仅更新本方案的理解，撤下受影响的成果与等待授权，不自动生成。")}</p>
          {preview.revision !== draft.revision && <Alert type="warning" message={uiText("方案已变化，请重新预览")} />}
          {conflicts.map(({ id, key }) => {
            const decision = draft.contexts?.[id]?.decisions?.[key]
            const value = decision?.target ? draft.adopted_understanding?.questions?.[key]?.options?.[decision.target]
              : decision?.blank ? uiText("本方案保留留白") : decision?.adaptation
            const [start, end] = key.split('-').map(Number)
            return <div key={id + '/' + key}>
              <p>{title(id)} · {start + 1}–{end}「{Array.from(draft.raw_text).slice(start, end).join('')}」→ {value}</p>
              {(['follow', 'adapt'] as const).map(action => <Button key={action} disabled={loading}
                aria-pressed={choices[id]?.[key] === action} onClick={() => {
                  setRequestId(crypto.randomUUID())
                  setChoices({ ...choices, [id]: { ...choices[id], [key]: action } })
                }}>{choices[id]?.[key] === action && <span aria-hidden>✓ </span>}{uiText(action === 'follow' ? "遵循原意" : "保留为明确改编")}</Button>)}
            </div>
          })}
        </>
        {!preview.same_text && <>
          <p style={{ whiteSpace: 'pre-wrap' }}>{preview.latest_text}</p>
          {preview.unresolved.map(key => {
            const [a, b] = key.split('-').map(Number)
            const span = reviewed[key] ?? { start: -1, end: 0 }
            return <div key={key}>
              <p>{uiText("待核对")} · {a + 1}–{b}「{Array.from(draft.raw_text).slice(a, b).join('')}」</p>
              {(['start', 'end'] as const).map(field => {
                const offset = field === 'start' ? 1 : 0
                const label = uiText(offset ? "新版起始字" : "新版结束字")
                return <Input key={field} type="number" min={1} max={chars.length} aria-label={label}
                  addonBefore={label} value={span[field] + offset || ''} disabled={loading}
                  onChange={event => setReviewed({ ...reviewed, [key]: { ...span, [field]: Number(event.target.value) - offset } })} />
              })}
              {span.start >= 0 && span.end > span.start && <p>→ {chars.slice(span.start, span.end).join('')}</p>}
            </div>
          })}
        </>}
        <strong>{uiText("位置映射")}</strong>
        {draft.scenes.map(scene => <div key={scene.id}>
          {scene.title} · {position(scene.span)} → {position(preview.positions[scene.id])}
          {scene.references?.map((ref, i) => <div key={i}>{uiText("引用")} · {position(ref)} → {position(preview.references[scene.id]?.[i])}</div>)}
        </div>)}
      </>}
    </Modal>
  </>
}

/** 预览的解释与提交时重新核对的版本一致，关闭提示不改动当前依据。 */
function SourceExplanationUpdate({ draft, projectId, chapterId, disabled, onUpdate }: {
  draft: DraftRead; projectId: string; chapterId: string; disabled: boolean; onUpdate: (value: DraftRead) => void
}) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const preview = draft.explanation_update
  if (!preview) return null
  const sync = async () => {
    if (disabled || saving || !await confirmImpact(preview.scene_ids)) return
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.syncStoryboardExplanations({
        xStoryboardWindow, projectId, chapterId, draftId: draft.id, requestBody: {
          version: preview.version, revision: draft.revision, expected_impact: draft.object_impact ?? {},
        },
      })
      if (data) onUpdate(data)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  return <Popover trigger="click" open={open} onOpenChange={setOpen} content={<div className="storyboard-status-details">
    <p>{uiText("当前方案仍沿用原版解释")}</p>
    <strong>{uiText("最新原文补充解释（{{count}}）", { count: preview.notes.length })}</strong>
    {preview.notes.map(note => <p key={note.id}>{note.excerpt && <q>{note.excerpt}</q>} {note.text}</p>)}
    {error && <p role="alert">{error}</p>}
    <Button type="text" onClick={() => setOpen(false)}>{uiText("继续沿用")}</Button>
    <Button type="primary" loading={saving} disabled={disabled} onClick={() => void sync()}>{uiText("同步原文解释")}</Button>
  </div>}>
    <Button type="link">{uiText("原文解释有更新")}</Button>
  </Popover>
}

/** 创建身份先于请求保存，响应未知时只能核实同一次创建。 */
export function ChapterCanvasDrawer({ projectId, chapter, onClose, onDeleted }: Props) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const storageKey = 'chapter-canvas-create:' + JSON.stringify([projectId, chapter.id])
  const [pending, setPending] = useState(() => {
    try { return sessionStorage.getItem(storageKey) } catch { return null }
  })
  const needsSource = !chapter.rawText?.trim()
  const [params, setParams] = useSearchParams()
  const draftId = params.get('draft') === 'new' ? null : params.get('draft')
  const [referencesDirty, setReferencesDirty] = useState(false)
  const [retained, retain] = useState('')
  useEffect(() => retain(''), [draftId])
  const readingDraft = useRef<string>()
  useEffect(() => {
    if (!draftId) readingDraft.current = undefined
  }, [draftId])
  const detailBack = useRef<() => void>()
  const { transition: leave, feedback, retry } = useWorkspaceDraftStatus()
  const destination = useRef<string>()
  const restore = useRef<string>()
  const object = useRef<string>()
  const { state } = useLocation()
  const [localPlan, setPlanId] = useState<string | undefined>(() => !draftId && params.get('prepare') === 'new' ? 'new' : undefined)
  const planId = !draftId && params.get('prepare') !== 'new' && params.get('prepare') || localPlan
  const directionTask = params.get('directionTask') || undefined
  // 新建入口仅消费一次。任务与返回位置保留到主动关闭，刷新时仍由服务端核对标识。
  useEffect(() => {
    if (params.get('prepare') !== 'new') return
    const next = new URLSearchParams(params)
    next.delete('prepare')
    setParams(next, { replace: true, state })
  }, [params, setParams, state])
  const [removal, setRemoval] = useState<{ planId: string; canvasId?: string }>()
  const discard = (id: string, canvasId?: string) => setRemoval({ planId: id, canvasId })
  const [planRefresh, setPlanRefresh] = useState(0)
  const { plans, error: planError } = useShootingPlans(chapter.id, planRefresh)
  const [search, setSearch] = useState(params.get('canvasSearch') || '')
  const [canvasPage, setCanvasPage] = useState<number>()
  const [expanded, setExpanded] = useState(false)
  const q = search.trim()
  const [refresh, setRefresh] = useState(0)
  const [drafts, setDrafts] = useState<StoryboardDraftSummary[]>([])
  useEffect(() => {
    if (draftId) return
    const request = StudioChaptersService.listStoryboardDrafts({ projectId, chapterId: chapter.id })
    void request.then(({ data }) => setDrafts(data ?? [])).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapter.id, draftId, refresh])
  useEffect(() => {
    if (draftId || !drafts.length) return
    const timer = setTimeout(() => setRefresh(value => value + 1), 3000)
    return () => clearTimeout(timer)
  }, [draftId, drafts])
  const matches = q ? drafts.filter(item => item.name.toLowerCase().includes(q.toLowerCase())) : drafts
  const visible = q || expanded ? matches : matches.slice(0, 3)
  const [draft, setDraft] = useState<DraftRead>()
  const openedDraft = draft?.revision && !draft.delivered && draft.id === draftId?.replace(/-/g, '').toLowerCase() ? draft.id : null
  useEffect(() => {
    if (openedDraft) rememberCanvas(projectId, { chapterId: chapter.id, id: openedDraft, kind: 'draft' })
  }, [openedDraft, projectId, chapter.id])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [statusArea, setStatusArea] = useState<HTMLSpanElement | null>(null)
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const create = async () => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const requestId = sessionStorage.getItem(storageKey) || crypto.randomUUID()
      sessionStorage.setItem(storageKey, requestId)
      setPending(requestId)
      const { data } = await StudioChaptersService.chapterCanvasCreate({ projectId, chapterId: chapter.id, requestId })
      if (!data) throw new Error(uiText("创建结果未知"))
      sessionStorage.removeItem(storageKey)
      if (frame.current) navigate(chapterCanvasLocation(projectId, chapter.id, data.id))
    } catch (cause) {
      if (cause instanceof ApiError && [403, 422].includes(cause.status)) {
        sessionStorage.removeItem(storageKey)
        setPending(null)
      }
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  const [editingDivision, setEditingDivision] = useState(false)
  const view = useStoryboardLocation(projectId, chapter.id, draft, params)
  const requestedTask = params.get('task')
  const requestedScene = params.get('scene')
  const deliveredMismatch = !!draft?.delivered && !!requestedTask && !(requestedScene
    ? draft.delivered_tasks?.[requestedScene] === requestedTask
    : Object.values(draft.delivered_tasks || {}).includes(requestedTask))
  const contextId = view?.context
  useEffect(() => {
    if (!draft?.delivered || !draft.canvas_id || deliveredMismatch || draft.id !== draftId?.replace(/-/g, '')) return
    navigate(chapterCanvasLocation(projectId, chapter.id, draft.canvas_id), { replace: true })
  }, [draft, projectId, chapter.id, navigate, draftId, deliveredMismatch])
  const context = draft?.scenes.find(scene => scene.id === contextId)
  const openDraft = (id: string | null, step?: string, detail?: string, replace = false, scene?: string, cross = false, member?: string) => {
    const next = new URLSearchParams(params)
    for (const key of ['mode', 'task', 'question']) next.delete(key)
    for (const [key, value] of Object.entries({ draft: id, step, scene, member, context: detail, cross: cross ? '1' : undefined })) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setError('')
    setParams(next, { replace })
  }
  // 保存响应使用无连字符的 UUID。等价地址切换不能释放再抢占同一份草稿的编辑权。
  // 接管后本场编辑器须重建；跨场列表先保留当前筛选，返回本场时再重建。
  const editor = useStoryboardEditor(projectId, chapter.id, draftId?.replace(/-/g, '').toLowerCase() ?? null, draft, setDraft)
  const sceneReview = useRef(editor.review)
  if (!view?.cross) sceneReview.current = editor.review
  const temporary = useStoryboardTemporary(projectId, chapter.id, draft, editor.readOnly, setDraft)
  const updateDraft = setDraft
  const autosave = useStoryboardAutosave(projectId, chapter.id, draft, editor.readOnly, updateDraft, () => setRefresh(value => value + 1))
  useEffect(() => {
    setDraft(undefined)
    if (!draftId) return
    let active = true
    void openDivision(projectId, chapter.id, draftId).then(value => {
      if (active) setDraft(value)
    }).catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [projectId, chapter.id, draftId, refresh])
  useEffect(() => {
    if (restore.current && !contextId && !view?.cross) {
      const id = restore.current
      queueMicrotask(() => {
        if (restore.current !== id) return
        const target = document.getElementById(id)
        if (target && !target.matches(':disabled')) { target.focus(); restore.current = undefined }
      })
    }
  }, [draftId, drafts, contextId, draft, view?.cross, editor.readOnly])
  useEffect(() => {
    if (draftId && !contextId && !view?.scene && !restore.current) {
      document.querySelector<HTMLButtonElement>('#storyboard-config .resource-editor-page-heading button')?.focus()
    }
  }, [draftId, contextId, view?.scene])
  if (draftId) {
    const status = editor.readOnly ? editor.status ?? autosave.status
      : autosave.feedback ? autosave.status : temporary.status ?? editor.status ?? autosave.status
    const details = editor.notice || autosave.feedback || temporary.feedback
    const confirmed = draft?.stage === 'configure' && !editingDivision
    const step = view?.step
    const pending = draft?.runs?.find(run => run.question)
    const resume = () => {
      if (!draft) return
      const current = currentProgress(draft)
      openDraft(draftId, current.step, current.context, true, current.scene)
    }
    const go = (target: string) => leave(() => openDraft(draftId, target, undefined, false, target === 'division' ? undefined : contextId ?? view?.scene))
    const back = (id = draftId) => {
      restore.current = id === 'new' ? 'chapter-new-canvas' : 'resume-' + id.replace(/-/g, '')
      setDrafts([])
      openDraft(null, undefined, undefined, true)
    }
    const closeContext = (value?: DraftRead) => {
      const repairing = restore.current === 'update-reference-' + contextId
      const exists = contextId && (value ?? draft)?.contexts?.[contextId]?.objects?.some(item => item.id === object.current)
      if (value || !restore.current) restore.current = exists ? 'object-' + object.current : 'context-' + contextId
      if (value) setDraft(value)
      openDraft(draftId, repairing ? 'progress' : step, undefined, true, contextId)
    }
    const openCross = (scene: string, target?: string) => {
      object.current = target ?? (scene === view?.scene ? params.get('member') ?? undefined : undefined)
      openDraft(draftId, 'configure', undefined, false, scene, true, object.current)
    }
    const closeCross = () => leave(() => {
      object.current = undefined
      restore.current = 'storyboard-cross-trigger'
      openDraft(draftId, 'configure', undefined, true, view?.scene)
    })
    const chooseStep = (target: string) => {
      if (target !== step) go(target)
      else if (detailBack.current) detailBack.current()
      else if (context) closeContext()
      else if (view?.cross) closeCross()
    }
    const steps = [
      { id: 'division', label: uiText("场次划分"), enabled: true },
      { id: 'configure', label: uiText("拍摄准备"), enabled: confirmed },
      { id: 'progress', label: uiText("分镜生成"), enabled: confirmed && !!draft?.canvas_id },
    ]
    const lock = editor.readOnly && (!editor.browsing || step === 'division' || !!context)
    const current = steps.findIndex(item => item.id === step)
    return <ResourceEditorFrame id="storyboard-config" actions={<>
      {view && <nav className="storyboard-steps" aria-label={uiText("生成分镜步骤")}>
        {steps.map(({ id, label, enabled }, index) => <Button key={id} type="text" aria-label={label}
          aria-current={step === id ? 'step' : undefined} disabled={!enabled}
          onClick={() => chooseStep(id)}><span>{index + 1}</span>{label}</Button>)}
        <StoryboardMenu menu={{
          selectedKeys: [view.step],
          items: steps.map(({ id, label, enabled }) => ({ key: id, label, disabled: !enabled })),
          onClick: ({ key }) => chooseStep(key),
        }}>
          <Button className="storyboard-step-menu" aria-label={`${current + 1}/3 ${steps[current].label}`}>
            {current + 1}/3 <span className="storyboard-step-title">{steps[current].label}</span>
          </Button>
        </StoryboardMenu>
      </nav>}
      <div className="storyboard-actions" ref={setActions} />
      <Button type="text" icon={<CloseOutlined />} aria-label={uiText("关闭")} onClick={() => leave(onClose)} />
    </>} open drawer
      title={uiText(view?.cross ? "全场对象管理 · {{title}}" : "生成分镜 · {{title}}", { title: chapter.title })} backLabel={uiText("返回")}
      titleExtra={view && <>
        {autosave.heading}
        <span role="status" className="storyboard-status" ref={setStatusArea}>
          {view.cross && !editor.readOnly && feedback ? <span>{feedback}</span> : details ? <Popover key={status} trigger="click" placement="bottomRight" content={
            <div className="storyboard-status-details">{editor.notice}{autosave.feedback}{temporary.feedback}</div>
          }>
            <Button type="link" aria-label={status}>{status}</Button>
          </Popover> : status}
          {view.cross && !editor.readOnly && retry && <Button type="link" onClick={() => void retry()}>{uiText("重试暂存")}</Button>}
          {retained && <Popover trigger="click" content={<Typography.Paragraph className="storyboard-status-details" style={{ whiteSpace: 'pre-wrap' }}
            copyable={{ text: retained, tooltips: [uiText("复制未保存输入"), uiText("正文已复制")] }}>{retained}</Typography.Paragraph>}>
            <Button type="link">{uiText("核对未保存输入")}</Button>
          </Popover>}
          {draft?.explanations_updated && <SourceExplanationUpdate key={draft.id} draft={draft} projectId={projectId}
            chapterId={chapter.id} disabled={editor.readOnly || autosave.blocked || editingDivision || referencesDirty}
            onUpdate={updateDraft} />}
          {draft?.understanding_updated && <PlanSyncPreview key={draft.id} draft={draft} projectId={projectId} chapterId={chapter.id}
            disabled={editor.readOnly || autosave.blocked || editingDivision || referencesDirty} onUpdate={updateDraft} />}
          {editor.takeover}
        </span>
      </>}
      onClose={() => detailBack.current ? detailBack.current() : context ? closeContext() : view?.cross ? closeCross() : leave(back)}>
      {error && <Alert type="error" message={error} />}
      {deliveredMismatch && <Alert type="warning" message={uiText("指定任务未用于交付画布")} />}
      {(deliveredMismatch || error && !draft || draft && !draft.delivered && !view) &&
        <Button onClick={onClose}>{uiText("返回章节列表")}</Button>}
      {draft && !draft.delivered && !view && <Alert type="warning" message={params.has('question')
        ? uiText("指定问题已答复或已不属于当前任务") : params.has('task')
          ? uiText("指定任务已被替换或不属于当前场次") : uiText("指定场次已移除或已重新划分")}
        action={<Button onClick={resume}>{uiText("返回当前进度")}</Button>} />}
      {draft && view && <StoryboardToolAdmission statusArea={statusArea}>
        {confirmed && pending && step !== 'progress' && <Button onClick={() => leave(() => openDraft(draftId, 'progress', undefined, false, pending.scene_id))}>
          {uiText("查看待答复问题")}
        </Button>}

        <StoryboardReadOnly.Provider value={editor.readOnly}>
        <fieldset disabled={lock} className="storyboard-editor-fields"
          onMouseDownCapture={event => { if (lock) event.stopPropagation() }}
          onClickCapture={event => { if (lock) event.stopPropagation() }}
          onKeyDownCapture={event => { if (lock && event.key !== 'Escape') event.stopPropagation() }}>
          {step === 'division' ? <DivisionEditor key={draft.source_version} actions={actions} onUpdate={updateDraft} onConfigure={() => go('configure')} readOnly={editor.readOnly} initial={draft} initialFocus={view.scene} autosave={autosave.saveScenes} blocked={autosave.blocked} projectId={projectId} chapterId={chapter.id}
              onEditing={setEditingDivision} onSaved={(id, stage) => {
                if (stage === 'division') { back(id); return }
                if (id === draftId) setRefresh(value => value + 1)
                openDraft(id, stage ?? 'division', undefined, true)
              }} />
            : <StoryboardGeneration onDeliver={editor.deliver} temporary={temporary} key={draft.id + step + (step === 'configure' ? sceneReview.current : '')} browsing={editor.browsing} retain={retain} sceneId={contextId ?? view.scene}
              readingDraft={readingDraft} initialNotes={readingDraft.current === draft.id} destination={destination}
              onScene={(id, configure, control, member) => {
                if (member) object.current = member
                if (control && step !== 'configure') destination.current = control
                openDraft(draftId, configure ? 'configure' : step, undefined, true, id, false, member)
              }} autosave={autosave.saveScenes} blocked={autosave.blocked || editor.readOnly} draft={draft} projectId={projectId} chapterId={chapter.id}
              referencePanel={context && <StoryboardReferenceEditor key={"references-" + context.id} onDirty={setReferencesDirty}
                readOnly={editor.readOnly || autosave.blocked} projectId={projectId} chapterId={chapter.id}
                onCross={id => leave(() => openCross(context.id, id))}
                focusId={object.current} draft={draft} scene={context} onStaged={setDraft} onBack={closeContext} />}
              referencesDirty={referencesDirty} detailBack={detailBack} progress={step === 'progress'} actions={editor.verifying ? null : actions}
              cross={view.cross} onCross={openCross} questionId={params.get('question')}
              focusId={params.get('member') ?? object.current} onContext={(id, objectId, triggerId) => leave(() => {
                restore.current = triggerId
                object.current = objectId
                if (triggerId === 'update-reference-' + id) openDraft(draftId, 'configure', id, false, id)
                else openDraft(draftId, step, id)
              })}
              onUpdate={(value, started) => {
                setDraft(value)
                const replaced = requestedTask && !value.runs?.some(run => run.task_id === requestedTask)
                const answered = params.has('question') && !value.runs?.some(run =>
                  run.question?.id === params.get('question') || run.question?.independent?.some(card => card.id === params.get('question')))
                if (started || started !== undefined && (replaced || answered)) {
                  openDraft(draftId, 'progress', undefined, true, view.scene)
                }
              }} />}
        </fieldset>
        </StoryboardReadOnly.Provider>
      </StoryboardToolAdmission>}
    </ResourceEditorFrame>
  }
  return <ResourceEditorFrame id="chapter-canvases" open drawer drawerWidth={720}
    title={uiText("画布 · {{title}}", { title: chapter.title })} backLabel={uiText("返回")} onClose={onClose}
    actions={<>
      <Button onClick={() => setPlanId('new')}>{uiText('新建拍摄方案')}</Button>
      <Dropdown trigger={['click']} disabled={saving || !!pending} menu={{
      items: [{ key: 'direct', label: uiText("直接创建") },
        ...(needsSource ? [{ key: 'independent', label: uiText("新建独立画布（不关联章节）") }] : [])],
      onClick: ({ key }) => {
        if (key === 'independent') navigate(`/canvases/${crypto.randomUUID()}`, { state: { canvasDraft: true } })
        else void create()
      },
    }}><Button id="chapter-new-canvas" type="primary">{uiText("新建画布")}</Button></Dropdown></>}>
    <div ref={frame} onKeyDown={event => {
      // 弹窗入场时焦点还在列表按钮上，Escape 只退出损失预览。
      if (removal && event.key === 'Escape') {
        event.stopPropagation()
        setRemoval(undefined)
      }
    }}>
      {removal && <DiscardPlan chapterId={chapter.id} {...removal} close={() => setRemoval(undefined)}
        onDeleted={() => { setRemoval(undefined); setPlanRefresh(value => value + 1); onDeleted() }} />}
      {planId && <OpenShootingPlan discard={discard} key={planId} directionTask={directionTask} chapterId={chapter.id} planId={planId}
        close={() => {
          setPlanId(undefined)
          setPlanRefresh(value => value + 1)
          if (params.has('prepare')) {
            const next = new URLSearchParams(params)
            next.delete('prepare')
            next.delete('directionTask')
            setParams(next, { replace: true, state })
          }
        }}
        edit={(panel, savedId, focus) => {
          const back = new URLSearchParams(params)
          back.set('canvasSearch', search)
          if (savedId) back.set('prepare', savedId)
          setParams({ tab: 'chapters', edit: chapter.id, panel }, {
            state: { canvasReturn: back.toString(), returnPlan: savedId, designFocus: focus, scriptReturn: state?.scriptReturn },
          })
        }} />}
      {error && <Alert type="error" message={error} />}
      {pending && <Button loading={saving} onClick={() => void create()}>{uiText("核实创建结果")}</Button>}
      <Input allowClear aria-label={uiText("搜索画布名称")} placeholder={uiText("搜索画布名称")}
        value={search} onChange={event => { setSearch(event.target.value); setCanvasPage(undefined) }} />
      <ShootingPlanList discard={discard} chapterId={chapter.id} plans={plans} error={planError} open={setPlanId} q={q} draftCount={matches.length}>
        {!!matches.length && <section aria-label={uiText("创建中")}>
          <div className="chapter-canvas-heading">
            <strong>{uiText("创建中")}</strong><span>{matches.length}</span>
            {!q && matches.length > 3 && <Button type="link" size="small" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>{expanded ? uiText("收起") : uiText("查看全部")}</Button>}
          </div>
          <div className="chapter-canvas-draft-items">
            {visible.map(item => <ChapterCanvasRow key={item.id} id={"resume-" + item.id} name={item.name}
              actions={!item.delivering && <ChapterCanvasActions projectId={projectId} chapterId={chapter.id} item={item} draft
                onChanged={() => setRefresh(value => value + 1)} />}
              detail={item.progress || (item.analysis_status === 'succeeded' ? uiText("待确认划分")
                : item.analysis_status === 'queued' || item.analysis_status === 'running' ? uiText("正在智能划分")
                  : item.analysis_status === 'failed' ? uiText("智能划分失败")
                    : item.stage === 'division' ? uiText("划分场次") : uiText("配置分镜"))}
              onClick={() => openDraft(item.id)} />)}
          </div>
        </section>}
      </ShootingPlanList>
      <ChapterCanvasList discard={discard} plans={plans} open={setPlanId} refresh={planRefresh} onRenamed={() => setPlanRefresh(value => value + 1)}
        draftIds={drafts.map(item => item.id).sort().join(',')} initialPage={canvasPage} onPage={setCanvasPage} key={q} q={q} onDeleted={onDeleted} projectId={projectId} chapterId={chapter.id} />
    </div>
  </ResourceEditorFrame>
}
