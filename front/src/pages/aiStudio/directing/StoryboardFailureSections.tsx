import type { ReactNode } from 'react'
import type { StoryboardUserIssue } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { StoryboardIssueSections } from './StoryboardIssueSections'

export function StoryboardFailureSections({ issues, stopReason, retained, suggestion, additionalImpact, diagnostics = [] }: {
  issues: StoryboardUserIssue[]
  stopReason?: string | null
  retained?: boolean
  suggestion: ReactNode
  additionalImpact?: ReactNode
  diagnostics?: string[]
}) {
  const uiText = useUiText()
  return <>
    <StoryboardIssueSections failed
      reason={issues.length ? <>
        <p>{uiText('分镜草案未通过结构校验。')}</p>
        {issues.map((issue, index) => <div key={index}><p>{uiText(issue.explanation)}</p>{issue.context && <blockquote>{issue.context}</blockquote>}</div>)}
        {stopReason && <p>{uiText('执行停止原因')} · {uiText(stopReason)}</p>}
      </> : uiText(stopReason || '分镜生成未完成。')}
      impact={<>
        {issues.map((issue, index) => <div key={index}>{uiText(issue.title)}</div>)}
        {retained !== undefined && <div>{uiText(retained ? '已保留分镜草案，尚未写入画布。' : '本次尝试未写入画布。')}</div>}
        {additionalImpact}
      </>}
      suggestion={suggestion} />
    {!!diagnostics.length && <details><summary>{uiText('本轮技术诊断')}</summary><ul>{diagnostics.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
  </>
}
