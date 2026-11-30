import { useUiText } from '../../../uiText'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Alert, Button, Dropdown, Input, Modal, Space, Spin } from 'antd'
import { MoreOutlined, PlusOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { ApiError, LlmService, StudioDirectingService as Directing } from '../../../services/generated'
import type { SceneCanvasCreate, StoryboardBasis, StoryboardRequest } from '../../../services/generated'
import { workbenchManagementLocation } from './chapterNavigation'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { StoryboardBasisPreview } from './StoryboardBasisPreview'
import { StoryboardVideoCapabilities } from './StoryboardVideoCapabilities'
import { CanvasModelSelect } from '../generationCanvas/CanvasModelSelect'
import { useCanvasModelDetails } from '../generationCanvas/useCanvasModelDetails'
import './workbench-canvas-creation.css'
import { useWorkspaceDraft, useWorkspaceDraftStatus } from './WorkspaceDrafts'

type Intent = { kind: 'storyboard'; body: StoryboardRequest } | { kind: 'blank'; body: SceneCanvasCreate }
type Kind = Intent['kind']
type Draft = { kind: Kind; defaultName: string; name: string; modelId?: string | null }

function defaultCanvasName() {
  const date = new Date()
  const pair = (number: number) => String(number).padStart(2, '0')
  return `分镜画布-${date.getFullYear()}${pair(date.getMonth() + 1)}${pair(date.getDate())}-${pair(date.getHours())}${pair(date.getMinutes())}${pair(date.getSeconds())}`
}

function savedIntent(key: string): Intent | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null') as Intent | null
    return value?.body.request_id && (value.kind === 'blank' || value.kind === 'storyboard') ? value : undefined
  } catch { return undefined }
}

