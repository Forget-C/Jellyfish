import type { CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import type { GenerationCard } from './graphRules'

function promptSummary(card?: GenerationCard) {
  if (!card || !('prompt' in card)) return ''
  return card.prompt?.segments?.map(part => {
    switch (part.kind) {
      case 'text': return part.text
      case 'instruction': return '/' + part.command
      case 'reference': return '@' + part.binding_id
      default: return '@' + part.requirement_id
    }
  }).join('') ?? ''
}

/** 只对照本窗口编辑内容与业务回读，不读取其他页面的恢复记录。 */
export function AssistantDraftNotice({ saved, cards, failed, conflict }: { saved: CanvasDocument; cards: GenerationCard[]; failed: boolean; conflict: boolean }) {
  const uiText = useUiText()
  const changes = cards.flatMap(card => {
    const before = saved.cards?.find(item => item.id === card.id)
    const draft = promptSummary(card)
    const original = promptSummary(before)
    return draft === original ? [] : [{ id: card.id, draft, original }]
  })
  if (!changes.length) return null
  return <div className="canvas-assistant-draft-notice">
    {changes.map(change => <div key={change.id}>
      <strong>{uiText('本机草稿')} · {change.id}</strong>
      <div>{uiText('已保存')} · {change.original || uiText('空')}</div>
      <div>{uiText('草稿')} · {change.draft || uiText('空')}</div>
    </div>)}
    <small>{conflict ? uiText('请核对另一窗口的修改，处理修订冲突后再执行。')
      : failed ? uiText('保存未确认。请核对差异，重新保存画布后再执行。')
      : uiText('可先讨论。采用草稿请保存修改，沿用已保存内容请取消编辑。正式操作前请核对保存状态。')}</small>
  </div>
}
