import { AssistantMarkdown } from '../../generationCanvas/AssistantMarkdownTable'
import type { CanvasAssistantExchange, PlanExchange } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 按受理时可见的画布轮次插入方案发言。尚未入库的画布流式回复排在最后。 */
export function pairedConversation(plan: PlanExchange[] = [], canvas: CanvasAssistantExchange[] = []) {
  const rows: (PlanExchange | CanvasAssistantExchange)[] = []
  let index = 0
  for (const turn of canvas) {
    while (index < plan.length && (!turn.sequence || (plan[index].after_canvas_sequence ?? 0) < turn.sequence)) {
      rows.push(plan[index++])
    }
    rows.push(turn)
  }
  return rows.concat(plan.slice(index))
}

export function DiscussionText({ item }: { item: PlanExchange | CanvasAssistantExchange }) {
  const t = useUiText()
  return <article className="canvas-assistant-turn">
    <strong>{'command' in item ? item.label : t('画布助手')}</strong>
    <p>{'command' in item ? item.command.text : item.text}</p>
    {item.reply ? <AssistantMarkdown content={item.reply} /> : <p>{t('尚未收到完整回复')}</p>}
  </article>
}
