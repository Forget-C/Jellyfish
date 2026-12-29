import { useEffect, useState } from 'react'
import { Button } from 'antd'
import type { FileDetailRead, FileTaskLocation } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { TaskResultDialog } from '../../components/TaskResultDialog'

const states = {
  queued: '排队中', running: '运行中', pending: '待交接', recoverable: '可恢复候选', unknown: '结果未核清，保留依赖', history: '历史记录',
}

/** 只陈述有权回看的任务，不据此推断全局空闲。 */
export function FileTaskLocations({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const [task, setTask] = useState<{ id: string; trigger: HTMLElement }>()
  // Mount the nested portal closed so StrictMode cannot leave a stale Escape handler above the preview.
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(Boolean(task)) }, [task])
  const rows = detail.task_locations ?? []
  if (!rows.length) return null
  const active = rows.filter(row => row.state !== 'history' && row.state !== 'recoverable')
  const retained = rows.filter(row => row.state === 'recoverable')
  const history = rows.filter(row => row.state === 'history')
  function render(row: FileTaskLocation) {
    const action = row.role === 'input' ? '查看输入任务'
      : row.task_id === detail.generation_task_id ? '查看生成任务' : '查看输出任务'
    return <li key={row.task_id + row.role}>
      {uiText(row.state === 'recoverable' && row.role === 'input' ? '候选恢复所需输入' : states[row.state])} · #{row.task_id}
      <Button type="link" onClick={event => setTask({ id: row.task_id, trigger: event.currentTarget })}>{uiText(action)}</Button>
    </li>
  }
  return <section style={{ overflowWrap: 'anywhere' }}>
    {!!active.length && <><strong>{uiText('活动任务')}</strong><ul>{active.map(render)}</ul></>}
    {!!retained.length && <><strong>{uiText('候选保护')}</strong><ul>{retained.map(render)}</ul></>}
    {!!history.length && <><strong>{uiText('任务历史')}</strong><ul>{history.map(render)}</ul></>}
    {task && <TaskResultDialog open={open} taskId={task.id}
      historyFileId={history.some(row => row.task_id === task.id) ? detail.id : undefined} onClose={() => {
      setTask(undefined)
      requestAnimationFrame(() => task.trigger.focus({ preventScroll: true }))
    }} />}
  </section>
}
