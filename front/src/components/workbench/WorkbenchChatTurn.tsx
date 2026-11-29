import { Think } from '@ant-design/x'
import { Typography } from 'antd'
import { useId, useState, type ReactNode } from 'react'
import { useUiText } from '../../uiText'
import './workbenchChatTurn.css'

export function WorkbenchChatStatus({ title, children }: {
  title?: ReactNode
  children?: ReactNode
}) {
  const uiText = useUiText()
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const label = title ?? uiText('等待模型响应')
  const hasDetails = Boolean(children)

  return <div role="status" className="wb-chat-turn-status">
    <Think loading blink expanded={hasDetails && expanded} onExpand={hasDetails ? setExpanded : undefined}
      title={hasDetails ? <button type="button" className="wb-chat-turn-status-toggle"
        aria-expanded={expanded} aria-controls={detailsId} onClick={event => {
          event.stopPropagation()
          setExpanded(open => !open)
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

export function WorkbenchChatReplyFooter({ text }: { text?: string }) {
  return text ? <div className="wb-chat-reply-footer"><WorkbenchChatCopy text={text} /></div> : null
}
