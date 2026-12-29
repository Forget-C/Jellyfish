import { useMemo, useState } from 'react'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { bindChatSession } from '../../../services/chatSession'
import { useChatTurnLifecycle } from '../../../services/chatTurnLifecycle'
import type { CanvasAssistantAttachment, CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { CanvasAssistantEvidence } from './CanvasAssistantAttachments'
import { suggestionBlocked } from './shotPresentation'
import { canvasAssistantLifecycle } from './canvasAssistantLifecycle'

/** 只在用户请求时将当前原件附到选区对话。回复仅供核对，不直接写入手记。 */
export function ContinuitySuggestion({ canvas, revision, shotId, fileId, remaining, append }: {
  canvas: CanvasDocument; revision: number; shotId: string; fileId: string
  remaining: number; append: (text: string) => void
}) {
  const t = useUiText()
  const adapter = useMemo(() => canvasAssistantLifecycle(canvas.project_id || ''), [canvas.project_id])
  const lifecycle = useChatTurnLifecycle(canvas.id, adapter)
  const { snapshot } = lifecycle
  const [candidate, setCandidate] = useState<{ reply: string; attachment: CanvasAssistantAttachment }>()
  const [failed, setFailed] = useState(false)
  const blocked = suggestionBlocked(lifecycle, t)
  const request = async () => {
    if (!snapshot || blocked) return
    setFailed(false)
    setCandidate(undefined)
    const request_id = crypto.randomUUID()
    const bound = bindChatSession('canvas', canvas.id, snapshot.conversation_generation ?? 0)
    const text = '/plan /footage-review 用 read_canvas 只读取选中的镜头，实际情况仅观察本次附件，简述实际造型、持物、姿态和动作，标明观察时点。静帧不能判断动作。未观察到的保持未知。只给连续性手记候选，不读取章节、不改写或生成。'
    try {
      const result = await lifecycle.submit(canvas.id, {
        turnId: request_id,
        send: () => bound.send({ requestBody: { request_id, text, stream_reply: true, attachment_file_ids: [fileId],
          context: { scope: 'selection', card_ids: [shotId], revision, draft: canvas } } }),
      })
      const turn = result?.snapshot.turns.find(item => item.request_id === request_id)
      const attachment = turn?.attachments?.find(item => item.file_id === fileId)
      if (!turn?.reply.trim() || turn.error_code || turn.stopped || turn.question || turn.proposal ||
        !attachment || attachment.observation === 'unavailable') throw new Error()
      setCandidate({ reply: turn.reply.trim(), attachment })
    } catch {
      setFailed(true)
    }
  }
  const line = t('助手建议') + ' · ' + candidate?.reply
  return <>
    <small>{t('请求时将本份素材交给画布助手观察。建议加入草稿并确认后才用于后续。')}</small>
    <Button size="small" disabled={!!blocked} onClick={request}>{t('请求连续性建议')}</Button>
    {blocked && <small role="status">{blocked}</small>}
    {(failed || lifecycle.error) && <small role="alert">{t('未获得可用观察，请检查画布助手的素材回执。')}</small>}
    {candidate && <>
      <strong>{t('助手建议')}</strong>
      <CanvasAssistantEvidence attachments={[candidate.attachment]} />
      <span>{candidate.reply}</span>
      {line.length > remaining ? <small>{t('手记剩余字数不足')}</small> :
        <Button size="small" onClick={() => { append(line); setCandidate(undefined) }}>{t('加入手记草稿')}</Button>}
    </>}
  </>
}
