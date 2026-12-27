import { useMemo, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { bindChatSession } from '../../../services/chatSession'
import { useChatTurnLifecycle } from '../../../services/chatTurnLifecycle'
import type { CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { canvasAssistantLifecycle } from './canvasAssistantLifecycle'

type Suggestion = { before: string; cut: number; generated: [number, number] }
type Props = {
  document: CanvasDocument; revision: number; target: string; positionId: string; action: string; total: number
  pairs: number[][]; onApply: (suggestion: Suggestion) => void
}

/** 只允许在原动作文字中选取前缀，后段直接取剩余原文，避免模型增删情节。 */
export function ShotJoin({ document, revision, target, positionId, action, total, pairs, onApply }: Props) {
  const t = useUiText()
  const adapter = useMemo(() => canvasAssistantLifecycle(document.project_id || ''), [document.project_id])
  const lifecycle = useChatTurnLifecycle(document.id, adapter)
  const { snapshot } = lifecycle
  const [suggestion, setSuggestion] = useState<Suggestion>()
  const [failed, setFailed] = useState(false)
  const blocked = !snapshot || lifecycle.busy || lifecycle.commandPending || !!snapshot.pending_question
  const request = async () => {
    if (blocked) return
    setFailed(false)
    setSuggestion(undefined)
    const request_id = crypto.randomUUID()
    const text = '/plan 仅为所选镜头在动作之间安排一个接点，不改剧情、对白、机位、声画，不建卡、不生成媒体。' +
      '用 read_canvas 读取目标详情，先保证自然衔接及次数、停顿，再减少余量。仅回复“接点 X 秒，生成 A+B 秒。前段：原文”。' +
      'X 为第一段使用秒数，A、B 为可行组合中的生成秒数，分别覆盖两段。原文必须逐字取动作前缀。依据：' + JSON.stringify({ target, positionId, action, total, pairs })
    const bound = bindChatSession('canvas', document.id, snapshot.conversation_generation ?? 0)
    try {
      const result = await lifecycle.submit(document.id, {
        turnId: request_id,
        send: () => bound.send({ requestBody: { request_id, text, stream_reply: true,
          context: { scope: 'selection', card_ids: [target], revision, draft: document } } }),
      })
      const turn = result?.snapshot.turns.find(item => item.request_id === request_id)
      if (!turn || turn.error_code || turn.stopped || turn.question) throw new Error()
      const match = turn.reply.trim().match(/^接点\s*(\d+(?:\.\d{1,3})?)\s*秒，生成\s*(\d+)\s*\+\s*(\d+)\s*秒。前段：([\s\S]+)$/)
      if (!match) throw new Error()
      const before = match[4]
      const cut = Number(match[1])
      const generated: [number, number] = [Number(match[2]), Number(match[3])]
      if (!before.trim() || !action.startsWith(before) || !action.slice(before.length).trim()
        || !Number.isFinite(cut) || cut <= 0 || cut >= total
        || !pairs.some(([a, b]) => a === generated[0] && b === generated[1] && a >= cut && b >= total - cut)) throw new Error()
      setSuggestion({ before, cut, generated })
    } catch {
      setFailed(true)
    }
  }
  return <>
    <small>{t('单段时长不足，动作衔接需要创作判断。请求后画布助手将读取所选镜头并建议分段，不生成媒体。')}</small>
    <WorkbenchButton disabled={blocked} onClick={request}>{t('请求智能规划')}</WorkbenchButton>
    {(failed || lifecycle.error) && <span role="alert">{t('未获得可行建议，原安排已保留。请先在画布助手核对回执，可换模、改段、外制或暂留设计。')}</span>}
    {suggestion && <>
      <span>{suggestion.before} · {suggestion.cut} / {suggestion.generated[0]} {t('秒')}</span>
      <span>{action.slice(suggestion.before.length)} · {total - suggestion.cut} / {suggestion.generated[1]} {t('秒')}</span>
      <small>{t('请核对使用 / 生成秒数、动作次数、停顿及声画衔接。')}</small>
      <WorkbenchButton onClick={() => onApply(suggestion)}>{t('采用接点建议')}</WorkbenchButton>
    </>}
  </>
}
