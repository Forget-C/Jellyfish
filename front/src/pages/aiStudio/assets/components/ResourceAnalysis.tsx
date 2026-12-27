import { useUiText } from '../../../../uiText'
import type { AssetFieldSuggestion } from './assetAnalysisResult'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Space, Tag } from 'antd'
import { FilmService, StudioEntitiesService } from '../../../../services/generated'
import { useCancelableRelationTask } from '../../project/ProjectWorkbench/relationTasks'
import { handleTaskResultSafely } from '../../components/taskResultHelpers'
import { ASSET_FIELDS, previewAssetDescription, type AssetFacts, type AssetFieldName, type StructuredAssetType } from './AssetFactsFields'

/** 保留资产设定检测与逐项采用，结果不直接覆盖用户输入。 */
export function ResourceAnalysis({ kind, id, name, facts, supplement, disabled, onApply, onState, request = 0 }: {
  request?: number;
  kind: StructuredAssetType; id: string; name: string; facts: AssetFacts; supplement: string; disabled: boolean
  onApply: (facts: AssetFacts, supplement: string) => void
  onState: (state: { busy: boolean; cancelling: boolean; cancel: () => Promise<boolean>; completed: boolean; error: string }) => void
}) {
  const uiText = useUiText()
  const [submitting, setSubmitting] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState<AssetFieldSuggestion[]>([])
  const [issues, setIssues] = useState<string[]>([])
  const [baseline, setBaseline] = useState('')
  const [changed, setChanged] = useState(false)
  const pendingRequest = useRef<{ input: string; id: string }>()
  const current = JSON.stringify({ name, facts, supplement })
  const readResult = async (taskId: string) => {
    setReading(true); setError('')
    await handleTaskResultSafely(taskId, { readErrorMessage: uiText("读取检测结果失败"), failedFallbackMessage: uiText("智能检测失败"),
      onEmpty: data => { if (data.status === 'cancelled') setError(uiText("任务已取消")) },
      onSucceeded: (value, data) => {
        setChanged(!!data.metadata?.asset_changed)
        const result = value as { suggestions?: AssetFieldSuggestion[]; issues?: string[] }
        setSuggestions(result.suggestions ?? []); setIssues(result.issues ?? [])
      }, onFailed: text => setError(text), onReadError: () => setError(uiText("读取检测结果失败，请重试")),
    })
    setReading(false)
  }
  const { task, settledTask, trackTaskData, applyCancelData } = useCancelableRelationTask({ enabled: !!id,
    relationType: kind === 'actor' ? 'character_portrait_analysis' : `${kind}_info_analysis`,
    relationEntityId: `${kind}_image:${id}`, onTaskSettled: async taskId => { await readResult(taskId) },
  })
  const settledStatus = settledTask?.status ?? task?.status
  const lastTaskId = (settledTask ?? task)?.taskId
  const busy = submitting || !!task && ['queued', 'running'].includes(task.status)
  const expired = changed || baseline !== current
  const canApply = !expired && !busy && !disabled && !reading && !error
  const active = useRef('')
  useLayoutEffect(() => {
    active.current = !disabled && !busy ? current : ''
    return () => { active.current = '' }
  }, [current, disabled, busy, lastTaskId])
  const cancel = useCallback(async () => {
    if (!task?.taskId) return false
    try {
      const response = await FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({ taskId: task.taskId, requestBody: { reason: '用户取消对象设定检测' } })
      applyCancelData(response.data)
      return true
    } catch { setError(uiText("取消检测失败，请重试")); return false }
  }, [uiText, task?.taskId, applyCancelData])
  useEffect(() => { onState({ busy, cancelling: !!task?.cancelRequested, cancel, completed: !busy && !reading && settledStatus === 'succeeded', error }) }, [busy, task?.cancelRequested, settledStatus, cancel, onState, error, reading])
  const detect = async () => {
    if (busy || reading || disabled || !id) return
    const description = previewAssetDescription(kind, facts, supplement)
    if (!description) { setError(uiText("请先输入描述再进行智能检测")); return }
    setChanged(false); setSubmitting(true); setError(''); setSuggestions([]); setIssues([]); setBaseline(current)
    const input = JSON.stringify([kind, id, description, name])
    const previous = pendingRequest.current
    const request = previous?.input === input ? previous : { input, id: crypto.randomUUID() }
    pendingRequest.current = request
    try {
      const { data } = await StudioEntitiesService.createAssetAnalysisTask({
        entityType: kind, entityId: id, requestBody: { request_id: request.id, description, context: name },
      })
      if (!data) throw new Error('missing asset task receipt')
      if (pendingRequest.current === request) pendingRequest.current = undefined
      trackTaskData(data)
    } catch { setError(uiText("智能检测提交失败，输入已保留")) }
    finally { setSubmitting(false) }
  }
  useEffect(() => { if (request) void detect() }, [request]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="resource-editor-fields"><Space wrap>
    <Button disabled={disabled || busy || reading} loading={submitting} onClick={() => void detect()}>{task || settledTask ? uiText("重新检测") : uiText("智能检测")}</Button>
    {busy && <><span role="status">{task?.cancelRequested ? uiText("等待取消确认") : uiText("智能检测进行中")}</span><Button disabled={task?.cancelRequested} onClick={() => void cancel()}>{uiText("取消检测")}</Button></>}
  </Space>{(changed || baseline && expired) && <Alert type="warning" message={uiText("结果已过期，请重新检测")} />}{settledStatus === 'succeeded' && !reading && !error && !suggestions.length && !issues.length && <p>{uiText("检测完成，暂无修改建议")}</p>}{error && <Alert type="error" message={error} action={lastTaskId && !busy && <Button onClick={() => void readResult(lastTaskId)}>{uiText("重试读取检测结果")}</Button>} />}{issues.map(issue => <Alert key={issue} type="warning" message={issue} />)}
    {suggestions.map(suggestion => {
      const field = ASSET_FIELDS[kind].find(field => field.key === suggestion.field)
      if (!field && suggestion.field !== 'supplementary_info') return null
      return <Card key={suggestion.field} size="small" title={field?.label ?? uiText("补充信息")}>
        <Tag>{suggestion.source === 'explicit' ? uiText("原文提取") : uiText("AI 推断，需确认")}</Tag><p>{suggestion.value}</p>
        {suggestion.evidence && <p>{uiText("原文依据：")}{suggestion.evidence}</p>}
        <Button disabled={!canApply} onClick={async () => {
          if (!lastTaskId || !canApply) return
          setReading(true)
          try {
            const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: lastTaskId })
            if (active.current !== current) return
            if (data?.status !== 'succeeded' || data.metadata?.asset_changed ||
                data.metadata?.asset_id !== id || data.metadata?.asset_type !== kind) {
              setChanged(true)
              return
            }
          } catch {
            setError(uiText("读取检测结果失败，请重试"))
            return
          } finally { setReading(false) }
          const nextFacts = suggestion.field === 'supplementary_info' ? facts : { ...facts, [suggestion.field as AssetFieldName]: suggestion.value }
          const nextSupplement = suggestion.field === 'supplementary_info' ? suggestion.value : supplement
          onApply(nextFacts, nextSupplement); setBaseline(JSON.stringify({ name, facts: nextFacts, supplement: nextSupplement }))
        }}>{uiText("明确采用此项")}</Button>
      </Card>
    })}
  </div>
}
