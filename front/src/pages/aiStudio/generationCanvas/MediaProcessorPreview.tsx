import { SoundOutlined, PictureOutlined } from '@ant-design/icons'
import { ImageCardPreview } from './ImageContentCardSummary'
import './imageContentEditor.css'
import { useState } from 'react'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import { useGraphRules } from './CanvasCatalogContext'
import { pendingOutputLabel } from './associationSources'
import { SaveVideoFrameDialog, type FramePickerSource } from './SaveVideoFrameDialog'
import { MediaPreview } from './MediaContentEditor'
import type { CardRendererProps } from './rendererRegistry'

export function MediaProcessorPreview({ card, document, modelOutputs, disabled, documentPending, compact = false }: Pick<CardRendererProps, 'card' | 'document' | 'modelOutputs' | 'disabled' | 'documentPending'> & { compact?: boolean }) {
  const uiText = useUiText()
  const { cardTitles } = useGraphRules()
  const edge = document.edges?.find(item => item.target_card === card.id && item.target_port === 'video')
  const source = document.cards?.find(item => item.id === edge?.source_card)
  const output = source || card.type === 'processor.pick_frame' ? modelOutputs?.[card.id]?.[0] : undefined
  const selection = output?.frame_selection
  const [picker, setPicker] = useState<FramePickerSource>()
  const [retrying, setRetrying] = useState(false)
  const [failedRetry, setFailedRetry] = useState<string>()
  const retry = async () => {
    const failedTask = output?.processing_task_id
    if (!failedTask || retrying || disabled) return
    setRetrying(true)
    setFailedRetry(undefined)
    try {
      await Canvases.canvasRetryProcessing({ canvasId: document.id, cardId: card.id, projectId: document.project_id || '',
        requestBody: { failed_task_id: failedTask } })
    } catch { setFailedRetry(failedTask) }
    finally { setRetrying(false) }
  }
  const sourceLabel = source && (document.display_titles?.[`card:${source.id}`] || cardTitles[source.type || ''])
  const position = edge?.result_scope && ' · ' + uiText("结果 {{position}}", { position: edge.result_scope.positions[0] + 1 })
  const file = output?.available && output.file_id
  const media = file && (output.modality === 'image' && !compact
    ? <ImageCardPreview fileId={file} /> : <MediaPreview fileId={file} type={output.modality} />)
  const actions = <>
    {card.type === 'processor.pick_frame' && <>
      {typeof selection?.at_ms === 'number' && <p>{uiText("已选 {{seconds}} 秒", { seconds: (selection.at_ms / 1000).toFixed(3) })}</p>}
      {selection?.source_changed && <p>{uiText("源视频已更新，可重新选帧")}</p>}
      <WorkbenchButton size="small" disabled={disabled || documentPending || !source || !selection?.source_file_id || !selection.source_version}
        onClick={() => { if (selection?.source_file_id && selection.source_version) setPicker({
          fileId: selection.source_file_id, version: selection.source_version, selectionId: selection.selection_id ?? null }) }}>
        {selection?.selection_id ? uiText("重新选帧") : uiText("选择画面")}
      </WorkbenchButton>
      {picker && <SaveVideoFrameDialog source={picker} projectId={document.project_id || ''} canvasId={document.id}
        cardId={card.id} disabled={disabled || documentPending} onClose={() => setPicker(undefined)} />}
    </>}
    {!!output?.audio_track_count && output.audio_track_count > 1 && <p>{uiText("共 {{count}} 条音轨，已提取第一条", { count: output.audio_track_count })}</p>}
    {output?.processing_status === 'failed' && output.processing_task_id && <div>
      <WorkbenchButton size="small" disabled={disabled || retrying} onClick={() => void retry()}>{uiText("重试处理")}</WorkbenchButton>
      {failedRetry === output.processing_task_id && <small role="alert">{uiText("未能重试，请再试一次")}</small>}
    </div>}
  </>
  if (compact) return <div className="generation-processor-preview">
    <p>{sourceLabel || (card.type === 'processor.pick_frame' ? uiText("等待源视频") : uiText("等待连接视频"))}{position}</p>
    {media || (source && <p>{output ? pendingOutputLabel(output) : uiText("等待处理结果")}</p>)}
    {actions}
  </div>
  const status = !source ? uiText("请连接视频来源") : output?.processing_status === 'processing'
    ? uiText({ 'processor.first_frame': '正在提取首帧', 'processor.last_frame': '正在提取尾帧', 'processor.audio_track': '正在提取音轨' }[card.type || ''] || '正在更新')
    : output ? pendingOutputLabel(output) : uiText("等待源视频")
  return <div className="generation-image-content">
    <section aria-label={uiText("处理结果预览")} className={`generation-image-preview${media ? '' : ' generation-processor-placeholder'}`}>
      {media || <span role="status">{card.type === 'processor.audio_track' ? <SoundOutlined aria-hidden /> : <PictureOutlined aria-hidden />}{status}</span>}
    </section>
    <div className="generation-image-file-info">
      <dl><dt>{uiText("视频来源")}</dt><dd>{sourceLabel || uiText("未连接")}{position}</dd></dl>
      <div className="generation-image-actions">{actions}</div>
    </div>
  </div>
}
