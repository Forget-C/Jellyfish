import { useState } from 'react'
import { Alert, Flex } from 'antd'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasDocument, CanvasFileRead, CanvasVideoFrameRequest } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import type { ProductionContext } from './GenerationControl'
import { VideoFramePicker } from './VideoFramePicker'
import { useVideoSourceStatus } from './videoSourceStatus'

type Props = Pick<ProductionContext, 'canvas' | 'runs' | 'outputs'> & {
  file: CanvasFileRead
  onChange?: (update: (current: CanvasDocument) => CanvasDocument) => void
}

function ExtractedSource({ canvas, outputs, file }: Props) {
  const t = useUiText()
  const fileId = file.file_id
  const cards = canvas.cards ?? []
  const image = cards.find(card => 'frame_origin' in card && card.file_id === fileId && card.frame_origin)
  const frame = image && 'frame_origin' in image && image.frame_origin
  const processor = file.sources.find(source => outputs?.[source.card_id]?.some(item => item.file_id === fileId && item.processing_status))
  const edge = processor && canvas.edges?.find(item => item.target_card === processor.card_id && item.target_port === 'video')
  const input = edge && cards.find(item => item.id === edge.source_card)
  const selected = processor && outputs?.[processor.card_id]?.[0]?.frame_selection
  const sourceId = frame ? frame.source_file_id : selected ? !selected.source_changed && selected.source_file_id :
    input && 'file_id' in input ? input.file_id : input && outputs?.[input.id]?.find(item =>
      item.source.position === (edge?.result_scope?.positions[0] ?? 0))?.file_id
  if (!sourceId) return null
  const time = frame ? frame.at_ms : selected?.at_ms
  const action = frame ? frame.boundary ? '提取尾帧' : time === 0 ? '提取首帧' : '选帧为图片' : processor?.name
  return <div>
    {t(frame || selected || input?.type === 'content.video' ? '固定来源' : '动态来源')} · {action && t(action)}
    {typeof time === 'number' && ' · ' + (time / 1000).toFixed(3) + ' ' + t('秒')}
    <br /><a href={buildFileDownloadUrl(sourceId)} target="_blank" rel="noreferrer">{t('来源视频')} · {sourceId}</a>
  </div>
}

export function ResultExtraction(props: Props) {
  return props.file.media_type === 'video' ? <ExtractVideo {...props} /> : <ExtractedSource {...props} />
}

/** 按文件匹配已完成的历史版本，不能退回生成卡的当前输出。 */
function ExtractVideo({ canvas, runs, file, onChange }: Props) {
  const t = useUiText()
  const [picking, setPicking] = useState(false)
  const [atMs, setAtMs] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileId = file.file_id
  const status = useVideoSourceStatus(fileId)
  const cards = canvas.cards ?? []
  if (!onChange) return null
  const node = runs.flatMap(run => run.nodes).find(item => item.status === 'succeeded' && item.result_set_id &&
    item.outputs.some(output => output.file_id === fileId && output.modality === 'video'))
  const result = node && { run_id: node.run_id, node_id: node.id, position: node.outputs.findIndex(item => item.file_id === fileId) }
  const video = cards.find(card => card.type === 'content.video' && 'file_id' in card && card.file_id === fileId)
  const source = node?.card_id ?? video?.id
  if (!source || status === 'unavailable') return <small>{t('无法提取，请选择可用的完整视频成果')}</small>
  const disabled = busy || status !== 'available'
  const save = async (position: Pick<CanvasVideoFrameRequest, 'at_ms' | 'boundary'>) => {
    setBusy(true)
    setError('')
    try {
      const { data } = await Canvases.canvasPrepareVideoFrame({ canvasId: canvas.id, projectId: canvas.project_id ?? '',
        requestBody: { request_id: crypto.randomUUID(), source_card_id: source, source_file_id: fileId, result, ...position } })
      if (!data) throw Error(t('无法读取选帧素材'))
      onChange(current => ({ ...current, cards: [...(current.cards ?? []), data] }))
      setPicking(false)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  // 处理卡连接具体版本的视频内容，避免重拍时切换到新发布的结果。
  const audio = () => {
    const fixed = { type: 'content.video', id: crypto.randomUUID(), file_id: fileId,
      origin: result && { ...result, canvas_id: canvas.id, incomplete: false } }
    const track = { type: 'processor.audio_track', id: crypto.randomUUID() }
    onChange(current => ({ ...current, cards: [...(current.cards ?? []), fixed, track], edges: [...(current.edges ?? []), {
      id: crypto.randomUUID(), source_card: fixed.id, source_port: 'video', target_card: track.id, target_port: 'video',
    }] }))
  }
  return <Flex vertical gap={6}>
    <small>{t('提取后保存为制作卡，不改变选片。')}</small>
    <Flex wrap gap={4}>
      <Button size="small" disabled={disabled} onClick={() => void save({ at_ms: 0 })}>{t('提取首帧')}</Button>
      <Button size="small" disabled={disabled} onClick={() => void save({ boundary: 'end' })}>{t('提取尾帧')}</Button>
      <Button size="small" disabled={disabled} onClick={() => { setAtMs(undefined); setPicking(!picking) }}>{t('选帧为图片')}</Button>
      <Button size="small" disabled={disabled} onClick={audio}>{t('提取音轨')}</Button>
    </Flex>
    {picking && <>
      <VideoFramePicker fileId={fileId} disabled={disabled} onPosition={setAtMs} />
      <Button size="small" disabled={disabled || atMs === undefined} onClick={() => void save({ at_ms: atMs })}>{t('使用此帧')}</Button>
    </>}
    {error && <Alert type="error" message={error} />}
  </Flex>
}
