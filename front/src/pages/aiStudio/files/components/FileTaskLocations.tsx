import { useState } from 'react'
import { Button } from 'antd'
import type { FileDetailRead, FileTaskLocation } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { TaskResultDialog } from '../../components/TaskResultDialog'

const states = {
  queued: '排队中', running: '运行中', pending: '待交接', unknown: '结果未核清，保留依赖', history: '历史记录',
}

/** 只陈述有权回看的任务，不据此推断全局空闲。 */
export function FileTaskLocations({ detail }: { detail: FileDetailRead }) {
  const uiText = useUiText()
  const [taskId, setTaskId] = useState<string>()
  const rows = detail.task_locations ?? []
  if (!rows.length) return null
  const active = rows.filter(row => row.state !== 'history')
  const history = rows.filter(row => row.state === 'history')
  function render(row: FileTaskLocation) {
    const action = row.role === 'input' ? '查看输入任务'
      : row.task_id === detail.generation_task_id ? '查看生成任务' : '查看输出任务'
    return <li key={row.task_id + row.role}>
      {uiText(states[row.state])} · #{row.task_id}
      <Button type="link" onClick={() => setTaskId(row.task_id)}>{uiText(action)}</Button>
    </li>
  }
  return <section style={{ overflowWrap: 'anywhere' }}>
    {!!active.length && <><strong>{uiText('活动任务')}</strong><ul>{active.map(render)}</ul></>}
    {!!history.length && <><strong>{uiText('任务历史')}</strong><ul>{history.map(render)}</ul></>}
    {taskId && <TaskResultDialog taskId={taskId} onClose={() => setTaskId(undefined)} />}
  </section>
}
