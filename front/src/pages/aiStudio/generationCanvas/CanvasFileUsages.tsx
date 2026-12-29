import type { CanvasFileUsage } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'

export const reasonLabels = {
  current_output: '当前输出',
  selection: '正式选片',
  card_content: '卡片持有',
  reference_image: '参考主图',
  adopted_input: '已采用输入',
  first_frame: '首帧',
  last_frame: '尾帧',
  key_frame: '关键帧',
  subject_reference: '主体参考',
  ordinary_reference: '参考图片',
} as const

export function CanvasFileUsages({ usage, onLocate }: {
  usage: CanvasFileUsage[]
  onLocate: (cardId: string) => void
}) {
  const uiText = useUiText()
  if (!usage.length) return <small className="generation-file-usage">{uiText('本画布未在用')}</small>
  return <details className="generation-file-usage">
    <summary>{uiText('{{count}} 张卡片在用', { count: usage.length })}</summary>
    <div>
      {usage.map(card => <WorkbenchButton key={card.card_id} variant="quiet" size="small"
        aria-label={uiText('定位使用卡片 {{name}}', { name: card.name })}
        onClick={() => onLocate(card.card_id)}>
        {card.name} · {card.reasons.map(reason => uiText(reasonLabels[reason])).join(' / ')}
      </WorkbenchButton>)}
    </div>
  </details>
}
