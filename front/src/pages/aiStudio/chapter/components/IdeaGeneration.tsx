import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Modal, Popconfirm, Space } from 'antd'
import { ApiError, FilmService, TextService, type IdeaRequest } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { useCancelableRelationTask } from '../../project/ProjectWorkbench/relationTasks'
import { executeTaskCancel } from '../../components/taskActionHelpers'
import { loadTaskResult } from '../../components/taskResultHelpers'

import { TextComparison } from '../../../../components/TextComparison'

type Selection = {
  source?: Range
  target?: Range
  draft: string
  idea: string
  suggestion: string
}

export type IdeaWork = {
  review?: { id: string; partial?: boolean; preview?: boolean }
  suggestion?: string
  round?: number
  candidates?: { round?: number; taskId?: string; text: string; edited?: string; basis: IdeaRequest; selection?: Selection }[]
  failed?: { id: string; basis: IdeaRequest }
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
      setWork(old => old.taskId === id && old.pending ? { ...old, pending: undefined, taskId: undefined,
        failed: status === 'failed' ? { id, basis: old.pending } : undefined } : old)
      return
    }
    try {
      const result = await loadTaskResult(id)
      const text = (result?.result as { candidate?: unknown })?.candidate
      if (result?.metadata?.draft_id !== draftId || result.metadata.project_id !== projectId || typeof text !== 'string') throw new Error()
      setWork(old => {
        if (!old.pending || old.taskId !== id) return old
        const round = (old.round ?? old.candidates?.length ?? 0) + 1
        return { ...old, round, failed: undefined, pending: undefined, taskId: undefined,
          candidates: [...(old.candidates ?? []), { round, taskId: id, text, basis: old.pending }] }
      })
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
  const generate = async (idea: string, draft: string, retry?: IdeaWork['failed']) => {
    if (submitting || task) return
    const requestBody = work.pending ?? (retry ? { ...retry.basis, retry_of_task_id: retry.id,
      request_id: crypto.randomUUID() } : { idea, draft, suggestion: work.suggestion ?? '', project_id: projectId,
      draft_id: draftId, request_id: crypto.randomUUID() })
    setSubmitting(true)
    setError('')
    setWork(old => ({ ...old, pending: requestBody }))
    try {
      const { data } = await TextService.createIdeaTask({ requestBody })
      if (!data) throw new Error()
      setWork(old => ({ ...old, taskId: data.task_id }))
      if (data.reused && data.status !== 'queued' && data.status !== 'running') await settle(data.task_id, data.status)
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

export function IdeaGeneration({ targetCandidate, generation, idea, draft, applyDraft, disabled, hasDecisions, opinions }: {
  targetCandidate?: string
  generation: ReturnType<typeof useIdeaGeneration>; idea: string; draft: string; disabled: boolean
  applyDraft: (value: string) => void
  hasDecisions: boolean; opinions: string[]
}) {
  const uiText = useUiText()
  const { work, setWork, generate, cancel, task, submitting, error } = generation
  const { id: reviewId, partial, preview } = work.review ?? {}
  const review = (id?: string, partial = false, preview = false) =>
    setWork(old => ({ ...old, review: id ? { id, partial, preview } : undefined }))
  const [undo, setUndo] = useState<{ before: string; after: string }>()
  const candidates = work.candidates ?? []
  const candidate = candidates.find(row => row.basis.request_id === reviewId)
  const roundLabel = (basis: IdeaRequest, round: number) => [
    uiText('第 {{round}} 轮', { round }),
    basis.idea !== idea && uiText('创意已变化'),
    basis.draft !== draft && uiText('正文已变化'),
    (basis.suggestion ?? '') !== (work.suggestion ?? '') && uiText('建议已变化'),
  ].filter(Boolean).join(' · ')
  const staleRetry = !!candidate?.basis.retry_of_task_id &&
    (candidate.basis.draft !== draft || candidate.basis.idea !== idea || candidate.basis.suggestion !== (work.suggestion ?? ''))
  const edited = candidate?.edited ?? candidate?.text ?? ''
  const close = () => review()
  const updateSelection = (selection?: Selection, preview = false) => setWork(old => ({
    ...old, review: reviewId ? { id: reviewId, partial: true, preview } : undefined,
    candidates: old.candidates?.map(row => row.basis.request_id === reviewId ? { ...row, selection } : row),
  }))
  const action = uiText(work.pending ? '核实生成回执' : work.candidates?.length ? '再次生成' : '生成候选稿')
  const confirm = !work.pending && hasDecisions && !!work.suggestion?.trim()
  return <>
    <label className="chapter-editor-field">{uiText('本次生成建议')}
      <Input.TextArea aria-label={uiText('本次生成建议')} placeholder={uiText('选填，仅指导本次生成')}
        autoSize={{ minRows: 1, maxRows: 4 }} disabled={disabled} value={work.suggestion ?? ''}
        onChange={event => setWork({ ...work, suggestion: event.target.value })} />
    </label>
    <p>{uiText('每次生成都会向模型发送最初创意、当前正文和本次生成建议，可能产生费用。')}</p>
    <Space wrap>
      {opinions.map((opinion, index) => <Button key={index} disabled={disabled}
        onClick={() => setWork({ ...work, suggestion: [work.suggestion, opinion].filter(Boolean).join('\n') })}>
        {uiText('补充处理意见')} · {opinion.slice(0, 14)}</Button>)}
      {task ? <Button disabled={disabled || task.cancelRequested} onClick={() => void cancel()}>
        {uiText(task.cancelRequested ? '正在取消' : '取消生成')}
      </Button> : <Popconfirm disabled={!confirm} title={uiText('请核对建议与已有决定，冲突时请先调整建议')}
        okText={uiText('保留已有决定并生成')} cancelText={uiText('返回编辑')} onConfirm={() => generate(idea, draft)}>
        <Button aria-label={action} loading={submitting} disabled={disabled || (!work.pending && !idea.trim())}
          onClick={() => { if (!confirm) void generate(idea, draft) }}>
          {action}
        </Button>
      </Popconfirm>}
    </Space>
    {work.failed && !work.pending && !task && <Alert type="warning"
      message={uiText('重试将使用失败任务的原稿和原建议，可能再次计费。')}
      action={<Button disabled={disabled || submitting}
        onClick={() => void generate(idea, draft, work.failed)}>{uiText('按原输入重试')}</Button>} />}
    {work.pending && !task && !submitting && <Alert type="warning"
      message={uiText('生成回执待核实。将按原请求查询，若未受理将提交原输入。另行生成可能重复调用并计费。')} />}
    {error && <Alert type="warning" message={error} />}
    {undo && draft === undo.after && <Button disabled={disabled} onClick={() => {
      applyDraft(undo.before)
      setUndo(undefined)
    }}>{uiText('撤销整篇应用')}</Button>}
    {candidates.map(({ round, taskId, text, edited, basis }, index) => {
      const discard = () => setWork(old => ({ ...old,
        candidates: old.candidates?.filter(row => row.basis.request_id !== basis.request_id) }))
      const changed = edited !== undefined && edited !== text
      return <div key={basis.request_id} className="chapter-editor-field">
        <span role="status">{roundLabel(basis, round ?? index + 1)}</span>
        {taskId && targetCandidate === taskId && <span role="status">{uiText('指定任务的候选稿')}</span>}
        <details><summary>{uiText('生成依据')}</summary>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{[basis.idea, basis.draft, basis.suggestion].join('\n\n')}</div>
        </details>
        <Input.TextArea readOnly aria-label={uiText('候选稿')} value={edited ?? text} autoSize={{ minRows: 2, maxRows: 6 }} />
        <Space wrap>
          <Button onClick={() => review(basis.request_id)}>{uiText('核对候选稿')}</Button>
          <Popconfirm disabled={!changed} title={uiText('放弃此稿会丢失候选编辑，保留当前正文和任务记录。')}
            okText={uiText('放弃编辑')} cancelText={uiText('保留编辑')} onConfirm={discard}>
            <Button disabled={disabled} onClick={() => { if (!changed) discard() }}>{uiText('不用此稿')}</Button>
          </Popconfirm>
        </Space>
      </div>
    })}
    {candidate && <Modal open width={960} title={uiText('核对候选稿')} onCancel={close}
      modalRender={node => <div onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        if (!event.defaultPrevented && !event.nativeEvent.isComposing) close()
      }}>{node}</div>}
      footer={partial ? null : <Space wrap>
      <Button onClick={close}>{uiText('关闭核对')}</Button>
      {!preview && <Button disabled={disabled || staleRetry || !edited.trim()} onClick={() => review(reviewId, true)}>{uiText('局部取用')}</Button>}
      {preview && <Button onClick={() => review(reviewId)}>{uiText('返回修改')}</Button>}
      <Button type="primary" disabled={disabled || staleRetry || !edited.trim() || edited === draft} onClick={() => {
        if (!preview) return review(reviewId, false, true)
        setUndo({ before: draft, after: edited })
        applyDraft(edited)
        close()
      }}>{uiText(preview ? '整篇应用' : '预览整篇替换')}</Button>
    </Space>}>
      <p>{roundLabel(candidate.basis, candidate.round ?? candidates.indexOf(candidate) + 1)}</p>
      {candidate.basis.idea !== idea && <TextComparison title={uiText('最初创意')} beforeLabel={uiText('生成时创意')}
        afterLabel={uiText('当前创意')} state={{ before: candidate.basis.idea, after: idea }} />}
      {(candidate.basis.suggestion ?? '') !== (work.suggestion ?? '') && <TextComparison title={uiText('本次生成建议')}
        beforeLabel={uiText('生成时建议')} afterLabel={uiText('当前建议')}
        state={{ before: candidate.basis.suggestion ?? '', after: work.suggestion ?? '' }} />}
      {staleRetry && <Alert type="warning" message={uiText('输入已变化，原任务重试结果仅供比较。')} />}
      {partial && !staleRetry ? <PartialAdoption key={JSON.stringify([reviewId, draft, edited])}
        draft={draft} edited={edited} disabled={disabled} back={() => review(reviewId)}
        idea={idea} suggestion={work.suggestion ?? ''} selection={candidate.selection}
        preview={preview} update={updateSelection}
        apply={value => { updateSelection(); setUndo(undefined); applyDraft(value); close() }} /> : preview ? <>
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
              row.basis.request_id === reviewId ? { ...row, edited: value, selection: undefined } : row) }))
          }} /></label>
      </>}
    </Modal>}
  </>
}

