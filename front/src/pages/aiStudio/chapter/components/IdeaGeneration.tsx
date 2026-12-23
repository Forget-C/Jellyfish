import { useEffect, useState } from 'react'
import { Alert, Button, Input, Modal, Popconfirm, Space } from 'antd'
import { ApiError, FilmService, TextService, type IdeaRequest } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { useCancelableRelationTask } from '../../project/ProjectWorkbench/relationTasks'
import { executeTaskCancel } from '../../components/taskActionHelpers'
import { loadTaskResult } from '../../components/taskResultHelpers'

import { TextComparison } from '../../../../components/TextComparison'

export type IdeaWork = {
  suggestion?: string
  candidates?: { taskId?: string; text: string; edited?: string; basis: IdeaRequest }[]
  pending?: IdeaRequest
  taskId?: string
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
      setWork(old => ({ ...old, pending: undefined, taskId: undefined }))
      return
    }
    try {
      const result = await loadTaskResult(id)
      const text = (result?.result as { candidate?: unknown })?.candidate
      if (result?.metadata?.draft_id !== draftId || result.metadata.project_id !== projectId || typeof text !== 'string') throw new Error()
      setWork(old => old.pending ? { ...old, pending: undefined, taskId: undefined,
        candidates: [...(old.candidates ?? []), { taskId: id, text, basis: old.pending }] } : old)
    } catch {
      setError(uiText('无法读取候选稿'))
    }
  }
  const { task, trackTaskData, applyCancelData } = useCancelableRelationTask({
    enabled, relationType: 'chapter_idea', relationEntityId: draftId,
    onTaskSettled: (id, final) => settle(id, final?.status),
  })
  useEffect(() => {
    const taskId = initial?.taskId
    if (!enabled || !taskId || !initial.pending) return
    const request = FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
    void request.then(({ data }) => {
      if (request.isCancelled) return
      if (data?.operation_key !== 'chapter_idea' || data.metadata?.project_id !== projectId ||
          data.metadata?.draft_id !== draftId) throw new Error()
      trackTaskData(data)
    }).catch(() => { if (!request.isCancelled) setError(uiText('无法读取候选稿')) })
    return () => request.cancel()
  }, [enabled, initial, draftId, projectId, trackTaskData, uiText])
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
      setWork(old => ({ ...old, taskId: data.task_id }))
      if (data.reused && data.status === 'succeeded') await settle(data.task_id, data.status)
      else trackTaskData(data)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500 && cause.status !== 408) {
        setWork(old => ({ ...old, pending: undefined, taskId: undefined }))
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

export function IdeaGeneration({ generation, idea, draft, applyDraft, disabled, hasDecisions, opinions }: {
  generation: ReturnType<typeof useIdeaGeneration>; idea: string; draft: string; disabled: boolean
  applyDraft: (value: string) => void
  hasDecisions: boolean; opinions: string[]
}) {
  const uiText = useUiText()
  const { work, setWork, generate, cancel, task, submitting, error } = generation
  const [reviewId, setReviewId] = useState<string>()
  const [preview, setPreview] = useState(false)
  const [undo, setUndo] = useState<{ before: string; after: string }>()
  const candidate = work.candidates?.find(row => row.basis.request_id === reviewId)
  const edited = candidate?.edited ?? candidate?.text ?? ''
  const close = () => { setReviewId(undefined); setPreview(false) }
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
    {undo && draft === undo.after && <Button disabled={disabled} onClick={() => {
      applyDraft(undo.before)
      setUndo(undefined)
    }}>{uiText('撤销整篇应用')}</Button>}
    {work.candidates?.map(({ text, edited, basis }) => {
      const discard = () => setWork(old => ({ ...old,
        candidates: old.candidates?.filter(row => row.basis.request_id !== basis.request_id) }))
      const changed = edited !== undefined && edited !== text
      return <div key={basis.request_id} className="chapter-editor-field">
        <details><summary>{uiText('生成依据')}</summary>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{[basis.idea, basis.draft, basis.suggestion].join('\n\n')}</div>
        </details>
        <Input.TextArea readOnly aria-label={uiText('候选稿')} value={edited ?? text} autoSize={{ minRows: 2, maxRows: 6 }} />
        <Space wrap>
          <Button onClick={() => setReviewId(basis.request_id)}>{uiText('核对候选稿')}</Button>
          <Popconfirm disabled={!changed} title={uiText('放弃此稿会丢失候选编辑，保留当前正文和任务记录。')}
            okText={uiText('放弃编辑')} cancelText={uiText('保留编辑')} onConfirm={discard}>
            <Button disabled={disabled} onClick={() => { if (!changed) discard() }}>{uiText('不用此稿')}</Button>
          </Popconfirm>
        </Space>
      </div>
    })}
    {candidate && <Modal open width={960} title={uiText('核对候选稿')} onCancel={close} footer={<Space wrap>
      <Button onClick={close}>{uiText('关闭核对')}</Button>
      {preview && <Button onClick={() => setPreview(false)}>{uiText('返回修改')}</Button>}
      <Button type="primary" disabled={disabled || !edited.trim() || edited === draft} onClick={() => {
        if (!preview) return setPreview(true)
        setUndo({ before: draft, after: edited })
        applyDraft(edited)
        close()
      }}>{uiText(preview ? '整篇应用' : '预览整篇替换')}</Button>
    </Space>}>
      {preview ? <>
        <Alert type="warning" message={uiText('整篇应用会覆盖当前编辑中的全部正文，不会创建章节。')} />
        <TextComparison title={uiText('预览整篇替换')} beforeLabel={uiText('当前手改')}
          afterLabel={uiText('替换后正文')} state={{ before: draft, after: edited }} />
      </> : <>
        <label>{uiText('生成时依据')}<Input.TextArea readOnly value={candidate.basis.draft} /></label>
        <TextComparison title={uiText('生成核对')} beforeLabel={uiText('当前手改')}
          afterLabel={uiText('新结果')} state={{ before: draft, after: candidate.text }} />
        <label>{uiText('编辑候选稿')}<Input.TextArea value={edited} readOnly={disabled} rows={6}
          onChange={event => {
            const value = event.target.value
            setWork(old => ({ ...old, candidates: old.candidates?.map(row =>
              row.basis.request_id === reviewId ? { ...row, edited: value } : row) }))
          }} /></label>
      </>}
    </Modal>}
  </>
}
