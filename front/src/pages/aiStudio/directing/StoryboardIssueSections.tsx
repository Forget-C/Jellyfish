import type { ReactNode } from 'react'
import { useUiText } from '../../../uiText'

export function StoryboardIssueSections({ failed, reason, impact, suggestion }: {
  failed?: boolean
  reason: ReactNode
  impact: ReactNode
  suggestion: ReactNode
}) {
  const uiText = useUiText()
  return <>
    <div><strong>{uiText(failed ? '失败原因' : '待确认原因')}</strong><div>{reason}</div></div>
    <div><strong>{uiText('影响范围')}</strong><div>{impact}</div></div>
    <div><strong>{uiText('处理建议')}</strong><div>{suggestion}</div></div>
  </>
}
