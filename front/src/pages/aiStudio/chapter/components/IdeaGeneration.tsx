import { useState } from 'react'
import { Alert, Button, Input, Popconfirm, Space } from 'antd'
import { ApiError, TextService, type IdeaRequest } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { useCancelableRelationTask } from '../../project/ProjectWorkbench/relationTasks'
import { executeTaskCancel } from '../../components/taskActionHelpers'
import { loadTaskResult } from '../../components/taskResultHelpers'

export type IdeaWork = {
  suggestion?: string
  candidates?: { text: string; basis: IdeaRequest }[]
  pending?: IdeaRequest
}

/** 新建稿单独持有生成依据和候选。返回结果只追加到对应草稿，不写正文。 */
export function useIdeaGeneration(enabled: boolean, projectId: string, draftId: string, initial?: IdeaWork) {
  const uiText = useUiText()
  const [work, setWork] = useState<IdeaWork>(initial ?? {})
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const settle = async (id: string, status?: string) => {
    if (status !== 'succeeded') {
      setError(uiText(status === 'cancelled' ? '已取消生成' : '候选稿生成失败'))
      setWork(old => ({ ...old, pending: undefined }))
      return
    }
    try {
      const result = await loadTaskResult(id)
      const text = (result?.result as { candidate?: unknown })?.candidate
      if (result?.metadata?.draft_id !== draftId || result.metadata.project_id !== projectId || typeof text !== 'string') throw new Error()
      setWork(old => old.pending ? { ...old, pending: undefined,
        candidates: [...(old.candidates ?? []), { text, basis: old.pending }] } : old)
    } catch {
      setError(uiText('无法读取候选稿'))
    }
  }
  const { task, trackTaskData, applyCancelData } = useCancelableRelationTask({
    enabled, relationType: 'chapter_idea', relationEntityId: draftId,
    onTaskSettled: (id, final) => settle(id, final?.status),
  })
  const generate = async (idea: string, draft: string) => {
    if (submitting || task) return
    const requestBody = work.pending ?? { idea, draft, suggestion: work.suggestion ?? '', project_id: projectId,
      draft_id: draftId, request_id: crypto.randomUUID() }
    setSubmitting(true)
    setError('')
    setWork(old => ({ ...old, pending: requestBody }))
    try {
      const { data } = await TextService.createIdeaTask({ requestBody })
      if (!data) throw new Error()
      if (data.reused && data.status === 'succeeded') await settle(data.task_id, data.status)
      else trackTaskData(data)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500 && cause.status !== 408) {
        setWork(old => ({ ...old, pending: undefined }))
      }
      const reason = apiErrorMessage(cause)
      setError(reason === 'model_unavailable' ? uiText('默认文本模型不可用，请检查模型设置') : reason)
    } finally {
      setSubmitting(false)
    }
  }
  const cancel = () => task && executeTaskCancel({
    taskId: task.taskId, reason: '取消生成候选稿', applyCancelData,
    cancelledImmediatelyMessage: uiText('已取消生成'), cancelRequestedMessage: uiText('正在取消'),
    fallbackErrorMessage: uiText('取消失败'),
  })
  return { work, setWork, generate, cancel, task, submitting, error }
}

export function IdeaGeneration({ generation, idea, draft, disabled, hasDecisions, opinions }: {
  generation: ReturnType<typeof useIdeaGeneration>; idea: string; draft: string; disabled: boolean
  hasDecisions: boolean; opinions: string[]
}) {
  const uiText = useUiText()
  const { work, setWork, generate, cancel, task, submitting, error } = generation
  const confirm = !work.pending && hasDecisions && !!work.suggestion?.trim()
  return <>
    <label className="chapter-editor-field">{uiText('本次生成建议')}
      <Input.TextArea aria-label={uiText('本次生成建议')} placeholder={uiText('选填，仅指导本次生成')}
        autoSize={{ minRows: 1, maxRows: 4 }} disabled={disabled} value={work.suggestion ?? ''}
        onChange={event => setWork({ ...work, suggestion: event.target.value })} />
    </label>
    <Space wrap>
      {opinions.map((opinion, index) => <Button key={index} disabled={disabled}
        onClick={() => setWork({ ...work, suggestion: [work.suggestion, opinion].filter(Boolean).join('\n') })}>
        {uiText('补充处理意见')} · {opinion.slice(0, 14)}</Button>)}
      {task ? <Button disabled={disabled || task.cancelRequested} onClick={() => void cancel()}>
        {uiText(task.cancelRequested ? '正在取消' : '取消生成')}
      </Button> : <Popconfirm disabled={!confirm} title={uiText('请核对建议与已有决定，冲突时请先调整建议')}
        okText={uiText('保留已有决定并生成')} cancelText={uiText('返回编辑')} onConfirm={() => generate(idea, draft)}>
        <Button loading={submitting} disabled={disabled || (!work.pending && !idea.trim())}
          onClick={() => { if (!confirm) void generate(idea, draft) }}>
          {uiText(work.pending ? '核实生成回执' : work.candidates?.length ? '再次生成' : '生成候选稿')}
        </Button>
      </Popconfirm>}
    </Space>
    {error && <Alert type="warning" message={error} />}
    {work.candidates?.map(({ text, basis }) => <div key={basis.request_id} className="chapter-editor-field">
      <details><summary>{uiText('生成依据')}</summary>
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{[basis.idea, basis.draft, basis.suggestion].join('\n\n')}</div>
      </details>
      <Input.TextArea readOnly aria-label={uiText('候选稿')} value={text} autoSize={{ minRows: 2, maxRows: 6 }} />
      <Button disabled={disabled} onClick={() => setWork(old => ({ ...old,
        candidates: old.candidates?.filter(row => row.basis.request_id !== basis.request_id) }))}>{uiText('不用此稿')}</Button>
    </div>)}
  </>
}
