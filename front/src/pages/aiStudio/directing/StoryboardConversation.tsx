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
import type { StoryboardAnswer, StoryboardDialogueMessage, StoryboardHistory, StoryboardQuestion } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { StoryboardIssueSections } from './StoryboardIssueSections'

export function StoryboardConversation({ taskId, active, progress, applied, onEnter, resultDetails }: {
  taskId: string
  active: boolean
  progress?: string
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
  const feedback = useRef<{ text: string; id: string }>()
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
    feedback.current = undefined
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
    if (opinion && feedback.current?.text !== opinion) feedback.current = { text: opinion, id: crypto.randomUUID() }
    try {
      await observeChatRequest(session.answer({ turnId: taskId,
        requestBody: { question_id: question.id, draft_revision: question.draft_revision, action, opinion,
          feedback_id: opinion ? feedback.current?.id : undefined } }), controller.signal)
      if (opinion) {
        feedback.current = undefined
        setNote(undefined)
        setBusy(false)
      }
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
  const running = active && messages[messages.length - 1]?.role !== 'assistant'
  const calls = history?.tool_calls ?? []
  const callDetails = calls.length ? <WorkbenchChatToolCalls calls={calls} /> : undefined
  const questionContext = (detail: StoryboardQuestion) => <StoryboardIssueSections
    reason={detail.question} impact={detail.impact} suggestion={detail.suggestion} />
  return <>
    {connectionError && <Alert showIcon type="warning" message={uiText('正在重新连接分镜助手。')} />}
    {messages.length > 0 && <WorkbenchConversation items={messages.map((message, index) => {
      const isUser = message.role === 'user'
      let content: ReactNode = uiText(message.text)
      if (isUser && message.answered_question) {
        content = <><div>{content}</div><details><summary>{uiText('查看已处理问题')}</summary>
          {questionContext(message.answered_question)}
        </details></>
      } else if (!isUser) {
        const canEnter = applied && index === messages.length - 1
        if (canEnter || message.result_details?.length) {
          content = <Space direction="vertical"><span>{content}</span>
            {message.result_details?.map(detail => <span key={detail}>{uiText(detail)}</span>)}
            {canEnter && <>{resultDetails}<Button type="primary" onClick={onEnter}>{uiText('进入画布')}</Button></>}
          </Space>
        }
      }
      return { key: message.id, role: isUser ? 'user' : 'ai', placement: isUser ? 'end' : 'start', content }
    })} />}
    {(question || !running) && callDetails && <WorkbenchChatReplyFooter details={callDetails} />}
    {question ? <WorkbenchChatDecision title={uiText('待确认的分镜问题')} ariaLabel={uiText('待确认的分镜问题')}
      headingRef={heading} actions={<WorkbenchConfirmationActions note={note} disabled={false} busy={busy} onNote={setNote}
        onChoose={action => void answer(action === 'approve' ? 'agree' : 'reject')}
        onFeedback={() => void answer('opinion', note?.trim())} />}>
      {questionContext(question)}
      {answerError && <Alert showIcon type="error" message={answerError} />}
    </WorkbenchChatDecision> : running &&
      <WorkbenchChatStatus title={progress ?? uiText('分镜正在生成，关闭助手后会继续。')}>{callDetails}</WorkbenchChatStatus>}
  </>
}
