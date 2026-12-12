import { useStoryboardImpact } from './useStoryboardImpact'
import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Modal, Radio, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioGenerationCanvasesService, StudioChaptersService, type CanvasModelOption, type DraftRead } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { useCanvasModelDetails } from '../generationCanvas/useCanvasModelDetails'

export function VideoModelPicker({ model, onChange }: { model?: string | null; onChange: (id: string | null) => void }) {
  const uiText = useUiText()
  const [models, setModels] = useState<CanvasModelOption[]>([])
  const [error, setError] = useState('')
  const { details, read } = useCanvasModelDetails()
  useEffect(() => {
    let active = true
    const load = async () => {
      let cursor
      const options: CanvasModelOption[] = []
      do {
        const { data } = await StudioGenerationCanvasesService.canvasModelOptions({ category: 'video', cursor })
        if (!active) return
        options.push(...data?.items || [])
        cursor = data?.next_cursor
      } while (cursor)
      setModels(options)
    }
    void load().catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [])
  useEffect(() => { if (model) void read(model) }, [model, read])
  const detail = model ? details.get(model) : undefined
  const capability = detail?.option?.capability
  const modes = Object.values(capability?.video_modes ?? {}).filter(mode => mode.supported !== false)
  const ratios = [...new Set([...(capability?.ratios ?? []), ...modes.flatMap(mode => mode.ratios ?? [])])]
  const resolutions = [...new Set(modes.flatMap(mode => Object.keys(mode.duration_by_resolution ?? {})))]
  return <>
    <Space wrap>
      <Select aria-label={uiText("视频模型")} style={{ width: 230 }} value={model || undefined}
        placeholder={uiText("仅生成分镜设计")} onChange={onChange}
        options={models.map(item => ({ value: item.id, label: item.name, disabled: item.disabled }))} />
      <Button onClick={() => onChange(null)}>{uiText("仅生成分镜设计")}</Button>
    </Space>
    {error && <Alert type="error" message={error} />}
    {detail && !capability && <Alert type="warning" message={uiText("模型能力不可用，请重新选择")} />}
    {capability && <p>{uiText("支持比例")} {ratios.join('、') || uiText("未声明")}
      {!!resolutions.length && <> · {uiText("分辨率")} {resolutions.join('、')}</>}
      {capability.min_seconds != null && capability.max_seconds != null && <> · {capability.min_seconds}–{capability.max_seconds} {uiText("秒")}</>}
    </p>}
  </>
}

export function BatchVideoModelDialog({ draft, projectId, chapterId, onClose, onSaved }: {
  draft: DraftRead; projectId: string; chapterId: string; onClose: () => void; onSaved: (draft: DraftRead) => void
}) {
  const uiText = useUiText()
  const [model, setModel] = useState<string | null>(null)
  const [overwrite, setOverwrite] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const confirmImpact = useStoryboardImpact(draft)
  const defaults = selected.filter(scene => !draft.contexts?.[scene.id]?.individual_model)
  const targets = overwrite ? selected : defaults
  const affected = new Set<string>()
  for (const scene of selected) {
    if ((targets.includes(scene) && (draft.contexts?.[scene.id]?.model_id ?? null) !== model)
      || (scene.predecessor_id && affected.has(scene.predecessor_id))) affected.add(scene.id)
  }
  const rerun = draft.scenes.filter(scene => affected.has(scene.id) && draft.runs?.some(run => run.scene_id === scene.id))
  const save = async () => {
    setSaving(true)
    try {
      if (!await confirmImpact(targets.filter(item => affected.has(item.id) &&
        (draft.contexts?.[item.id]?.model_id ?? null) !== model).map(item => item.id))) { setSaving(false); return }
      const { data } = await StudioChaptersService.applyStoryboardVideoModel({ xStoryboardWindow, projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, model_id: model, overwrite } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      onSaved(data)
      onClose()
    } catch (cause) { setError(apiErrorMessage(cause)); setSaving(false) }
  }
  return <Modal open zIndex={2000} title={uiText("应用到所选场次")} okText={uiText("确认应用")} cancelText={uiText("取消")}
    onCancel={() => { if (!saving) onClose() }} confirmLoading={saving} okButtonProps={{ disabled: !targets.length }} onOk={() => void save()}>
    <VideoModelPicker model={model} onChange={setModel} />
    <Radio.Group value={overwrite} onChange={event => setOverwrite(event.target.value)}>
      <Radio value={false}>{uiText("仅未单独配置（{{count}} 场）", { count: defaults.length })}</Radio>
      <Radio value={true}>{uiText("覆盖全部所选（{{count}} 场）", { count: selected.length })}</Radio>
    </Radio.Group>
    <p>{uiText("应用范围")} · {targets.map(scene => scene.title).join('、') || uiText("无")}</p>
    {overwrite && <p>{uiText("所选场次的单独设置将被清除")}</p>}
    {!!rerun.length && <Alert type="warning" message={uiText("需要重新生成")} description={rerun.map(scene => scene.title).join('、')} />}
    {error && <Alert type="error" message={error} />}
  </Modal>
}
