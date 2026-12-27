import { useAppearanceRequest } from './useAppearanceRequest'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Space } from 'antd'
import { FilmService, StudioGenerationTasksService, type AppearanceAssistanceRequest } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

type Action = AppearanceAssistanceRequest['action']

/** 建议与实际外貌输入分开保留，仅显式使用才替换输入。离开时停止查看，后台任务仍可查。 */
export type AssistanceDraft = { taskId: string; projectId?: string; source: string; original: string; text: string }

export function CandidateAssistance({ review, onReview, projectId, appearance, disabled, onApply }: {
  review?: AssistanceDraft
  onReview: (next?: AssistanceDraft) => void
  projectId?: string
  appearance: string
  disabled: boolean
  onApply: (value: string) => void
}) {
  const t = useUiText()
  const [pending, setPending] = useState<Action>()
  const [taskId, setTaskId] = useState('')
  const [source, setSource] = useState('')
  const suggestion = review?.text
  const [error, setError] = useState('')
  const extractFailed = t('提取基础外貌失败')
  const optimizeFailed = t('优化提示词失败')
  const request = useAppearanceRequest()
  const ask = async (action: Action) => {
    setPending(action)
    setSource(appearance)
    setError('')
    const requestBody = { text: appearance.trim(), action }
    try {
      const { idempotencyKey, accepted } = request.begin(projectId, requestBody)
      const { data } = projectId
        ? await StudioGenerationTasksService.submitProjectAppearanceAssistance({ projectId, requestBody, idempotencyKey })
        : await StudioGenerationTasksService.submitLibraryAppearanceAssistance({ requestBody, idempotencyKey })
      if (!data?.task_id) throw new Error(request.missing)
      accepted()
      setTaskId(data.task_id)
    } catch (cause) {
      setError(request.uncertain(cause) ? request.missing : (action === 'extract' ? extractFailed : optimizeFailed) + ' · ' + apiErrorMessage(cause))
      setPending(undefined)
    }
  }
  useEffect(() => {
    if (!taskId || !pending) return
    let active = true
    let timer: number | undefined
    const read = async () => {
      try {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
        if (!active) return
        if (data?.status === 'running' || data?.status === 'queued') {
          timer = window.setTimeout(read, 1000)
          return
        }
        const text = data?.result?.text
        if (data?.status === 'succeeded' && typeof text === 'string' && text.trim()) onReview({ taskId, projectId, source, original: text.trim(), text: text.trim() })
        else if (data?.status === 'cancelled') setError(t('任务已取消'))
        else setError(pending === 'extract' ? extractFailed : optimizeFailed)
      } catch {
        if (!active) return
        setError(t('文字建议暂时无法读取，请在任务历史核实后再操作。'))
      }
      setTaskId('')
      setPending(undefined)
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [taskId, pending, extractFailed, optimizeFailed, t, source, onReview, projectId])

  const [checking, setChecking] = useState(false)
  const current = useRef<AssistanceDraft>()
  useLayoutEffect(() => {
    current.current = disabled || review?.source !== appearance || review.projectId !== projectId ? undefined : review
    return () => { current.current = undefined }
  }, [appearance, disabled, review, projectId])
  const apply = async () => {
    if (!review || current.current !== review || checking) return
    setChecking(true)
    try {
      const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: review.taskId })
      if (current.current !== review) return
      if (data?.status !== 'succeeded' || data.result?.text?.trim() !== review.original) throw new Error()
      onApply(review.text.trim())
      onReview(undefined)
      setError('')
    } catch {
      if (current.current === review) setError(t('文字建议暂时无法读取，请在任务历史核实后再操作。'))
    } finally { setChecking(false) }
  }
  const blocked = disabled || !!pending || !appearance.trim() || suggestion !== undefined
  return <>
    <Space wrap>
      <Button loading={pending === 'extract'} disabled={blocked} onClick={() => ask('extract')}>{t('提取基础外貌')}</Button>
      <Button loading={pending === 'optimize'} disabled={blocked} onClick={() => ask('optimize')}>{t('优化提示词')}</Button>
      <span>{t('仅发送上方外貌要求，每次单独调用文字模型。')}</span>
    </Space>
    {error && <Alert type="warning" message={error} />}
    {review && suggestion !== undefined && <>
      <label>{t('文字建议')}
        <Input.TextArea aria-label={t('文字建议')} value={suggestion} autoSize={{ minRows: 2, maxRows: 6 }}
          disabled={disabled} showCount maxLength={8000} onChange={event => onReview({ ...review, text: event.target.value })} />
      </label>
      {review.source !== appearance && <Alert type="warning" message={t('原输入已变化，建议仅供查看。')} />}
      <Space wrap>
        <Button loading={checking} disabled={disabled || !review.taskId || review.projectId !== projectId || review.source !== appearance || !suggestion.trim() || suggestion.length > 8000}
          onClick={() => void apply()}>{t('使用建议')}</Button>
        <Button disabled={disabled} onClick={() => { setError(''); onReview(undefined) }}>{t('放弃建议')}</Button>
      </Space>
    </>}
  </>
}
