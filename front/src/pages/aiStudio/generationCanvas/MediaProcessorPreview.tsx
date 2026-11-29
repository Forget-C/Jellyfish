import { useUiText } from '../../../uiText'
import { useGraphRules } from './CanvasCatalogContext'
import { pendingOutputLabel } from './associationSources'
import { MediaPreview } from './MediaContentEditor'
import type { CardRendererProps } from './rendererRegistry'

export function MediaProcessorPreview({ card, document, modelOutputs }: Pick<CardRendererProps, 'card' | 'document' | 'modelOutputs'>) {
  const uiText = useUiText()
  const { cardTitles } = useGraphRules()
  const edge = document.edges?.find(item => item.target_card === card.id && item.target_port === 'video')
  const source = document.cards?.find(item => item.id === edge?.source_card)
  const output = modelOutputs?.[card.id]?.[0]
  return <div className="canvas-card-summary">
    <p>{source ? document.display_titles?.[`card:${source.id}`] || cardTitles[source.type || ''] : uiText("等待连接视频")}</p>
    {output?.available && output.file_id ? <MediaPreview fileId={output.file_id} type={output.modality} /> : source && <p>{output ? pendingOutputLabel(output) : uiText("等待处理结果")}</p>}
  </div>
}
