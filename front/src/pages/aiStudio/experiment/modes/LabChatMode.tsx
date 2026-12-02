import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { MessageOutlined, PlusOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { Suggestion } from '@ant-design/x'
import { Alert, Button, Input, Upload } from 'antd'
import { ExperimentHistory } from '../components/ExperimentHistory'
import { WorkbenchChatReplyFooter, WorkbenchChatStatus, WorkbenchChatToolCalls } from '../../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchChatChoice, WorkbenchChatDecision, WorkbenchChatDecisionEntry } from '../../../../components/workbench/WorkbenchChatDecision'
import { useWorkbenchChatToolActivity, useWorkbenchChatToolDisclosure } from '../../../../components/workbench/WorkbenchChatToolActivity'
import { ExperimentMessageBubble } from '../components/ExperimentMessageBubble'
import { applyReply, bindChatSession, chatClient, closeChatToolCalls, updateChatToolCalls } from '../../../../services/chatSession'
import { observeChatRequest, useChatTurnLifecycle, type ChatTurnAdapter } from '../../../../services/chatTurnLifecycle'
import { ApiError, FilmService, LlmService, type ChatEvent, type ChatToolCall, type ExperimentMessageRead, type ExperimentSessionRead, type LabChatSnapshot, type LabModels, type FileRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { useExperimentLeaveStatus } from '../ExperimentLeaveGuard'
import { ExperimentMediaTask } from '../components/ExperimentMediaTask'
import { ExperimentTaskStatus } from '../components/ExperimentTaskStatus'
import { elapsedBetween, ExperimentElapsed } from '../components/ExperimentElapsed'
import { ExperimentReferenceImage } from '../components/ExperimentReferenceImage'
import { buildFileDownloadUrl } from '../../assets/utils'
import { useExperimentModels } from '../hooks/useExperimentModels'
import { ExperimentOptionBar } from '../components/ExperimentOptionBar'
import { ExperimentComposer } from '../components/ExperimentComposer'
import { useExperimentReferenceUpload } from '../hooks/useExperimentReferenceUpload'

type ModelKind = 'text' | 'image' | 'video'
const labels = { text: '主聊天模型', image: '图片模型', video: '视频模型' }
type Props = {
  sessionId?: string
  ensureSession: (kind: 'chat') => Promise<ExperimentSessionRead>
  render: (parts: { history: ReactNode; composer: ReactNode; hasMessages: boolean }) => ReactNode
}

function ChatModelChoice({kind, value, disabled, onChange, footer}: {
  kind: ModelKind; value?: string | null; disabled: boolean; onChange: (id: string) => void; footer?: ReactNode
}) {
  const uiText = useUiText()
  const {models, modelsFailed, modelsLoading, loadModels} = useExperimentModels(kind, () => {})
  return <div className="experiment-chat-model">
    {kind !== 'text' && <span>{uiText(labels[kind])} </span>}
    <ExperimentOptionBar models={models} modelId={value ?? undefined} disabled={disabled}
      modelsFailed={modelsFailed} modelsLoading={modelsLoading} modelLabel={labels[kind]} modelFooter={footer}
      onRefreshModels={() => void loadModels(true)} onModelOpenChange={open => { if (open) void loadModels() }}
      onModelChange={id => { if (id) onChange(id) }} templates={[]} onTemplateChange={() => {}}>
      {({modelControl}) => modelControl}
    </ExperimentOptionBar>
  </div>
}

function mergeMessages(previous: ExperimentMessageRead[], updates: ExperimentMessageRead[]) {
  const rows = new Map(previous.map(message => [message.id, message]))
  for (const message of updates) rows.set(message.id, message)
  return [...rows.values()].sort((first, second) => first.sequence - second.sequence)
}

function applyChatEvent(snapshot: LabChatSnapshot, event: ChatEvent): LabChatSnapshot {
  if (event.cursor <= snapshot.cursor) return snapshot
  const next = {...snapshot, cursor: event.cursor}
  const currentTurn = event.turn_id === snapshot.active_turn
  if (event.category === 'message' && currentTurn) {
    next.partial_reply = applyReply(snapshot.partial_reply ?? '', event.payload)
  } else if (event.category === 'turn') {
    if (event.type === 'turn.accepted' || currentTurn) {
      next.active_turn = event.type === 'turn.accepted' ? event.turn_id : null
      next.partial_reply = ''
      next.question = null
      if (event.type !== 'turn.accepted' && event.turn_id && snapshot.tool_calls?.[event.turn_id]) {
        next.tool_calls = {...snapshot.tool_calls, [event.turn_id]: closeChatToolCalls(snapshot.tool_calls[event.turn_id])}
      }
    }
    if (event.payload.message) next.messages = mergeMessages(snapshot.messages, [event.payload.message])
  } else if (event.category === 'tool' && event.turn_id) {
    next.tool_calls = {...snapshot.tool_calls, [event.turn_id]: updateChatToolCalls(snapshot.tool_calls?.[event.turn_id], event.payload)}
    if (event.payload.message) next.messages = mergeMessages(snapshot.messages, [event.payload.message])
  } else if (event.category === 'scene' && event.type === 'message.recorded' && 'message' in event.detail && 'role' in event.detail.message) {
    next.messages = mergeMessages(snapshot.messages, [event.detail.message])
  } else if (event.category === 'task') {
    const {messages, ...receipt} = event.payload
    next.messages = mergeMessages(snapshot.messages, messages ?? []).map(message =>
      message.task_id === receipt.task_id && message.role === 'task'
        ? {...message, payload: {...message.payload, turn_id: event.turn_id}, media_receipt: receipt, status: receipt.status} : message)
  } else if (event.type === 'question.answered' && currentTurn) {
    next.question = null
  }
  return next
}

async function readLabSnapshot(sessionId: string, signal: AbortSignal) {
  const {data} = await observeChatRequest(bindChatSession('chat', sessionId).snapshot(), signal)
  if (data?.kind !== 'chat' || !('models' in data.history)) throw new Error('Invalid laboratory chat snapshot')
  return data.history
}

const labLifecycle: ChatTurnAdapter<LabChatSnapshot> = {
  read: readLabSnapshot,
  events: (sessionId, cursor, signal, connected) => bindChatSession('chat', sessionId).events(cursor, signal, connected),
  async apply(snapshot, event, signal) {
    if (event.type !== 'question.asked' || event.turn_id !== snapshot.active_turn) {
      return applyChatEvent(snapshot, event)
    }
    // A question on the wire can already be answered by a different observer.
    const current = await readLabSnapshot(snapshot.session_id, signal)
    if (current.cursor < event.cursor) throw new Error('Laboratory snapshot is behind the question')
    return current
  },
  active: snapshot => snapshot.active_turn
    ? {id: snapshot.active_turn, questionId: snapshot.question?.id}
    : undefined,
  outcome(snapshot, turnId) {
    const status = [...snapshot.messages].reverse().find(row => row.role === 'assistant' &&
      row.payload?.turn_id === turnId && !row.payload.tool_error)?.status
    if (status === 'completed' || status === 'failed' || status === 'stopped' || status === 'interrupted') return status
  },
  async stop(sessionId, turnId, signal) {
    const {data} = await observeChatRequest(chatClient.labStop({sessionId, turnId}), signal)
    if (!data) throw new Error('Missing stop snapshot')
    return data
  },
}

/** One composer for the lab chat profile. Server snapshots own admission and history. */
export function LabChatMode({ sessionId, ensureSession, render }: Props) {
  const uiText = useUiText()
  const lifecycle = useChatTurnLifecycle(sessionId, labLifecycle)
  const { snapshot, stoppableTurn, stop } = lifecycle
  const [models, setModels] = useState<LabModels>({})
  const [text, setText] = useState('')
  const [files, setFiles] = useState<FileRead[]>([])
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const draftVersion = useRef(0)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const initialized = useRef(false)
  const upload = useExperimentReferenceUpload<string>(() => {}, uiText('上传失败'))
  const errorText = useCallback((detail?: string) => detail === 'ASSISTANT_MODEL_INPUT_UNSUPPORTED' ? uiText('主聊天模型无法理解此素材，请更换模型后发送') :
      detail === 'CHAT_TOOL_MODEL_REQUIRED' ? uiText('请选择支持工具调用的主聊天模型') :
      detail === 'CHAT_IMAGE_MODEL_REQUIRED' ? uiText('请先选择图片模型') :
      detail === 'CHAT_VIDEO_MODEL_REQUIRED' ? uiText('请先选择视频模型') :
      detail || uiText('请求失败'), [uiText])
  const failureText = useCallback((failure: unknown) =>
    errorText(failure instanceof ApiError ? failure.body?.message : failure instanceof Error ? failure.message : undefined), [errorText])
  const report = useCallback((failure: unknown) => setError(failureText(failure)), [failureText])

  useEffect(() => {
    let current = true
    const load = async () => {
      const settings = await LlmService.getModelSettingsApiV1LlmModelSettingsGet()
      if (!current) return
      if (!initialized.current) setModels({ text: settings.data?.default_text_model_id, image: settings.data?.default_image_model_id, video: settings.data?.default_video_model_id })
    }
    void load().catch(e => { if (current) report(e) })
    return () => { current = false }
  }, [report])

  useEffect(() => {
    if (snapshot && !initialized.current) {
      initialized.current = true
      setModels(snapshot.models)
    }
  }, [snapshot])

  const sending = submitting || lifecycle.commandPending
  const draftLocked = (submitting || lifecycle.busy) && !lifecycle.reconnecting && !lifecycle.uncertain
  useExperimentLeaveStatus(Boolean(text.trim() || files.length))

  const selectModel = async (kind: ModelKind, value: string) => {
    initialized.current = true
    if (!sessionId) { setModels(old => ({ ...old, [kind]: value })); return }
    setSaving(true)
    try {
      const selected = await chatClient.labModels({ sessionId, requestBody: { [kind]: value } })
      if (selected.data) setModels(selected.data)
    } catch (e) { report(e) } finally { setSaving(false) }
  }
  const busy = submitting || lifecycle.busy
  const canSend = Boolean(text.trim()) && !busy && !saving && !upload.uploading
  const modelSelect = (kind: ModelKind, footer?: ReactNode) => <ChatModelChoice key={kind} kind={kind} value={models[kind]} footer={footer}
    disabled={busy || saving} onChange={id => void selectModel(kind, id)} />
  const send = async () => {
    if (!canSend || inFlight.current) return
    inFlight.current = true
    const version = draftVersion.current
    const restoreDraft = () => {
      if (!mounted.current || draftVersion.current !== version) return
      setText(text)
      setFiles(files)
    }
    setSubmitting(true)
    setError('')
    setText('')
    setFiles([])
    try {
      const body = {request_id: crypto.randomUUID(), text, file_ids: files.map(file => file.id)}
      const session = await ensureSession('chat')
      if (!mounted.current) return
      const bound = bindChatSession('chat', session.id)
      if (!sessionId) await chatClient.labModels({sessionId: session.id, requestBody: models})
      if (!mounted.current) return
      const result = await lifecycle.submit(session.id, {
        turnId: body.request_id,
        send: () => bound.send({requestBody: body}),
      })
      if (!result || result.outcome === 'failed') restoreDraft()
    } catch (e) {
      if (mounted.current) report(e)
      restoreDraft()
    } finally {
      inFlight.current = false
      if (mounted.current) setSubmitting(false)
    }
  }
  const question = snapshot?.question
  const [decisionTarget, setDecisionTarget] = useState<HTMLDivElement | null>(null)
  const [closedQuestion, setClosedQuestion] = useState<string>()
  const questionKey = question && JSON.stringify([sessionId, snapshot.active_turn, question.id])
  const answer = async (fileId: string) => {
    if (!sessionId || !snapshot?.active_turn || !question || inFlight.current) return
    inFlight.current = true
    setError('')
    const turnId = snapshot.active_turn
    const bound = bindChatSession('chat', sessionId)
    try {
      await lifecycle.submit(sessionId, {
        turnId,
        questionId: question.id,
        send: () => bound.answer({turnId, requestBody: {question_id: question.id, file_id: fileId}}),
      })
    } catch (e) { report(e) }
    finally { inFlight.current = false }
  }
  const editText = (value: string) => {
    draftVersion.current++
    setText(value)
  }
  const editFiles = (update: (current: FileRead[]) => FileRead[]) => {
    draftVersion.current++
    setFiles(update)
  }
  const messageText = (row: ExperimentMessageRead) => {
    if (row.payload?.tool_error) {
      const tool = row.payload.tool
      const title = tool === 'generate_image' ? '图片生成未能开始' : tool === 'generate_video' ? '视频生成未能开始' : '工具执行失败'
      return <div className="experiment-media-task">
        <p role="status">{uiText(title)}</p>
        {row.content && <p className="experiment-result-error">{errorText(row.content)}</p>}
      </div>
    }
    if (row.status !== 'failed') return row.content || ''
    const reason = row.payload?.error_code ? errorText(row.payload.error_code) : uiText('生成失败')
    return [row.content, reason].filter(Boolean).join('\n')
  }
  const mediaKind = (row: ExperimentMessageRead) =>
    row.payload?.modality === 'video' || row.media_receipt?.parameters?.kind === 'video_generation' ? 'video' : 'image'
  const cancelTask = async (taskId: string) => {
    try {
      const { data } = await FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({
        taskId, requestBody: { reason: 'user_cancelled' },
      })
      return Boolean(data)
    } catch (error) { report(error); return false }
  }
  const renderMessage = (row: ExperimentMessageRead, hasLead: boolean) => {
    const receipt = row.media_receipt
    if (row.task_id && row.role === 'task') {
      if (row.payload?.modality === 'analysis') {
        const active = row.status === 'queued' || row.status === 'running'
        const { simplified_script_text: text, simplification_summary: summary } = row.payload.result ?? {}
        const taskId = row.task_id
        return <div className="experiment-media-task">
          <ExperimentTaskStatus status={row.status ?? undefined} progress={row.payload.progress} />
          {active && <Button type="text" size="small" disabled={Boolean(row.payload.cancel_requested)} onClick={() => void cancelTask(taskId)}>
            {uiText(row.payload.cancel_requested ? '正在取消' : '取消任务')}
          </Button>}
          {row.status === 'succeeded' && typeof text === 'string' && <p style={{whiteSpace: 'pre-wrap'}}>{text}</p>}
          {row.status === 'succeeded' && typeof summary === 'string' && <p>{summary}</p>}
          {typeof row.payload.error === 'string' && <p className="experiment-result-error">{row.payload.error}</p>}
        </div>
      }
      const kind = mediaKind(row)
      const urls = receipt?.artifacts?.filter(file => !file.deleted).flatMap(file => buildFileDownloadUrl(file.file_id) ?? []) ?? []
      return <ExperimentMediaTask kind={kind} hideActivityLabel={hasLead} receipt={receipt ?? undefined} status={receipt?.status ?? row.status ?? undefined}
        progress={receipt?.progress} error={receipt?.error || row.payload?.error} urls={urls}
        unavailable={(lifecycle.reconnecting || lifecycle.uncertain) && (receipt?.status === 'running' || receipt?.status === 'queued')}
        onRetry={() => void lifecycle.refresh()}
        sourceUrl={row.payload?.source_file_id ? buildFileDownloadUrl(row.payload.source_file_id) : undefined}
        onCancel={receipt ? () => cancelTask(receipt.task_id) : undefined} />
    }
    return messageText(row)
  }
  const messages = snapshot?.messages ?? []
  const tasksByTurn = new Map<string, ExperimentMessageRead[]>()
  for (const row of messages) {
    if (row.role !== 'task' || typeof row.payload?.turn_id !== 'string') continue
    const turn = row.payload.turn_id
    const tasks = tasksByTurn.get(turn) ?? []
    tasks.push(row)
    tasksByTurn.set(turn, tasks)
  }
  const turnElapsed = (row: ExperimentMessageRead) => {
    const timing = row.payload?.turn_timing
    if (row.role !== 'assistant' || !timing) return undefined
    let finished = timing.finished_at_ms
    for (const task of tasksByTurn.get(row.payload?.turn_id) ?? []) {
      if (task.payload?.modality === 'analysis') {
        const taskFinished = task.payload.finished_at_ts
        if (typeof taskFinished !== 'number' || !Number.isFinite(taskFinished)) return undefined
        finished = Math.max(finished, taskFinished * 1000)
        continue
      }
      const receipt = task.media_receipt
      const taskFinished = receipt?.finished_at_ms
      if (typeof taskFinished !== 'number' || !Number.isFinite(taskFinished) ||
        !receipt || !['succeeded', 'failed', 'cancelled'].includes(receipt.status)) return undefined
      finished = Math.max(finished, taskFinished)
    }
    return elapsedBetween(timing.accepted_at_ms, finished)
  }
  const activeCalls = snapshot?.active_turn ? snapshot.tool_calls?.[snapshot.active_turn] ?? [] : []
  const toolActivity = useWorkbenchChatToolActivity(activeCalls)
  const toolDisclosure = useWorkbenchChatToolDisclosure(sessionId)
  const callsForReply = (row: ExperimentMessageRead): ChatToolCall[] => {
    const turnId = row.payload?.turn_id
    return row.role === 'assistant' && !row.payload?.tool_error && turnId !== snapshot?.active_turn
      ? snapshot?.tool_calls?.[turnId] ?? [] : []
  }
  const partialReply = snapshot?.partial_reply ? <ExperimentMessageBubble identity={uiText('模型')} tone="assistant">
    {snapshot.partial_reply}
  </ExperimentMessageBubble> : null
  const firstActiveMedia = partialReply && snapshot?.active_turn
    ? tasksByTurn.get(snapshot.active_turn)?.find(task => ['queued', 'running'].includes(task.media_receipt?.status ?? ''))
    : undefined
  const waitingForReply = !partialReply && !question && (sending || snapshot?.active_turn) &&
    (activeCalls.length > 0 ||
      !tasksByTurn.get(snapshot?.active_turn ?? '')?.some(task => ['queued', 'running'].includes(task.media_receipt?.status ?? '')))
  const hasMessages = messages.length > 0 || Boolean(waitingForReply || snapshot?.active_turn || question || snapshot?.partial_reply)
  const feedback = error || upload.uploadError?.message || (lifecycle.error ? failureText(lifecycle.error) : undefined)
  return render({
    hasMessages,
    history: <ExperimentHistory messageCount={messages.length || Number(hasMessages)} emptyDescription={uiText('暂无会话消息')}>
      {messages.map(row => {
        const calls = callsForReply(row)
        return <Fragment key={row.id}>
          {firstActiveMedia?.id === row.id && partialReply}
          <ExperimentMessageBubble
            identity={uiText(row.role === 'user' ? '你' : row.role === 'task'
              ? row.payload?.modality === 'analysis' ? '原文精简' : mediaKind(row) === 'video' ? '视频生成' : '图片生成' : '模型')}
            footer={row.role === 'assistant' && !row.payload?.tool_error
              ? <WorkbenchChatReplyFooter text={row.content}
                details={calls.length > 0 ? <WorkbenchChatToolCalls calls={calls} /> : undefined}
                {...toolDisclosure(row.payload?.turn_id)} /> : undefined}
            status={<ExperimentElapsed milliseconds={turnElapsed(row)} />}
            tone={row.role === 'user' ? 'user' : 'assistant'} result={row.role === 'task'}
            media={row.role === 'task' && row.payload?.modality !== 'analysis'
              ? {kind: mediaKind(row), receipt: row.media_receipt ?? undefined, hideElapsed: true} : undefined}>
            {renderMessage(row, firstActiveMedia?.id === row.id)}
          </ExperimentMessageBubble>
        </Fragment>
      })}
      {!firstActiveMedia && partialReply}
      {!question && (toolActivity.running || waitingForReply) && <WorkbenchChatStatus
        title={toolActivity.title} {...toolDisclosure(snapshot?.active_turn ?? undefined)}>
        {activeCalls.length > 0 && <WorkbenchChatToolCalls calls={activeCalls} />}
      </WorkbenchChatStatus>}
      {question && questionKey && <WorkbenchChatDecisionEntry key={questionKey} title={uiText('选择要修订的产物')}
        placement={{ target: decisionTarget, open: closedQuestion !== questionKey,
          setOpen: open => setClosedQuestion(open ? undefined : questionKey) }}>
        <WorkbenchChatDecision title={uiText('选择要修订的产物')}
          kind={{ label: uiText('问题'), icon: <MessageOutlined aria-hidden="true" /> }}>
          <div className="wb-chat-decision-choices">
            {question.options.map(option => <WorkbenchChatChoice key={option.file_id} disabled={sending}
              description={option.prompt} onChoose={() => void answer(option.file_id)}>
              #{option.sequence}.{option.ordinal + 1} {option.name}
            </WorkbenchChatChoice>)}
          </div>
        </WorkbenchChatDecision>
      </WorkbenchChatDecisionEntry>}
    </ExperimentHistory>,
    composer: <><div ref={setDecisionTarget} className="wb-chat-decision-slot experiment-chat-decision-slot" />
    <ExperimentComposer inline options={modelSelect('text',
      <details className="experiment-modality-settings"><summary>{uiText('模态配置')}</summary>
        {modelSelect('image')} {modelSelect('video')}
      </details>)} onSubmit={() => void send()}
      submitting={sending}
      submitDisabled={!canSend}
      addAction={<Upload accept="image/*,video/*" disabled={draftLocked || upload.uploading} showUploadList={false} beforeUpload={file => {
        void upload.uploadFile(file, 'chat', saved => editFiles(old => [...old, saved]))
        return false
      }}><Button type="text" className="experiment-add-trigger" icon={<PlusOutlined />} title={uiText('添加素材')}
        aria-label={uiText('添加素材')} disabled={draftLocked || upload.uploading} /></Upload>}
      stopAction={stoppableTurn ? {
        label: uiText('停止回复'), loading: lifecycle.stopping, disabled: lifecycle.stopping,
        onClick: () => void stop(),
      } : undefined}
      feedback={(files.length || feedback) ? <>
        {files.length > 0 && <div className="experiment-chat-attachments">
          {files.map(file => <Button key={file.id} disabled={draftLocked} title={file.name}
            aria-label={uiText('移除{{label}}：{{name}}', { label: uiText('素材'), name: file.name })}
            icon={file.type === 'image' ? <ExperimentReferenceImage id={file.id} name={file.name} /> : <VideoCameraOutlined />}
            onClick={() => editFiles(old => old.filter(f => f.id !== file.id))}><span>{file.name}</span> ×</Button>)}
        </div>}
        {feedback && <Alert type="error" message={feedback} />}
      </> : null}>
      <Suggestion block items={['/imagegen', '/videogen'].map(value => ({ label: value, value }))} onSelect={value => editText(value + ' ')}>
        {({ onTrigger, onKeyDown, open }) => <Input.TextArea aria-label={uiText('聊天消息')} placeholder={uiText('输入消息，或添加素材')}
          variant="borderless" className="experiment-prompt-input" autoSize={{ minRows: 1, maxRows: 6 }} disabled={draftLocked} value={text}
          onChange={event => { editText(event.target.value); onTrigger(event.target.value === '/' ? undefined : false) }}
          onKeyDown={event => { if (open) onKeyDown(event) }}
          onPressEnter={event => { if (!open && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() } }} />}
      </Suggestion>
    </ExperimentComposer></>,
  })
}
