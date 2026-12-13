import { useStoryboardImpact } from './useStoryboardImpact'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Modal, Radio, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioGenerationCanvasesService, StudioChaptersService, type CanvasModelOption, type DraftRead, type DraftScene } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { VIDEO_MODES } from '../models/MediaCapabilityFields'
import { useCanvasModelDetails } from '../generationCanvas/useCanvasModelDetails'

export function VideoModelPicker({ model, onChange }: { model?: string | null; onChange: (id: string | null) => void }) {
  const uiText = useUiText()
  const [models, setModels] = useState<CanvasModelOption[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const load = async () => {
      let cursor
      const options: CanvasModelOption[] = []
      do {
        const { data } = await StudioGenerationCanvasesService.canvasModelOptions({ category: 'video', videoPlanning: true, cursor })
        if (!active) return
        options.push(...data?.items || [])
        cursor = data?.next_cursor
      } while (cursor)
      setModels(options)
    }
    void load().catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [])
  return <>
    <Space wrap>
      <Select aria-label={uiText("视频模型")} style={{ width: 230 }} value={model || undefined}
        placeholder={uiText("仅生成分镜设计")} onChange={onChange}
        options={models.map(item => ({ value: item.id, label: item.disabled ? item.name + ' · ' + uiText("缺少视频时长配置") : item.name, disabled: item.disabled }))} />
      <Button onClick={() => onChange(null)}>{uiText("仅生成分镜设计")}</Button>
    </Space>
    {error && <Alert type="error" message={error} />}
    <VideoModelInfo model={model} />
  </>
}

export function VideoModelInfo({ model, compact }: { model?: string | null; compact?: boolean }) {
  const uiText = useUiText()
  const { details, read } = useCanvasModelDetails(true)
  useEffect(() => { if (model) void read(model) }, [model, read])
  const detail = model ? details.get(model) : undefined
  const capability = detail?.option?.capability
  const modes = VIDEO_MODES.filter(([key]) => capability?.video_modes?.[key]?.supported)
  const ratios = [...new Set([...(capability?.ratios ?? []), ...modes.flatMap(([key]) => capability?.video_modes?.[key]?.ratios ?? [])])]
  if (!model) return <p>{uiText("保留镜头和预计时长，不创建视频生成卡。")}</p>
  const duration = capability?.min_seconds != null && capability.max_seconds != null
    ? `${capability.min_seconds}–${capability.max_seconds} ${uiText("秒")}` : ''
  const timings = modes.flatMap(([key, label]) => {
    const values = Object.entries(capability?.video_modes?.[key]?.duration_by_resolution ?? {}).map(([resolution, value]) => {
      const seconds = Array.isArray(value) ? value.join('、') : value.min_seconds + '–' + value.max_seconds
      return resolution + ' ' + seconds + ' ' + uiText("秒")
    })
    return values.length ? [<div key={key}>{uiText(label)} · {values.join(' / ')}</div>] : []
  })
  const parameters = <>
    <div>{uiText("支持比例")} {ratios.join('、') || uiText("未声明")}</div>
    <div>{modes.map(([, label]) => uiText(label)).join('、')}</div>
  </>
  if (compact && capability) return <>
    {duration ? <div>{duration}</div> : timings}
    <details>
      <summary>{uiText("更多能力")}</summary>
      {parameters}
      {duration && timings}
      <p>{uiText("按目标模型规划分镜并预设视频生成卡，本步不会生成视频。")}</p>
    </details>
  </>
  return <>
    <p>{uiText("按目标模型规划分镜并预设视频生成卡，本步不会生成视频。")}</p>
    {detail && !capability && <Alert type="warning" message={uiText("模型能力不可用，请重新选择")} />}
    {capability && <>{parameters}{duration}{timings}</>}
  </>
}

export function StoryboardVideoModelDialog({ scene, draft, projectId, chapterId, onClose, onSaved }: {
  scene?: DraftScene; draft: DraftRead; projectId: string; chapterId: string; onClose: () => void; onSaved: (draft: DraftRead) => void
}) {
  const uiText = useUiText()
  const [model, setModel] = useState<string | null>(scene ? draft.contexts?.[scene.id]?.model_id ?? null : null)
  const [overwrite, setOverwrite] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const confirmImpact = useStoryboardImpact(draft)
  const defaults = selected.filter(scene => !draft.contexts?.[scene.id]?.individual_model)
  const targets = scene ? [scene] : overwrite ? selected : defaults
  const changed = targets.filter(item => (draft.contexts?.[item.id]?.model_id ?? null) !== model)
  const save = async () => {
    setSaving(true)
    try {
      if (!await confirmImpact(changed.map(item => item.id))) { setSaving(false); return }
      const { data } = await StudioChaptersService.applyStoryboardVideoModel({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, model_id: model, scene_id: scene?.id, overwrite } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onSaved(data)
      onClose()
    } catch (cause) { setError(apiErrorMessage(cause)); setSaving(false) }
  }
  return <Modal open zIndex={2000} title={scene ? uiText("改选目标视频模型") : uiText("设置目标视频模型")} okText={uiText("确认应用")} cancelText={uiText("取消")}
    onCancel={() => { if (!saving) onClose() }} confirmLoading={saving} okButtonProps={{ disabled: !targets.length }} onOk={() => void save()}>
    <VideoModelPicker model={model} onChange={setModel} />
    {!scene && <Radio.Group value={overwrite} onChange={event => setOverwrite(event.target.value)}>
      <Radio value={false}>{uiText("仅未单独设置（{{count}} 场）", { count: defaults.length })}</Radio>
      <Radio value={true}>{uiText("覆盖全部所选（{{count}} 场）", { count: selected.length })}</Radio>
    </Radio.Group>}
    <p>{uiText("应用范围")} · {targets.map(scene => scene.title).join('、') || uiText("无")}</p>
    {overwrite && <p>{uiText("所选场次的单独设置将被清除")}</p>}
    {error && <Alert type="error" message={error} />}
  </Modal>
}
