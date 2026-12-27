import { useEffect, useRef, useState } from 'react'
import { WorkbenchConfirmationActions } from '../../../components/workbench/WorkbenchConfirmationActions'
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

export function AssistantConfirmationOptions({ count, last, disabled, approveDisabled, feedbackState, feedbackKey, note, submission, onNote, onChoose, onFeedback }: {
  approveDisabled?: boolean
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
  const requestId = submission?.scopeKey === feedbackKey ? submission.requestId : undefined
  const outcome = requestId && note ? feedbackState?.outcome(requestId, note.trim()) : undefined
  const processing = submitting || (!!requestId && requestId === feedbackState?.pendingId)
  const cannotSubmitFeedback = feedbackState?.disabled || !onFeedback
  useEffect(() => {
    if (processing || cannotSubmitFeedback || !requestId || !outcome || !note || consumed.current === requestId) return
    consumed.current = requestId
    if (outcome === 'retry' || (outcome === 'revise' && disabled)) {
      onNote(note)
    } else if (outcome === 'revise') {
      onNote()
      onChoose('revise', note.trim())
    } else {
      onNote()
    }
  }, [processing, cannotSubmitFeedback, requestId, outcome, note, disabled, onChoose, onNote])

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
    <WorkbenchConfirmationActions approveDisabled={approveDisabled} note={note} disabled={disabled} feedbackDisabled={cannotSubmitFeedback}
      submitDisabled={!!outcome} busy={processing} onNote={onNote} onChoose={onChoose} onFeedback={() => void submitFeedback()} />
  </>
}
