import { useId, useRef, useState } from 'react'
import { Alert, Button, Space } from 'antd'
import { ApiError, StudioDirectingService as Directing, type StoryboardProductionRequest, type StoryboardTaskRead } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { StoryboardVideoCapabilities } from './StoryboardVideoCapabilities'
import { CanvasModelSelect } from '../generationCanvas/CanvasModelSelect'
import { useCanvasModelDetails } from '../generationCanvas/useCanvasModelDetails'

/** Select the model for an applied design under the revision displayed by the assistant. */
export function StoryboardProductionChoice({ scope, revision, onAccepted }: {
  scope: { projectId: string; chapterId: string; sequenceId: string; taskId: string }
  revision: number
  onAccepted: (result: StoryboardTaskRead) => void
}) {
  const uiText = useUiText()
  const modelField = useId()
  const { details, read } = useCanvasModelDetails()
  const [modelId, setModelId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const intent = useRef<StoryboardProductionRequest>()
  const sending = useRef(false)
  const detail = modelId ? details.get(modelId) : undefined
  const option = detail?.option
  const available = option?.category === 'video' && !!option.capability

  const submit = async () => {
    if (!modelId || !available || sending.current) return
    sending.current = true
    setBusy(true); setError('')
    const body = intent.current ??= {
      request_id: crypto.randomUUID(), expected_revision: revision, production_model_id: modelId,
    }
    try {
      const { data } = await Directing.directingStoryboardProduction({ ...scope, requestBody: body })
      if (!data) throw new Error(uiText("制作分段提交结果待核实"))
      onAccepted(data)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500) intent.current = undefined
      setError(apiErrorMessage(cause))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <p>{uiText("选择视频模型，为已保存的分镜设计规划制作片段。通过审查后将写入当前画布。")}</p>
    <label htmlFor={modelField}>{uiText("制作视频模型")}</label>
    <CanvasModelSelect id={modelField} category="video" value={modelId} modelName={option?.name}
      disabled={busy || !!intent.current} placeholder={uiText("选择视频模型")} style={{ minWidth: 220 }}
      onChange={id => { setModelId(id); setError(''); if (id) void read(id) }} />
    <StoryboardVideoCapabilities capability={option?.capability} />
    {detail && !available && <Alert showIcon type="warning" message={uiText("该模型不可用，请重新选择。")} />}
    {error && <Alert showIcon type="error" message={error} />}
    <Button type="primary" disabled={!available} loading={busy} onClick={() => void submit()}>
      {uiText(intent.current && error ? "核实制作分段提交" : "为当前画布规划制作片段")}
    </Button>
  </Space>
}
