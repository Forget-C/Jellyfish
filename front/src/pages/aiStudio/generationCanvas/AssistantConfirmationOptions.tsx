import { Input } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import type { CanvasAssistantConfirmationQuestion, CanvasAssistantExchange } from '../../../services/generated'
import type { ConfirmationFeedbackSubmission } from './assistantConfirmationDraft'

export type ConfirmationAction = 'approve' | 'reject' | 'revise'
type FeedbackIntent = NonNullable<CanvasAssistantExchange['confirmation_feedback_intent']>
export type SubmitConfirmationFeedback = (scope: CanvasAssistantConfirmationQuestion, text: string, requestId: string) => Promise<void>
export type ConfirmationFeedbackState = {
  disabled: boolean
  pendingId?: string
  outcome: (requestId: string, text: string) => FeedbackIntent | 'retry' | undefined
}

export function AssistantConfirmationOptions({ count, last, disabled, feedbackState, feedbackKey, note, submission, onNote, onChoose, onFeedback }: {
  count: number
  last: boolean
  disabled: boolean
  feedbackState?: ConfirmationFeedbackState
  feedbackKey: string
  note?: string
  submission?: ConfirmationFeedbackSubmission
  onNote: (note?: string, submission?: ConfirmationFeedbackSubmission) => void
  onChoose: (action: ConfirmationAction, note?: string) => void
  onFeedback?: (text: string, requestId: string) => Promise<void>
}) {
  const uiText = useUiText()
  const [submitting, setSubmitting] = useState(false)
  const inFlight = useRef(false)
  const consumed = useRef<string>()
  const feedbackButton = useRef<HTMLElement>(null)
  const restoreFocus = useRef(false)
  const requestId = submission?.scopeKey === feedbackKey ? submission.requestId : undefined
  const outcome = requestId && note ? feedbackState?.outcome(requestId, note.trim()) : undefined
  const processing = submitting || (!!requestId && requestId === feedbackState?.pendingId)
  const cannotSubmitFeedback = feedbackState?.disabled || !onFeedback
  useEffect(() => {
    if (note !== undefined || !restoreFocus.current) return
    restoreFocus.current = false
    if (!cannotSubmitFeedback) feedbackButton.current?.focus()
  }, [note, cannotSubmitFeedback])

  useEffect(() => {
    if (processing || cannotSubmitFeedback || !requestId || !outcome || !note || consumed.current === requestId) return
    consumed.current = requestId
    if (outcome === 'retry' || (outcome === 'revise' && disabled)) {
      onNote(note)
    } else if (outcome === 'revise') {
      onNote()
      onChoose('revise', note.trim())
    } else {
      restoreFocus.current = true
      onNote()
    }
  }, [processing, cannotSubmitFeedback, requestId, outcome, note, disabled, onChoose, onNote])

  const closeInput = () => {
    restoreFocus.current = true
    onNote()
  }
  const submitFeedback = async () => {
    const text = note?.trim()
    if (inFlight.current || processing || outcome || cannotSubmitFeedback || !text || !onFeedback) return
    const id = requestId ?? crypto.randomUUID()
    inFlight.current = true
    setSubmitting(true)
    onNote(note, { requestId: id, scopeKey: feedbackKey })
    try {
      await onFeedback(text, id)
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }
  return <>
    {last && <p className="canvas-assistant-confirmation-notice">
      {uiText('作出决定后将提交本轮 {{count}} 张卡。', { count })}
    </p>}
    {note === undefined ? <div className="canvas-assistant-confirmation-controls">
      <WorkbenchButton autoInsertSpace={false} disabled={disabled} onClick={() => onChoose('approve')}>{uiText('同意')}</WorkbenchButton>
      <WorkbenchButton variant="quiet" autoInsertSpace={false} disabled={disabled} onClick={() => onChoose('reject')}>{uiText('拒绝')}</WorkbenchButton>
      <WorkbenchButton variant="quiet" ref={feedbackButton} disabled={cannotSubmitFeedback} onClick={() => onNote('')}>{uiText('输入其他意见')}</WorkbenchButton>
    </div> : <form className="canvas-assistant-confirmation-feedback" aria-busy={processing} onSubmit={event => {
      event.preventDefault()
      void submitFeedback()
    }}>
      <Input.TextArea autoFocus rows={2} maxLength={16000} aria-label={uiText('其他意见')}
        value={note} disabled={processing} onChange={event => onNote(event.target.value)} />
      <div className="canvas-assistant-confirmation-controls">
        <WorkbenchButton variant="quiet" autoInsertSpace={false} disabled={processing} onClick={closeInput}>{uiText('取消')}</WorkbenchButton>
        <WorkbenchButton className="canvas-assistant-feedback-submit" autoInsertSpace={false} loading={processing} htmlType="submit"
          disabled={cannotSubmitFeedback || processing || !!outcome || !note.trim()}>{uiText('确认')}
        </WorkbenchButton>
      </div>
    </form>}
  </>
}
