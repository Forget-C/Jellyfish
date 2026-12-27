import { useEffect, useState } from 'react'
import { FilmService, type TaskStatusRead, type CanvasNodeRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { useTaskUiStore } from '../components/taskUiStore'

// 任务中心只缓存近期任务。重开时按真实任务编号补读取消终态。
export function CancellationStatus({ node }: { node: CanvasNodeRead }) {
  const t = useUiText()
  const taskId = node.task_id
  const live = useTaskUiStore(state => taskId ? state.serverItems[taskId] : undefined)
  const [saved, setSaved] = useState<TaskStatusRead>()
  const stopped = node.status === 'cancelled'
  useEffect(() => {
    if (!stopped || !taskId || live?.status === 'cancelled') return
    const request = FilmService.getTaskStatusApiV1FilmTasksTaskIdStatusGet({ taskId })
    request.then(response => setSaved(response.data ?? undefined)).catch(() => setSaved(undefined))
    return () => request.cancel()
  }, [taskId, stopped, live?.status])
  if (!stopped && node.stage !== 'cancelling') return null
  const receipt = stopped && live?.status !== 'cancelled' ? saved : live
  const remote = receipt?.remote_cancellation
  const label = remote ? {
    requested: '远端取消中', accepted: '远端取消已受理', confirmed: '远端已取消',
    unsupported: '远端不支持取消', rejected: '远端拒绝取消', unconfirmed: '远端取消未确认',
  }[remote] : stopped && receipt?.started_at_ts === null ? '尚未发出请求' : '远端取消未确认'
  return <small>{t(stopped ? '本地已停止' : '本地取消中')} · {t(label)}
    {label !== '尚未发出请求' && <> · {t('已发出的请求可能产生费用。')}</>}
  </small>
}
