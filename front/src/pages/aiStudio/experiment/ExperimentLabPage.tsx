/** 统一实验室页面：负责会话与路由，模态组件仅负责各自的生成能力。 */
import { useUiText } from '../../../uiText'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { ReactNode } from 'react'
import { ExperimentLeaveStatusContext, useExperimentLeaveGuard } from './ExperimentLeaveGuard'
import { ExperimentLabLayout } from './components/ExperimentLabLayout'
import { ExperimentSessionSidebar } from './components/ExperimentSessionSidebar'
import { useExperimentSessions, type ExperimentLabType } from './hooks/useExperimentSessions'
import { LabChatMode } from './modes/LabChatMode'
import { TextExperimentMode } from './modes/TextExperimentMode'
import { ImageExperimentMode } from './modes/ImageExperimentMode'
import { VideoExperimentMode } from './modes/VideoExperimentMode'

function parseMode(mode: string | null): ExperimentLabType | undefined {
  if (mode === 'chat' || mode === 'text' || mode === 'image' || mode === 'video') return mode
  return undefined
}

type LabSlots = { history: ReactNode; composer: ReactNode; clearContent?: () => Promise<void>; resetConversation?: () => void; overlays?: ReactNode; hasMessages?: boolean; disabled?: boolean }

/** 将会话选择写入唯一实验室路由，同时使草稿态保持显式模态。 */
export default function ExperimentLabPage() {
  const uiText = useUiText()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialSessionId = useRef(searchParams.get('session') ?? undefined).current
  const lastRouteKeyRef = useRef(searchParams.toString())
  const skipSessionWriteRef = useRef(false)
  const requestedMode = parseMode(searchParams.get('mode'))
  const initialLabType = useRef(initialSessionId ? undefined : requestedMode).current
  const sidebarTrigger = useRef<HTMLButtonElement>(null)
  const actionsTrigger = useRef<HTMLButtonElement>(null)
  const [contextRevision, setContextRevision] = useState(0)
  const { register, request, allowNavigation, dialog, dirty, textRunActive, isTextRunActive, pendingNavigation } = useExperimentLeaveGuard()
  const {
    sessions, selectedSession, selectedSessionId, selectedLabType, loading, failedTypes, reloadSessions,
    selectDraft, selectSession, ensureSession, renameSession, deleteSession, clearSessionMessages,
  } = useExperimentSessions({ initialSessionId, initialLabType })

  /** 响应浏览器前进/后退及同路由导航，避免内部 URL 回写覆盖外部选择。 */
  useEffect(() => {
    const routeKey = searchParams.toString()
    if (routeKey === lastRouteKeyRef.current) return
    lastRouteKeyRef.current = routeKey
    setContextRevision(revision => revision + 1)
    const routeSessionId = searchParams.get('session')
    if (routeSessionId) {
      void reloadSessions({ sessionId: routeSessionId })
      return
    }
    skipSessionWriteRef.current = true
    selectDraft(requestedMode ?? 'chat')
  }, [reloadSessions, requestedMode, searchParams, selectDraft])

  /** 草稿首提创建会话后补写 URL；已有会话切换均由显式操作写入。 */
  useEffect(() => {
    if (skipSessionWriteRef.current) {
      skipSessionWriteRef.current = false
      return
    }
    // A first receipt can arrive while a browser navigation is blocked; keep the user's choice open.
    if (pendingNavigation || loading || searchParams.get('session') || !selectedSessionId) return
    const next = new URLSearchParams(searchParams)
    next.delete('mode')
    next.set('session', selectedSessionId)
    lastRouteKeyRef.current = next.toString()
    allowNavigation(() => setSearchParams(next, { replace: true }))
  }, [allowNavigation, loading, pendingNavigation, searchParams, selectedSessionId, setSearchParams])

  /** 切换历史会话；模态由服务端会话的 lab_type 决定。 */
  const handleSelectSession = (session: typeof sessions[number]) => {
    setContextRevision(revision => revision + 1)
    selectSession(session)
    const next = new URLSearchParams(searchParams)
    next.delete('mode')
    next.set('session', session.id)
    lastRouteKeyRef.current = next.toString()
    if (next.toString() !== searchParams.toString()) allowNavigation(() => setSearchParams(next))
  }

  /** 进入草稿态时同步 URL，确保刷新后仍保留所选模态。 */
  const handleStartDraft = (labType: ExperimentLabType) => {
    // 显式新建草稿使上一份未落库草稿的异步回执失效；首提回写会话 ID 沿用原上下文。
    setContextRevision(revision => revision + 1)
    selectDraft(labType)
    const next = new URLSearchParams(searchParams)
    next.delete('session')
    next.set('mode', labType)
    lastRouteKeyRef.current = next.toString()
    if (next.toString() !== searchParams.toString()) allowNavigation(() => setSearchParams(next))
  }

  /** 删除后恢复全局最新会话；没有历史时回到多模态草稿。 */
  const handleDeleteSession = async (sessionId: string) => {
    const deletingCurrent = sessionId === selectedSessionId
    if (deletingCurrent && isTextRunActive()) throw new Error(uiText("文本生成中，不能删除当前会话"))
    const next = await deleteSession(sessionId)
    if (!deletingCurrent) return
    if (next) handleSelectSession(next)
    else handleStartDraft('chat')
  }

  const welcome = {
    chat: uiText("今天想创作什么？"),
    text: uiText("想聊些什么？"),
    image: uiText("想生成什么图片？"),
    video: uiText("想生成什么视频？"),
  }
  /** 统一装配布局与侧栏，确保不同模态不再拥有独立页面框架。 */
  // render-prop 工厂返回布局节点，不是匿名 React 组件。
  // eslint-disable-next-line react/display-name
  const renderLayout = (title: string) => (slots: LabSlots) => (
    <ExperimentLabLayout
      title={title}
      welcomeTitle={slots.composer && welcome[selectedLabType]}
      hasMessages={slots.hasMessages}
      sessionTitle={selectedSession?.title}
      draft={!selectedSessionId}
      clearContent={slots.clearContent}
      resetConversation={slots.resetConversation}
      sidebarTrigger={sidebarTrigger}
      actionsTrigger={actionsTrigger}
      sidebar={(close) => <ExperimentSessionSidebar
        value={selectedSessionId}
        sessions={sessions}
        loading={loading}
        failedTypes={failedTypes}
        onRetry={() => void reloadSessions({
          sessionId: searchParams.get('session') ?? selectedSessionId,
          labType: requestedMode,
          currentSession: selectedSession,
        })}
        currentSessionDirty={dirty}
        currentSessionGenerating={textRunActive}
        onChange={session => {
          if (session.id === selectedSessionId) { close(); return }
          request(() => { handleSelectSession(session); close() })
        }}
        onStartDraft={labType => request(() => { handleStartDraft(labType); close() })}
        onRename={async (sessionId, title) => { await renameSession(sessionId, title) }}
        onDelete={handleDeleteSession}
      />}
      history={slots.history}
      composer={slots.composer}
      overlays={slots.overlays}
    />
  )

  const requestedSession = searchParams.get('session')
  // 指定会话的类型仍待核实时，不在原地址挂载其他模态的发送入口。
  if (requestedSession && selectedSessionId !== requestedSession && (loading || failedTypes.length > 0)) {
    return renderLayout(uiText("实验室"))({
      history: <span role="status">{loading ? uiText("加载中") : uiText("读取会话失败")}</span>,
      composer: null,
    })
  }

  return <ExperimentLeaveStatusContext.Provider value={register}>
    {selectedLabType === 'chat'
      ? <LabChatMode key={contextRevision} sessionId={selectedSessionId} sessionTitle={selectedSession?.title}
          onResetClosed={() => actionsTrigger.current?.focus({ preventScroll: true })}
          ensureSession={ensureSession} render={renderLayout(uiText("实验室 · 多模态聊天"))} />
      : selectedLabType === 'image'
      ? <ImageExperimentMode key={contextRevision} sessionId={selectedSessionId} ensureSession={ensureSession} clearSessionMessages={clearSessionMessages} render={renderLayout(uiText("实验室 · 图片"))} />
      : selectedLabType === 'video'
        ? <VideoExperimentMode key={contextRevision} sessionId={selectedSessionId} ensureSession={ensureSession} clearSessionMessages={clearSessionMessages} render={renderLayout(uiText("实验室 · 视频"))} />
        : <TextExperimentMode key={contextRevision} sessionId={selectedSessionId} ensureSession={ensureSession} onClearSession={clearSessionMessages} render={renderLayout(uiText("实验室 · 文本"))} />}
    {dialog}
  </ExperimentLeaveStatusContext.Provider>
}
