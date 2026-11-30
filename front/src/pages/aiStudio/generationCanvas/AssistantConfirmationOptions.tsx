import { Input } from 'antd'
import { useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatChoice } from '../../../components/workbench/WorkbenchChatDecision'
import { useUiText } from '../../../uiText'
import type { CanvasAssistantConfirmationQuestion } from '../../../services/generated'

export type ConfirmationAction = 'approve' | 'reject' | 'revise'
export type AskConfirmation = (question: CanvasAssistantConfirmationQuestion, text: string) => Promise<boolean | undefined>

export function AssistantConfirmationOptions({ count, last, disabled, askDisabled, note, onNote, onChoose, onAsk }: {
  count: number
  last: boolean
  disabled: boolean
  askDisabled?: boolean
  note?: string
  onNote: (note?: string) => void
  onChoose: (action: ConfirmationAction, note?: string) => void
  onAsk?: (text: string) => Promise<boolean | undefined>
}) {
  const uiText = useUiText()
  const [asking, setAsking] = useState(false)
  const ask = async () => {
    if (asking || askDisabled || !note?.trim() || !onAsk) return
    setAsking(true)
    try {
      if (await onAsk(note.trim())) onNote()
    } finally {
      setAsking(false)
    }
  }
  return <>
    {last && <p className="canvas-assistant-confirmation-notice">
      {uiText('作出决定后将提交本轮 {{count}} 张卡。', { count })}
    </p>}
    {note === undefined ? <div className="wb-chat-decision-choices">
      <WorkbenchChatChoice disabled={disabled} onChoose={() => onChoose('approve')}>{uiText('同意')}</WorkbenchChatChoice>
      <WorkbenchChatChoice disabled={disabled} onChoose={() => onChoose('reject')}>{uiText('拒绝')}</WorkbenchChatChoice>
      <WorkbenchChatChoice disabled={disabled && (!onAsk || askDisabled)} onChoose={() => onNote('')}>{uiText('输入其他意见')}</WorkbenchChatChoice>
    </div> : <form onSubmit={event => {
      event.preventDefault()
      if (!disabled && !asking && note.trim()) onChoose('revise', note.trim())
    }}>
      <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('其他意见')}
        value={note} disabled={asking || (disabled && (!onAsk || askDisabled))} onChange={event => onNote(event.target.value)} />
      <div className="wb-chat-decision-actions">
        <WorkbenchButton variant="quiet" disabled={asking} onClick={() => onNote()}>{uiText('取消')}</WorkbenchButton>
        {onAsk && <WorkbenchButton variant="secondary" loading={asking} disabled={askDisabled || !note.trim()}
          onClick={() => void ask()}>{uiText('询问助手')}</WorkbenchButton>}
        <WorkbenchButton variant="primary" htmlType="submit" disabled={disabled || asking || !note.trim()}>
          {uiText('记录修改意见')}
        </WorkbenchButton>
      </div>
    </form>}
  </>
}