type Range = { start: number; end: number }

/** The textarea reports UTF-16 offsets in LF-normalized text. Slice the original
 * string to preserve line endings and distinguish identical passages. */
function Passage({ value, target, range, choose }: {
  value: string; target?: boolean; range?: Range; choose: (range?: Range) => void
}) {
  const t = useUiText()
  const field = useRef<React.ComponentRef<typeof Input.TextArea>>(null)
  const [visited, setVisited] = useState(false)
  const label = t(target ? '正文位置' : '候选选段')
  function capture() {
    const node = field.current?.resizableTextArea?.textArea
    if (!node) return
    const position = (offset: number) => {
      let i = 0
      for (let n = 0; n < offset; n++) {
        if (value[i] === '\r' && value[i + 1] === '\n') i++
        i++
      }
      return i
    }
    const start = position(node.selectionStart)
    const end = position(node.selectionEnd)
    choose(target || end > start ? { start, end } : undefined)
  }
  return <div>
    <label>{label}
      <Input.TextArea ref={field} readOnly rows={7} value={value}
        onFocus={() => { setVisited(true); choose(undefined) }} />
    </label>
    <Button disabled={!visited} onClick={capture}>{t(target ? '指定位置' : '选用此段')}</Button>
    {range && <div role="status" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {t('段落')} {value.slice(0, range.start).split(/\r\n?|\n/).length} · {value.slice(range.start, range.end) || t('在光标处插入')}
    </div>}
  </div>
}

