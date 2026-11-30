import { Input } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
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
  const feedbackButton = useRef<HTMLElement>(null)
  const restoreFocus = useRef(false)
  const feedbackDisabled = disabled && (!onAsk || askDisabled)
  useEffect(() => {
    if (note !== undefined || !restoreFocus.current) return
    restoreFocus.current = false
    if (!feedbackDisabled) feedbackButton.current?.focus()
  }, [note, feedbackDisabled])

  const closeInput = () => {
    restoreFocus.current = true
    onNote()
  }
  const ask = async () => {
    if (asking || askDisabled || !note?.trim() || !onAsk) return
    setAsking(true)
    try {
      if (await onAsk(note.trim())) closeInput()
    } finally {
      setAsking(false)
    }
  }
  return <>
    {last && <p className="canvas-assistant-confirmation-notice">
      {uiText('作出决定后将提交本轮 {{count}} 张卡。', { count })}
    </p>}
    {note === undefined ? <div className="canvas-assistant-confirmation-controls">
      <WorkbenchButton disabled={disabled} onClick={() => onChoose('approve')}>{uiText('同意')}</WorkbenchButton>
      <WorkbenchButton disabled={disabled} onClick={() => onChoose('reject')}>{uiText('拒绝')}</WorkbenchButton>
      <WorkbenchButton ref={feedbackButton} disabled={feedbackDisabled} onClick={() => onNote('')}>{uiText('输入其他意见')}</WorkbenchButton>
    </div> : <form onSubmit={event => {
      event.preventDefault()
      if (!disabled && !asking && note.trim()) onChoose('revise', note.trim())
    }}>
      <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('其他意见')}
        value={note} disabled={asking || feedbackDisabled} onChange={event => onNote(event.target.value)} />
      <div className="wb-chat-decision-actions">
        <WorkbenchButton variant="quiet" disabled={asking} onClick={closeInput}>{uiText('取消')}</WorkbenchButton>
        {onAsk && <WorkbenchButton variant="secondary" loading={asking} disabled={askDisabled || !note.trim()}
          onClick={() => void ask()}>{uiText('询问助手')}</WorkbenchButton>}
        <WorkbenchButton variant="primary" htmlType="submit" disabled={disabled || asking || !note.trim()}>
          {uiText('记录修改意见')}
        </WorkbenchButton>
      </div>
    </form>}
  </>
}
