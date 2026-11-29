import { DownOutlined } from '@ant-design/icons'
import { Think } from '@ant-design/x'
import { Typography } from 'antd'
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { ChatToolCall } from '../../services/generated'
import { useUiText } from '../../uiText'
import './workbenchChatTurn.css'

type ChatDisclosure = { expanded?: boolean; onExpand?: (expanded: boolean) => void }

export function WorkbenchChatStatus({ title, children, expanded: controlled, onExpand }: {
  title?: ReactNode
  children?: ReactNode
} & ChatDisclosure) {
  const uiText = useUiText()
  const [localExpanded, setLocalExpanded] = useState(false)
  const expanded = controlled ?? localExpanded
  const setExpanded = onExpand ?? setLocalExpanded
  const detailsId = useId()
  const label = title ?? uiText('等待模型响应')
  const hasDetails = Boolean(children)

  return <div role="status" className="wb-chat-turn-status">
    <Think loading blink expanded={hasDetails && expanded} onExpand={hasDetails ? setExpanded : undefined}
      title={hasDetails ? <button type="button" className="wb-chat-turn-status-toggle"
        aria-expanded={expanded} aria-controls={detailsId} onClick={event => {
          event.stopPropagation()
          setExpanded(!expanded)
        }}>{label}</button> : label}>
      {hasDetails ? <div id={detailsId}>{children}</div> : undefined}
    </Think>
  </div>
}

export function WorkbenchChatCopy({ text }: { text: string }) {
  const uiText = useUiText()
  return <Typography.Text className="wb-chat-turn-copy"
    copyable={{ text, tooltips: [uiText('复制正文'), uiText('正文已复制')] }} />
}

export function WorkbenchChatReplyFooter({ text, details, expanded: controlled, onExpand }: {
  text?: string; details?: ReactNode
} & ChatDisclosure) {
  const uiText = useUiText()
  const [localExpanded, setLocalExpanded] = useState(false)
  const expanded = controlled ?? localExpanded
  const setExpanded = onExpand ?? setLocalExpanded
  const detailsId = useId()
  if (!text && !details) return null
  return <div className="wb-chat-reply-footer">
    <div className="wb-chat-reply-actions">
      {text && <WorkbenchChatCopy text={text} />}
      {details && <button type="button" className="wb-chat-details-toggle"
        aria-controls={detailsId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {uiText('调用详情')} <DownOutlined aria-hidden="true" />
      </button>}
    </div>
    {details && <div className="wb-chat-details" id={detailsId} hidden={!expanded}>{details}</div>}
  </div>
}

const toolLabels: Readonly<Record<string, string>> = {
  read_canvas: '读取画布',
  load_canvas_skill: '加载技能',
  generate_image: '生成图片',
  generate_video: '生成视频',
}

export function workbenchToolLabel(name: string) {
  return toolLabels[name] ?? name
}

const toolStates = {
  started: '运行中', paused: '等待用户', completed: '已完成', failed: '失败', unconfirmed: '结果未确认',
} as const

export function closeWorkbenchChatCalls(calls: readonly ChatToolCall[]): ChatToolCall[] {
  return calls.map(call => call.state === 'started' || call.state === 'paused'
    ? { ...call, state: 'unconfirmed', active_since: undefined } : call)
}

export function WorkbenchChatToolCalls({ calls }: { calls: readonly ChatToolCall[] }) {
  const uiText = useUiText()
  const [now, setNow] = useState(Date.now)
  const ticking = calls.some(call => call.state === 'started' && call.started_at)
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [ticking])
  return <ul className="wb-chat-tool-calls">
    {calls.map(call => {
      const label = workbenchToolLabel(call.name)
      const activeSince = call.active_since ?? call.started_at
      const elapsed = call.state === 'started' && activeSince
        ? (call.duration_ms ?? 0) + Math.max(0, now - Date.parse(activeSince)) : call.duration_ms
      return <li key={call.id}>
        <div className="wb-chat-tool-row">
          <div className="wb-chat-tool-name">
            <span>{uiText(label)}</span>
            {label !== call.name && <small>{call.name}</small>}
          </div>
          <div className="wb-chat-tool-metrics">
            <span>{uiText(toolStates[call.state])}</span>
            <span>{typeof elapsed === 'number' && Number.isFinite(elapsed)
              ? uiText('{{seconds}} 秒', { seconds: (elapsed / 1000).toFixed(1) })
              : uiText('耗时未记录')}</span>
          </div>
        </div>
        <code>{call.id}</code>
      </li>
    })}
  </ul>
}
