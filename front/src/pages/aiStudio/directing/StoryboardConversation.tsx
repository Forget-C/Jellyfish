import { Alert, Button, Space } from 'antd'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WorkbenchConfirmationActions } from '../../../components/workbench/WorkbenchConfirmationActions'
import { WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import { WorkbenchChatReplyFooter, WorkbenchChatStatus, WorkbenchChatToolCalls } from '../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchConversation } from '../../../components/workbench/WorkbenchConversation'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { bindChatSession, updateChatToolCalls } from '../../../services/chatSession'
import { observeChatSession } from '../../../services/chatSessionObservation'
import { observeChatRequest } from '../../../services/chatTurnLifecycle'
import type { StoryboardAnswer, StoryboardDialogueMessage, StoryboardHistory } from '../../../services/generated'
import { useUiText } from '../../../uiText'

export function StoryboardConversation({ taskId, active, applied, onEnter, resultDetails }: {
  taskId: string
  active: boolean
  applied: boolean
  onEnter: () => void
  resultDetails?: ReactNode
}) {
  const uiText = useUiText()
  const session = useMemo(() => bindChatSession('storyboard', taskId), [taskId])
  const [history, setHistory] = useState<StoryboardHistory>()
  const [connectionError, setConnectionError] = useState(false)
  const [answerError, setAnswerError] = useState('')
  const [note, setNote] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submission = useRef<AbortController>()
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let cursor: number | undefined
    void observeChatSession({
      signal,
      cursor: () => cursor,
      async load() {
        const { data } = await observeChatRequest(session.snapshot(), signal)
        if (data?.kind !== 'storyboard' || !('pending_question' in data.history) || !('messages' in data.history)) throw new Error('Missing storyboard history')
        cursor = data.cursor
        setHistory(data.history)
      },
      events: session.events,
      apply(event) {
        cursor = event.cursor
        if (event.category === 'tool') {
          setHistory(value => value && { ...value, tool_calls: updateChatToolCalls(value.tool_calls, event.payload) })
          return
        }
        if (event.category !== 'scene') return
        const detail = event.detail
        if (event.type === 'storyboard.question' && 'draft_revision' in detail) {
          setHistory(value => ({ ...value, pending_question: detail, messages: value?.messages ?? [], tool_calls: value?.tool_calls ?? [] }))
        } else if (event.type === 'storyboard.message' && 'question_id' in detail && 'role' in detail && 'text' in detail) {
          const message: StoryboardDialogueMessage = detail
          setHistory(value => ({
            tool_calls: value?.tool_calls ?? [],
            pending_question: value?.pending_question?.id === message.question_id ? null : value?.pending_question ?? null,
            messages: value?.messages.some(item => item.id === message.id) ? value.messages : [...(value?.messages ?? []), message],
          }))
        }
      },
      connected: () => setConnectionError(false),
      disconnected: () => setConnectionError(true),
    })
    return () => { controller.abort(); submission.current?.abort() }
  }, [session])

  const question = history?.pending_question
  useEffect(() => {
    setNote(undefined)
    setAnswerError('')
    setBusy(false)
    heading.current?.focus({ preventScroll: true })
  }, [question?.id])
  async function answer(action: StoryboardAnswer['action'], opinion?: string) {
    if (!question || busy || submission.current) return
    const controller = new AbortController()
    submission.current = controller
    setBusy(true)
    setAnswerError('')
    try {
      await observeChatRequest(session.answer({ turnId: taskId,
        requestBody: { question_id: question.id, draft_revision: question.draft_revision, action, opinion } }), controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setAnswerError(apiErrorMessage(cause))
        setBusy(false)
      }
    } finally {
      submission.current = undefined
    }
  }

  const messages = history?.messages ?? []
  const running = active && !messages.some(message => message.role === 'assistant')
  const calls = history?.tool_calls ?? []
  const callDetails = calls.length ? <WorkbenchChatToolCalls calls={calls} /> : undefined
  return <>
    {connectionError && <Alert showIcon type="warning" message={uiText('正在重新连接分镜助手。')} />}
    {messages.length > 0 && <WorkbenchConversation items={messages.map((message, index) => ({
      key: message.id,
      role: message.role === 'user' ? 'user' : 'ai',
      placement: message.role === 'user' ? 'end' : 'start',
      content: applied && message.role === 'assistant' && index === messages.length - 1 ? <Space direction="vertical">
        <span>{uiText(message.text)}</span>
        {resultDetails}
        <Button type="primary" onClick={onEnter}>{uiText('进入画布')}</Button>
      </Space> : uiText(message.text),
    }))} />}
    {(question || !running) && callDetails && <WorkbenchChatReplyFooter details={callDetails} />}
    {question ? <WorkbenchChatDecision title={question.question} ariaLabel={uiText('待确认的分镜问题')}
      headingRef={heading} actions={<WorkbenchConfirmationActions note={note} disabled={false} busy={busy} onNote={setNote}
        onChoose={action => void answer(action === 'approve' ? 'agree' : 'reject')}
        onFeedback={() => void answer('opinion', note?.trim())} />}>
      <div><strong>{uiText('影响范围')}</strong><div>{question.impact}</div></div>
      <div><strong>{uiText('建议处理方式')}</strong><div>{question.suggestion}</div></div>
      {answerError && <Alert showIcon type="error" message={answerError} />}
    </WorkbenchChatDecision> : running &&
      <WorkbenchChatStatus title={uiText('分镜正在生成，关闭助手后会继续。')}>{callDetails}</WorkbenchChatStatus>}
  </>
}
