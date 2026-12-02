import { useState } from 'react'
import { bindChatSession } from './chatSession'
import { ApiError } from './generated'

type CompactionState = 'running' | 'done' | 'empty' | 'busy' | 'changed' | 'failed'
const compactionMessages = {
  running: '正在压缩对话',
  done: '对话已压缩',
  empty: '暂无可压缩的较早轮次。',
  busy: '请先处理当前回复、待答问题和排队消息。',
  changed: '有新消息，压缩未应用。可重新发起。',
  failed: '压缩未完成，可继续对话或重试。',
} as const

/** Keep feedback tied to the session whose compact command produced it. */
export function useChatCompaction(kind: 'canvas' | 'chat', sessionId: string | undefined, blocked: boolean, conversationGeneration?: number) {
  const [compaction, setCompaction] = useState<{ sessionId: string; conversationGeneration?: number; state: CompactionState }>()
  const state = compaction?.sessionId === sessionId && compaction?.conversationGeneration === conversationGeneration ? compaction?.state : undefined
  const running = state === 'running'
  const notice = blocked && !running ? 'busy' : state
  const compact = async () => {
    if (!sessionId || blocked || running) return
    const attempt = { sessionId, conversationGeneration, state: 'running' as const }
    setCompaction(attempt)
    const finish = (state: CompactionState) => setCompaction(current => current === attempt ? { ...attempt, state } : current)
    try {
      const { data } = await bindChatSession(kind, sessionId, conversationGeneration).compact()
      if (typeof data !== 'boolean') throw new Error('Invalid conversation compaction response')
      finish(data ? 'done' : 'empty')
    } catch (error) {
      const detail = error instanceof ApiError ? error.body?.message ?? error.body?.detail : undefined
      finish(detail === 'CHAT_COMPACTION_BUSY' ? 'busy' : detail === 'CHAT_COMPACTION_CHANGED' ? 'changed' : 'failed')
    }
  }
  return { running, notice: notice && compactionMessages[notice], compact }
}
