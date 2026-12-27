import { useStoryboardImpact } from './useStoryboardImpact'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Input, Modal, Radio, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioGenerationCanvasesService, StudioChaptersService, type CanvasModelOption, type DraftRead, type DraftScene } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { VIDEO_MODES } from '../models/MediaCapabilityFields'
import { useCanvasModelDetails } from '../generationCanvas/useCanvasModelDetails'

export function VideoModelPicker({ model, onChange, single, saving, planningOnly, required }: {
  model: string | null; onChange: (id: string | null) => void; single: boolean; saving: boolean; planningOnly?: boolean; required?: boolean
}) {
  const uiText = useUiText()
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(model)
  const [retry, setRetry] = useState(0)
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
  }, [retry])
  const failure = error && <Alert type="error" message={error}
    action={<Button onClick={() => { setError(''); setRetry(retry + 1) }}>{uiText("重试")}</Button>} />
  if (single) return <>
    <Input allowClear aria-label={uiText("搜索视频模型")} placeholder={uiText("搜索视频模型")}
      value={query} onChange={event => setQuery(event.target.value)} />
    {!required && <Button block type="text" aria-pressed={!model} disabled={saving}
      onFocus={() => setPreview(null)} onMouseEnter={() => setPreview(null)}
      onClick={() => onChange(null)}>{uiText("仅生成分镜设计")}</Button>}
    {failure}
    <div style={{ maxHeight: '30dvh', overflowY: 'auto' }}>
      {models.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase())).map(item =>
        <div key={item.id} style={{ display: 'flex' }} onMouseEnter={() => setPreview(item.id)}
          onFocus={() => setPreview(item.id)}>
          <Button type="text" block disabled={saving || item.disabled} aria-pressed={item.id === model}
            onClick={() => onChange(item.id)} style={{ minWidth: 0, justifyContent: 'start' }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</span>
            {item.disabled && uiText("缺少视频时长配置")}
          </Button>
          <Button type="link" aria-label={uiText("查看能力 · {{name}}", { name: item.name })}
            onClick={() => setPreview(item.id)}>{uiText("更多能力")}</Button>
        </div>)}
    </div>
    <strong>{models.find(item => item.id === preview)?.name || (!preview && uiText("仅生成分镜设计"))}</strong>
    <VideoModelInfo model={preview} planningOnly={planningOnly} />
  </>
  return <>
    <Space wrap>
      <Select aria-label={uiText("视频模型")} style={{ width: 230 }} value={model || undefined}
        placeholder={uiText("仅生成分镜设计")} onChange={onChange}
        options={models.map(item => ({ value: item.id, label: item.disabled ? item.name + ' · ' + uiText("缺少视频时长配置") : item.name, disabled: item.disabled }))} />
      <Button onClick={() => onChange(null)}>{uiText("仅生成分镜设计")}</Button>
    </Space>
    {failure}
    <VideoModelInfo model={model} />
  </>
}

export function VideoModelInfo({ model, compact, planningOnly }: { model?: string | null; compact?: boolean; planningOnly?: boolean }) {
  const uiText = useUiText()
  const { details, read } = useCanvasModelDetails(true)
  useEffect(() => { if (model) void read(model) }, [model, read])
  const detail = model ? details.get(model) : undefined
  const capability = detail?.option?.capability
  const modes = VIDEO_MODES.filter(([key]) => capability?.video_modes?.[key]?.supported)
  const ratios = [...new Set([...(capability?.ratios ?? []), ...modes.flatMap(([key]) => capability?.video_modes?.[key]?.ratios ?? [])])]
  if (!model) return <p>{uiText("保留镜头和预计时长，不创建视频生成卡。")}</p>
  const duration = typeof capability?.min_seconds === 'number' && typeof capability.max_seconds === 'number'
    ? `${capability.min_seconds}–${capability.max_seconds} ${uiText("秒")}` : ''
  const timings = modes.map(([key, label]) => {
    const values = Object.entries(capability?.video_modes?.[key]?.duration_by_resolution ?? {}).map(([resolution, value]) => {
      const seconds = Array.isArray(value) ? value.join('、') : value.min_seconds + '–' + value.max_seconds
      return resolution + ' ' + seconds + ' ' + uiText("秒")
    })
    return <div key={key}>{uiText(label)} · {values.length ? values.join(' / ') :
      uiText("分辨率") + ' ' + uiText("未声明")}</div>
  })
  const parameters = <>
    <div>{uiText("支持比例")} {ratios.join('、') || uiText("未声明")}</div>
    <div>{modes.map(([, label]) => uiText(label)).join('、') || uiText("未声明")}</div>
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
    <p>{planningOnly ? (detail?.option?.name || model) + ' · ' + uiText("仅核对规划能力，不创建视频卡或调用视频服务。")
      : uiText("按目标模型规划分镜并预设视频生成卡，本步不会生成视频。")}</p>
    {detail && !capability && <Alert type="warning" message={detail.failed ? uiText("能力读取失败，已保留选择")
      : detail.option?.unavailable_reason === 'model_not_found' ? uiText("目标模型已删除，请换模或仅做设计")
      : detail.option?.category !== 'video' ? uiText("所选模型不是视频模型，请换模或仅做设计")
      : uiText("缺少视频时长配置")}
      action={detail.failed && model && <Button onClick={() => void read(model)}>{uiText("重试")}</Button>} />}
    {capability && <>{parameters}{duration}{timings}</>}
  </>
}

