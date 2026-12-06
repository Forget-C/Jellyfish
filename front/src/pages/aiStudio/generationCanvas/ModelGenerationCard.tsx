import { useUiText } from '../../../uiText'
import { useState, type ReactNode } from 'react'
import { ClockCircleOutlined, FileTextOutlined, PictureOutlined, VideoCameraOutlined } from '@ant-design/icons'
import type { CanvasNodeRead, CanvasResolvedOutput } from '../../../services/generated'
import type { GenerationCard } from './graphRules'
import { CardStatusSummary } from './CardStatusSummary'
import { MediaResultsPreview } from './MediaResultsPreview'
import { activeNode, canvasNodeStageLabels, canvasNodeStatusLabels } from './useGenerationCanvasRuntime'
import { modelPreviewMedia } from './mediaCardGeometry'
import './modelGenerationCard.css'

import { GenerationCardFrame } from './GenerationCardFrame'

/** 三类模型的只读展示：预览随外框适配，状态独立靠底；所有画布交互仍由 CardShell 管理。 */
export function ModelGenerationCard({ card, node, outputs, readonly, action, position, onPositionChange }: {
  card: GenerationCard; node?: CanvasNodeRead; outputs: CanvasResolvedOutput[]; readonly: boolean; action?: ReactNode; position: number; onPositionChange: (position: number) => void
}) {
  const uiText = useUiText()
  const [imageActionHost, setImageActionHost] = useState<HTMLSpanElement | null>(null)
  const video = card.type === 'model.video' || card.type === 'model.video_edit'
  const temporary = node?.status !== 'succeeded' ? node?.text : undefined
  const media = modelPreviewMedia(card, outputs)
  const text = outputs.filter(output => output.text)
  // 节点总高扣除 32px 标题及 2px 边框，底部状态仍由公共骨架固定。
  return <GenerationCardFrame label={uiText("模型输出预览")} status={<><CardStatusSummary card={card} node={node} outputs={outputs} readonly={readonly} missingImage={false} />{media.some(output => output.modality === 'image') && <span className="generation-model-image-action" ref={setImageActionHost} />}{action && <span className="generation-model-card-action">{action}</span>}</>}>
    {video ? <VideoModelPreview media={media} node={node} position={position} onPositionChange={onPositionChange} /> : <>
      {!outputs.length && !temporary && <div className="generation-model-empty">
        {card.type === 'model.image' ? <PictureOutlined aria-hidden /> : <FileTextOutlined aria-hidden />}
        <span>{uiText("尚未生成")}</span>
      </div>}
      {media.length > 0 && <MediaResultsPreview outputs={media} showBasisStatus={false} cardPreview imageActionHost={imageActionHost} selectedPosition={position} onPositionChange={onPositionChange} />}
      {(text.length > 0 || temporary) && <div className="generation-output-text">
        {text.map(output => <p key={output.source.position} className="canvas-card-summary">{output.text}</p>)}
        {temporary && <section aria-label={uiText("临时生成预览")}><small>{uiText("临时生成内容 · 未成为正式输出")}</small><p className="canvas-card-summary">{temporary}</p></section>}
      </div>}
    </>}
  </GenerationCardFrame>
}

function VideoModelPreview({ media, node, position, onPositionChange }: { media: CanvasResolvedOutput[]; node?: CanvasNodeRead; position: number; onPositionChange: (position: number) => void }) {
  const uiText = useUiText()
  const running = node && activeNode(node)
  const stage = running && node.status !== 'waiting' ? canvasNodeStageLabels[node.stage] : undefined
  const label = stage || (node && node.status !== 'succeeded' && canvasNodeStatusLabels[node.status]) || '尚未生成'
  const progress = running && typeof node.progress === 'number' ? ` · ${node.progress}%` : ''
  return <div className="generation-model-video-preview">
    {media.length ? <MediaResultsPreview outputs={media} showBasisStatus={false} cardPreview selectedPosition={position} onPositionChange={onPositionChange} />
      : <div className="generation-model-empty">
        {running ? <ClockCircleOutlined aria-hidden /> : <VideoCameraOutlined aria-hidden />}
        <span role={node && node.status !== 'succeeded' ? 'status' : undefined}>{uiText(label)}{progress}</span>
      </div>}
    {media.length > 0 && running && <span className="generation-video-retry-status" role="status">{uiText("正在重新生成")} · {uiText(label)}{progress}</span>}
  </div>
}
