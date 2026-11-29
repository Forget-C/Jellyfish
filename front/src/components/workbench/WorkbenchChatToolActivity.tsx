import { useState } from 'react'
import type { ChatToolCall } from '../../services/generated'
import { useUiText } from '../../uiText'
import { workbenchToolLabel } from './WorkbenchChatTurn'

/** Prefer the latest running call. Between calls retain the tool history under the reply phase. */
export function useWorkbenchChatToolActivity(calls?: readonly ChatToolCall[]) {
  const uiText = useUiText()
  const running = calls?.filter(call => call.state === 'started') ?? []
  const current = running.reduce<ChatToolCall | undefined>((latest, call) =>
    latest && (latest.active_since ?? latest.started_at ?? '') > (call.active_since ?? call.started_at ?? '') ? latest : call,
  undefined)
  const tool = current && uiText(workbenchToolLabel(current.name))
  const title = tool ? running.length > 1
    ? uiText('正在调用 {{tool}} · 另有 {{count}} 项执行中', { tool, count: running.length - 1 })
    : uiText('正在调用 {{tool}}', { tool })
    : calls?.length ? uiText('正在生成回复') : undefined
  return { running: !!current, title }
}

/** Move the active disclosure to the footer without affecting other turns in the conversation. */
export function useWorkbenchChatToolDisclosure(sessionId: string | undefined) {
  const [disclosures, setDisclosures] = useState<Record<string, boolean>>({})
  return (turnId?: string) => {
    if (!sessionId || !turnId) return {}
    const key = JSON.stringify([sessionId, turnId])
    return {
      expanded: disclosures[key] ?? false,
      onExpand: (expanded: boolean) => setDisclosures(current => ({ ...current, [key]: expanded })),
    }
  }
}
