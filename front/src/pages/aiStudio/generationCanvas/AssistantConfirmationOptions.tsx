import { Input } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatChoice } from '../../../components/workbench/WorkbenchChatDecision'
import { useUiText } from '../../../uiText'

export type ConfirmationAction = 'approve' | 'reject' | 'revise'

export function AssistantConfirmationOptions({ count, last, disabled, note, onNote, onChoose }: {
  count: number
  last: boolean
  disabled: boolean
  note?: string
  onNote: (note?: string) => void
  onChoose: (action: ConfirmationAction, note?: string) => void
}) {
  const uiText = useUiText()
  return <>
    {last && <p className="canvas-assistant-confirmation-notice">
      {uiText('选择后将提交本轮 {{count}} 张卡的决定。', { count })}
    </p>}
    {note === undefined ? <div className="wb-chat-decision-choices">
      <WorkbenchChatChoice disabled={disabled} onChoose={() => onChoose('approve')}>{uiText('同意')}</WorkbenchChatChoice>
      <WorkbenchChatChoice disabled={disabled} onChoose={() => onChoose('reject')}>{uiText('拒绝')}</WorkbenchChatChoice>
      <WorkbenchChatChoice disabled={disabled} onChoose={() => onNote('')}>{uiText('输入其他意见')}</WorkbenchChatChoice>
    </div> : <form onSubmit={event => {
      event.preventDefault()
      if (!disabled && note.trim()) onChoose('revise', note.trim())
    }}>
      <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('其他意见')}
        value={note} disabled={disabled} onChange={event => onNote(event.target.value)} />
      <div className="wb-chat-decision-actions">
        <WorkbenchButton variant="quiet" onClick={() => onNote()}>{uiText('取消')}</WorkbenchButton>
        <WorkbenchButton variant="primary" htmlType="submit" disabled={disabled || !note.trim()}>
          {uiText('确认意见')}
        </WorkbenchButton>
      </div>
    </form>}
  </>
}