function PartialAdoption({ draft, edited, disabled, back, apply, idea, suggestion, selection, preview, update }: {
  draft: string; edited: string; disabled: boolean; back: () => void; apply: (value: string) => void
  idea: string; suggestion: string; selection?: Selection; preview?: boolean
  update: (selection?: Selection, preview?: boolean) => void
}) {
  const t = useUiText()
  const source = selection?.source
  // Keep the chosen passage, but never reuse offsets against changed inputs.
  const stale = selection?.target && (selection.draft !== draft || selection.idea !== idea || selection.suggestion !== suggestion)
  const target = stale ? undefined : selection?.target
  const showingPreview = preview && source && target
  const current = { source, target, draft, idea, suggestion }
  const result = source && target
    ? draft.slice(0, target.start) + edited.slice(source.start, source.end) + draft.slice(target.end)
    : draft
  return <>
    {showingPreview ? <TextComparison title={t('预览局部取用')} beforeLabel={t('当前手改')}
      afterLabel={t('替换后正文')} state={{ before: draft, after: result }} /> : <>
      {stale && <Alert type="warning" message={t('输入已变化，请重新指定正文位置。')} />}
      <p>{t('选取候选文字，再在正文中选中要替换的文字或放置插入光标。')}</p>
      <div className="text-comparison">
        <Passage value={edited} range={source} choose={next => update({ ...current, source: next })} />
        <Passage target value={draft} range={target} choose={next => update({ ...current, target: next })} />
      </div>
    </>}
    <Space wrap>
      <Button onClick={showingPreview ? () => update(current) : back}>{t(showingPreview ? '返回修改' : '返回整篇比较')}</Button>
      <Button type="primary" disabled={disabled || result === draft}
        onClick={() => showingPreview ? apply(result) : update(current, true)}>
        {t(showingPreview ? '应用选段' : '预览局部取用')}
      </Button>
    </Space>
  </>
}