/** 固定请求身份后提交；离开配置不取消后台任务。 */
export function WorkbenchCanvasCreation({ projectId, chapterId, sequenceId, editable, actionHost, onAccepted, onReviewSource }: {
  projectId: string; chapterId: string; sequenceId: string; editable: boolean
  actionHost: HTMLDivElement | null; onAccepted: (canvasId: string, taskId?: string) => void
  onReviewSource: () => void
}) {
  const uiText = useUiText()
  const scope = { projectId, chapterId, sequenceId }
  const navigate = useNavigate()
  const nameId = useId(), modelField = useId()
  const { details, read: readModel } = useCanvasModelDetails()
  const [defaultModel, setDefaultModel] = useState<{ id?: string; failed?: boolean }>()
  const key = 'jellyfish:management-canvas-submission:' + JSON.stringify([projectId, chapterId, sequenceId])
  const [pending, setPending] = useState(() => savedIntent(key))
  const [draft, setDraft] = useState<Draft>()
  const [menuOpen, setMenuOpen] = useState(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const [basis, setBasis] = useState<StoryboardBasis>()
  const [basisLoading, setBasisLoading] = useState(false)
  const [basisError, setBasisError] = useState('')
  const [useSaved, setUseSaved] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false), sending = useRef(false)
  const needsBasis = draft?.kind === 'storyboard'
  const modelId = draft?.modelId === undefined ? defaultModel?.id : draft.modelId ?? undefined
  const modelDetail = modelId ? details.get(modelId) : undefined
  const modelAvailable = modelDetail?.option?.category === 'video' && !!modelDetail.option.capability
  const modelReady = (draft?.modelId !== undefined || !!defaultModel) && (!modelId || modelAvailable)
  const dirty = !!draft && !pending && (draft.name !== draft.defaultName || needsBasis &&
    (useSaved || draft.modelId !== undefined && modelId !== defaultModel?.id))
  const { pendingNavigation } = useWorkspaceDraftStatus()
  const transition = useWorkspaceDraft({ name: uiText("分镜画布配置"), dirty, busy: submitting, discard: () => setDraft(undefined) })

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!needsBasis) return
    let active = true
    setBasis(undefined); setBasisError(''); setBasisLoading(true); setUseSaved(false)
    const request = Directing.directingStoryboardBasis({ projectId, chapterId, sequenceId })
    void request.then(response => {
      if (!active) return
      if (!response.data) throw new Error(uiText("无法读取分镜依据"))
      setBasis(response.data)
    }).catch(cause => { if (active) setBasisError(apiErrorMessage(cause)) })
      .finally(() => { if (active) setBasisLoading(false) })
    return () => { active = false; request.cancel() }
  }, [uiText, projectId, chapterId, sequenceId, needsBasis])

  useEffect(() => {
    if (!needsBasis) return
    let active = true
    const request = LlmService.getModelSettingsApiV1LlmModelSettingsGet()
    void request.then(async ({ data }) => {
      const id = data?.default_video_model_id ?? undefined
      const option = id ? await readModel(id) : undefined
      if (active) setDefaultModel({ id: option?.category === 'video' && option.capability ? id : undefined })
    }).catch(() => { if (active) setDefaultModel({ failed: true }) })
    return () => { active = false; request.cancel() }
  }, [needsBasis, readModel])

  const start = (kind: Kind) => {
    const name = defaultCanvasName()
    setDefaultModel(undefined); setUseSaved(false); setDraft({ kind, defaultName: name, name })
    setError('')
  }
  const submit = async (intent: Intent) => {
    if (sending.current) return
    const clear = () => {
      try {
        if (savedIntent(key)?.body.request_id === intent.body.request_id) localStorage.removeItem(key)
      } catch { /* 原请求仍可安全核实。 */ }
      if (mounted.current) setPending(savedIntent(key))
    }
    try {
      const previous = savedIntent(key)
      if (previous && previous.body.request_id !== intent.body.request_id) {
        setPending(previous)
        throw new Error(uiText("请先核实此前的画布提交"))
      }
      localStorage.setItem(key, JSON.stringify(intent))
    } catch (cause) { setError(apiErrorMessage(cause)); return }
    sending.current = true
    setSubmitting(true); setPending(intent); setError('')
    try {
      const submitted = intent.kind === 'storyboard'
        ? (await Directing.directingStoryboardSubmit({ ...scope, requestBody: intent.body })).data : undefined
      const id = intent.kind === 'storyboard' ? submitted?.canvas_id
        : (await Directing.directingSceneCanvasCreate({ ...scope, requestBody: intent.body })).data?.id
      if (!id) throw new Error(uiText("画布提交结果待核实"))
      clear()
      if (!mounted.current) return
      setDraft(undefined)
      onAccepted(id, submitted?.interactive ? submitted.task_id : undefined)
    } catch (cause) {
      if (cause instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(cause.status)) {
        clear()
        if (mounted.current && !draft) {
          const restoredName = intent.body.name?.trim() || defaultCanvasName()
          const restoredModel = intent.kind === 'storyboard' ? intent.body.production_model_id ?? null : undefined
          setDraft({ kind: intent.kind, name: restoredName, defaultName: restoredName, modelId: restoredModel })
          if (restoredModel) void readModel(restoredModel)
        }
        if (mounted.current && cause.status === 409 && intent.kind === 'storyboard') {
          setBasis(undefined); setUseSaved(false)
        }
      }
      if (mounted.current) setError(cause instanceof ApiError && cause.status === 409 && intent.kind === 'storyboard' ? uiText("依据已变化，请关闭后重新打开核对。") : apiErrorMessage(cause))
    } finally {
      sending.current = false
      if (mounted.current) setSubmitting(false)
    }
  }
  const title = uiText(needsBasis ? '生成新分镜画布' : '新建空白画布')
  const eligible = !needsBasis || !!basis && !basis.preparation_stale
    && (!basis.object_task_active || basis.preparation_revision > 0 && useSaved) && modelReady
  const change = (values: Partial<Draft>) => setDraft(current => current && { ...current, ...values })
  const confirm = async () => {
    if (!editable || !draft || !eligible || pending || sending.current) return
    const body = { name: draft.name.trim() || draft.defaultName, request_id: crypto.randomUUID() }
    if (draft.kind === 'blank') await submit({ kind: 'blank', body })
    else if (basis) await submit({ kind: 'storyboard', body: { ...body, mode: 'complete', interactive: true,
      pending_modality: 'video', basis_token: basis.token, use_saved_objects: basis.object_task_active && useSaved,
      ...(modelId ? { production_model_id: modelId } : {}) } })
  }
  const close = () => {
    if (submitting) return
    transition(() => { setDraft(undefined); setError(''); if (draft?.kind === 'blank') requestAnimationFrame(() => moreButton.current?.focus()) })
  }
  const leave = (action: () => void) => transition(() => { setDraft(undefined); action() })
  const actions = <Space wrap>
    {pending ? !draft && <Button type="primary" loading={submitting} onClick={() => void submit(pending)}>{uiText("核实提交")}</Button>
      : <>
        <Button type="primary" icon={<PlusOutlined aria-hidden />} disabled={!editable || !!draft} onClick={() => start('storyboard')}>{uiText("生成新分镜画布")}</Button>
        <Dropdown trigger={['click']} open={menuOpen} onOpenChange={setMenuOpen} menu={{ items: [
          { key: 'blank', label: uiText("新建空白画布"), disabled: !editable || !!draft, onClick: () => {
            setMenuOpen(false)
            requestAnimationFrame(() => start('blank'))
          } },
        ] }}>
          <Button ref={moreButton} aria-label={uiText("画布更多操作")} icon={<MoreOutlined />} disabled={!editable || !!draft}>{uiText("更多")}</Button>
        </Dropdown>
      </>}
  </Space>
  return <>
    {actionHost && (editable || pending) && createPortal(actions, actionHost)}
    {pending && !draft && !submitting && <Alert type="warning" showIcon message={uiText("画布提交结果待核实，将使用原请求身份。")} />}
    {!draft && error && <Alert type="error" showIcon message={error} />}
    <Modal wrapClassName="canvas-creation-wrap" className={`canvas-creation-dialog${needsBasis ? ' canvas-creation-storyboard' : ''}`} title={title} width={720} centered open={!!draft} destroyOnHidden
      maskClosable={false} closable={!submitting} keyboard={!submitting && !pendingNavigation} onCancel={close}
      footer={<Space wrap>
        <Button aria-label={uiText("取消")} disabled={submitting} onClick={close}>{uiText("取消")}</Button>
        {pending ? <Button type="primary" loading={submitting} onClick={() => void submit(pending)}>{submitting ? uiText("正在提交") : uiText("核实提交")}</Button>
          : <Button type="primary" loading={submitting} disabled={!eligible || !editable || needsBasis && basisLoading} onClick={() => void confirm()}>{needsBasis ? uiText("开始生成") : uiText("创建画布")}</Button>}
      </Space>}>
      {error && <Alert type="error" showIcon message={error} />}
      {pending && !submitting && <Alert type="warning" showIcon message={uiText("提交结果待核实，请核实原请求，避免重复生成。")} />}
      {draft && <div className="canvas-creation-fields">
        <fieldset disabled={submitting || !!pending}>
          <label htmlFor={nameId}>{uiText("画布名称")}</label>
          <Input id={nameId} value={draft.name} maxLength={255} onChange={event => change({ name: event.target.value })} />
          {needsBasis && <>
            <label htmlFor={modelField}>{uiText("视频模型")}</label>
            <CanvasModelSelect id={modelField} category="video" value={modelId} modelName={modelDetail?.option?.name}
              disabled={submitting || !!pending} allowClear placeholder={uiText("选择视频模型")}
              onChange={id => { change({ modelId: id ?? null }); if (id) void readModel(id) }} />
            <StoryboardVideoCapabilities capability={modelDetail?.option?.capability} />
            {modelId && modelDetail && !modelAvailable && <p role="alert">{uiText("该模型不可用，请重新选择或清空。")}</p>}
            {!modelId && (defaultModel || draft.modelId === null) && <p>{defaultModel?.failed
              ? uiText("默认模型读取失败。可手动选择，也可先生成分镜设计。")
              : uiText("未选择模型时先生成分镜设计，稍后可为当前画布规划制作片段。")}</p>}
          </>}
          <p>{needsBasis ? uiText("开始生成即授权将通过审查的完整分镜自动保存到这张新画布。")
            : uiText("画布从本场已确认摘录开始，保留固定原文卡片。")}</p>
        </fieldset>
        {needsBasis && (basisLoading ? <Spin aria-label={uiText("正在读取分镜依据")} /> : basis
          ? <StoryboardBasisPreview basis={basis} compact readOnly={!!pending || submitting} useSaved={useSaved} onUseSaved={setUseSaved}
            onOpenSource={() => leave(onReviewSource)} onOpenObjects={() => leave(() => navigate(workbenchManagementLocation(projectId, chapterId, sequenceId, 'objects')))} />
          : <Alert type="warning" showIcon message={basisError || uiText("请关闭后重新打开核对本次采用依据")} />)}
      </div>}
    </Modal>
  </>
}