export function StoryboardVideoModelDialog({ scene, draft, projectId, chapterId, onClose, onSaved }: {
  scene?: DraftScene; draft: DraftRead; projectId: string; chapterId: string; onClose: () => void; onSaved: (draft: DraftRead) => void
}) {
  const uiText = useUiText()
  const current = scene ? draft.contexts?.[scene.id] : undefined
  const [model, setModel] = useState(current?.model_id ?? null)
  const [failed, setFailed] = useState<string | null>()
  const { read } = useCanvasModelDetails(true)
  const [overwrite, setOverwrite] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const confirmImpact = useStoryboardImpact(draft)
  const defaults = selected.filter(scene => !draft.contexts?.[scene.id]?.individual_model)
  const targets = scene ? [scene] : overwrite ? selected : defaults
  const save = async (choice: string | null, pin = false) => {
    if (saving) return
    if (scene && choice === model && !pin) return onClose()
    setSaving(true)
    setError('')
    try {
      if (scene && choice && !(await read(choice))?.capability) throw new Error(uiText("模型能力不可用，请重新选择"))
      const changed = targets.filter(item => (draft.contexts?.[item.id]?.model_id ?? null) !== choice)
      if (!await confirmImpact(changed.map(item => item.id))) return
      const { data } = await StudioChaptersService.applyStoryboardVideoModel({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, model_id: choice, scene_id: scene?.id, overwrite } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onSaved(data)
      onClose()
    } catch (cause) {
      setFailed(choice)
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  return <Modal open zIndex={2000} title={scene ? uiText("改选目标视频模型") : uiText("设置目标视频模型")} okText={uiText("确认应用")} cancelText={uiText("取消")}
    onCancel={() => { if (!saving) onClose() }} confirmLoading={saving} okButtonProps={{ disabled: !targets.length }} onOk={() => void save(model)}
    footer={scene ? <Button disabled={saving} onClick={onClose}>{uiText("取消")}</Button> : undefined}>
    {scene && <p>{current?.model_name || uiText("仅生成分镜设计")} · {current?.individual_model
      ? uiText("单独设置") : current?.batch_model ? uiText("批量设置") : uiText("初始预选")}
      {!current?.individual_model && <Button type="link" disabled={saving}
        onClick={() => void save(model, true)}>{uiText("设为单独设置")}</Button>}
    </p>}
    <VideoModelPicker model={model} single={!!scene} saving={saving} onChange={scene ? choice => void save(choice) : setModel} />
    {!scene && <Radio.Group value={overwrite} onChange={event => setOverwrite(event.target.value)}>
      <Radio value={false}>{uiText("仅未单独设置（{{count}} 场）", { count: defaults.length })}</Radio>
      <Radio value={true}>{uiText("覆盖全部所选（{{count}} 场）", { count: selected.length })}</Radio>
    </Radio.Group>}
    <p>{uiText("应用范围")} · {targets.map(scene => scene.title).join('、') || uiText("无")}</p>
    {overwrite && <p>{uiText("所选场次的单独设置将被清除")}</p>}
    {error && <Alert type="error" message={error} action={scene && failed !== undefined &&
      <Button onClick={() => void save(failed, true)}>{uiText("重试保存")}</Button>} />}
  </Modal>
}
