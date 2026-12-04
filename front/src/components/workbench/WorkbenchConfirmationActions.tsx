import { Input } from 'antd'
import { useEffect, useRef } from 'react'
import { useUiText } from '../../uiText'
import { WorkbenchButton } from './WorkbenchButton'
import './workbenchConfirmation.css'

export function WorkbenchConfirmationActions({
  note, disabled, approveDisabled, approveText, feedbackDisabled, submitDisabled, busy, maxNoteLength = 16000, onNote, onChoose, onFeedback,
}: {
  note?: string
  disabled: boolean
  approveDisabled?: boolean
  approveText?: string
  feedbackDisabled?: boolean
  submitDisabled?: boolean
  busy: boolean
  maxNoteLength?: number
  onNote: (note?: string) => void
  onChoose: (action: 'approve' | 'reject') => void
  onFeedback: () => void
}) {
  const uiText = useUiText()
  const feedbackButton = useRef<HTMLElement>(null)
  const opened = useRef(false)
  useEffect(() => {
    if (note !== undefined) {
      opened.current = true
    } else if (opened.current && !feedbackDisabled) {
      opened.current = false
      feedbackButton.current?.focus()
    }
  }, [note, feedbackDisabled])

  if (note === undefined) return <div className="workbench-confirmation-controls" aria-busy={busy}>
    <WorkbenchButton autoInsertSpace={false} disabled={disabled || approveDisabled || busy} onClick={() => onChoose('approve')}>{approveText ?? uiText('同意')}</WorkbenchButton>
    <WorkbenchButton variant="quiet" autoInsertSpace={false} disabled={disabled || busy} onClick={() => onChoose('reject')}>{uiText('拒绝')}</WorkbenchButton>
    <WorkbenchButton variant="quiet" ref={feedbackButton} disabled={feedbackDisabled || busy} onClick={() => onNote('')}>{uiText('输入其他意见')}</WorkbenchButton>
  </div>
  return <form className="workbench-confirmation-feedback" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (!feedbackDisabled && !submitDisabled && !busy && note.trim()) onFeedback()
  }}>
    <Input.TextArea autoFocus rows={2} maxLength={maxNoteLength} aria-label={uiText('其他意见')}
      value={note} disabled={busy} onChange={event => onNote(event.target.value)} />
    <div className="workbench-confirmation-controls">
      <WorkbenchButton variant="quiet" autoInsertSpace={false} disabled={busy} onClick={() => onNote()}>{uiText('取消')}</WorkbenchButton>
      <WorkbenchButton className="workbench-confirmation-submit" autoInsertSpace={false} loading={busy} htmlType="submit"
        disabled={feedbackDisabled || submitDisabled || busy || !note.trim()}>{uiText('确认')}</WorkbenchButton>
    </div>
  </form>
}
