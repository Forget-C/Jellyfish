import { useState } from 'react'
import { Alert, Button } from 'antd'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { StudioGenerationTasksService, type TaskOutputRead, type TaskResultRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'

// 已领取不等于已外发。缺少回执时仅排队取消可以明确标为未发送。
function stoppedBeforeStart(result: TaskResultRead) {
  return result.status === 'cancelled' && result.started_at_ts === null && !result.remote_cancellation &&
    !result.generation_delivery?.provider_task_id && !result.metadata?.appearance_candidate?.external_status
}

export function ImageCancellation({ result }: { result: TaskResultRead }) {
  const t = useUiText()
  const cancelled = result.status === 'cancelled'
  if (!result.cancel_requested && !result.remote_cancellation) return null
  if (stoppedBeforeStart(result)) return <p>{t('尚未发出请求')}</p>
  const cancellation = result.remote_cancellation ? {
    requested: t('已请求取消，等待远端确认'),
    accepted: t('远端取消已受理'),
    confirmed: t('远端已取消'),
    unsupported: t('已停止等待，远端不支持取消'),
    rejected: t('已停止等待，远端拒绝取消'),
    unconfirmed: t('已停止等待，远端取消未确认'),
  }[result.remote_cancellation] : null
  return <p>
    <span>{cancellation ?? (cancelled ? t('已停止等待，远端取消未确认') : t('已请求取消，等待执行结束'))}</span>
    {' · '}<span>{t('已发出的请求可能产生费用。')}</span>
  </p>
}

/** 每个请求位置独立核对。任务终态不能证明外部执行、归档或原目标交付均已成功。 */
export function CandidateProgress({ result, output, onRetry }: {
  result: TaskResultRead
  output?: TaskOutputRead
  onRetry?: (id: string) => void
}) {
  const t = useUiText()
  const basis = result.metadata?.appearance_candidate
  if (!basis) return null
  const rejected = result.error_code === 'generation_rejected'
  const canRetry = result.status === 'failed' && !output && !basis.edit_source &&
    (rejected || result.error_code === 'provider_failed' && basis.external_status === 'failed')
  const generated = output || result.stage === 'saving' || basis.external_status === 'succeeded'
  const archiveFailed = result.status === 'failed' && !output && basis.external_status === 'succeeded'
  const unavailable = result.error_code === 'archive_missing' || result.error_code === 'archive_expired'
  const unknown = t('无法核实')
  const pending = t('未进入')
  const notStarted = result.status === 'queued' || stoppedBeforeStart(result)
  const confirmed = result.remote_cancellation === 'confirmed'
  const cancelled = result.status === 'cancelled'
  const external = generated ? t('已受理并生成')
    : confirmed ? t('远端已取消')
    : rejected ? t('提供方已拒绝')
    : notStarted ? pending
    : basis.external_status === 'failed' ? t('已受理，生成失败')
    : basis.external_status === 'accepted' ? t('已受理，生成结果待核实')
    : t('受理与产出无法核实')
  const archive = output ? (output.deleted ? t('已归档，原件不可用') : t('已归档'))
    : cancelled && (confirmed || generated) ? t('已取消，未归档')
    : generated ? (result.status === 'failed' ? t('失败') : result.status === 'running' ? t('归档中') : unknown)
    : rejected || notStarted || result.status === 'running' || basis.external_status === 'failed' ? pending : unknown
  const delivery = !basis.portrait_actor_id ? t('无需写入')
    : cancelled ? t('已取消，不再补入档案')
    : !output ? pending
    : output.delivery_status === 'published' ? t('已补入原演员档案')
    : output.delivery_status === 'conflicted' ? t('写入冲突') : unknown
  return <div className="text-sm [overflow-wrap:anywhere]">
    <p className="flex flex-wrap gap-x-3"><span>{t('外部执行')} · {external}</span><span>{t('文件归档')} · {archive}</span></p>
    {result.stage === 'submission_unknown' && <Alert type="warning" showIcon
      message={t('外发受理未知，请先核实原任务。再次生成可能重复消耗。')} />}
    {!notStarted && !confirmed && <ImageCancellation result={result} />}
    {confirmed && <p>{t('已发出的请求可能产生费用。')}</p>}
    {basis.archive_source ? <p>{t('原图任务')} · {basis.archive_source}</p>
      : result.retry_of_task_id && <p>{t('重试来源')} · {result.retry_of_task_id}</p>}
    {output && <p>{t('输出')} #{output.ordinal + 1} · {output.file_id}</p>}
    <p>{t('原目标')} · <span>{delivery}</span></p>
    {output && !output.deleted && !cancelled && basis.portrait_actor_id && output.delivery_status !== 'published' &&
      <p>{t('已归档，尚未补入原演员档案')}</p>}
    {(!output || output.deleted) && <p>{t('后续采用')} · {output ? unknown : pending}</p>}
    {basis.retry_task_id ? <p>{archiveFailed ? t('归档任务') : t('重试任务')} · {basis.retry_task_id}</p>
      : !unavailable && (archiveFailed || canRetry) && <RetryPhoto key={result.task_id} taskId={result.task_id} recover={archiveFailed}
          label={archiveFailed ? (basis.can_retrieve ? t('取回原图并重新归档') : t('检查留存并重新归档')) : t('仅重试这一张')} onRetry={onRetry} />}
  </div>
}

export function RetryPhoto({ taskId, label, recover, onRetry }: { taskId: string; label: string; recover: boolean; onRetry?: (id: string) => void }) {
  const t = useUiText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [child, setChild] = useState('')
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const { data } = recover
        ? await StudioGenerationTasksService.recoverAppearanceArchive({ taskId })
        : await StudioGenerationTasksService.retryAppearanceTask({ taskId })
      if (!data) throw new Error(t('未收到重试回执，请查回原任务。'))
      setChild(data.task_id)
      onRetry?.(data.task_id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  if (child) return <p>{recover ? t('归档任务') : t('重试任务')} · {child}</p>
  return <>
    <p>{recover ? t('只取回已有结果，不会重新生成。') : t('沿用原参数和目标，重新生成一张，可能产生费用。')}</p>
    <Button loading={busy} onClick={submit}>{label}</Button>
    {error && <Alert message={error} type="warning" />}
  </>
}
