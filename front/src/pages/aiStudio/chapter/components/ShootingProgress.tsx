import { Button, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { FilmService, type PlanRead, type TaskResultRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sceneDesigns } from './ShootingImpact'
import { pendingScriptTargets } from './scriptItems'
import type { DesignFocus } from './designFocus'

type Props = {
  plan: PlanRead
  work: string[]
  directionTask?: string
  disabled: boolean
  running: boolean
  review: (task: TaskResultRead) => void
  locate: (focus: DesignFocus) => void
}

export function ShootingProgress(props: Props) {
  const t = useUiText()
  const [open, setOpen] = useState(!!props.directionTask)
  return <section aria-label={t('设计进度')} style={{ marginBlock: 12, overflowWrap: 'anywhere' }}>
    <Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('收起设计进度') : t('查看设计进度')}</Button>
    {open && <ProgressRows {...props} />}
  </section>
}

// 只在展开时读本人可见的执行回执。任务中心按新到旧分页，正式决定始终从方案读取。
function ProgressRows({ plan, work, directionTask, disabled, running, review, locate }: Props) {
  const t = useUiText()
  const [refresh, setRefresh] = useState(0)
  const [tasks, setTasks] = useState<TaskResultRead[]>()
  const [error, setError] = useState(false)
  const source = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    let stopped = false
    let timer: number
    const load = async () => {
      const rows: TaskResultRead[] = []
      let cursor: string | null | undefined
      do {
        const { data } = await FilmService.listTasksApiV1FilmTasksGet({
          targetType: 'shooting_direction', targetId: plan.id, cursor,
        })
        if (!data) throw new Error()
        for (const row of data.items) {
          if (stopped) return
          if (row.source?.chapter_id !== plan.chapter_id || row.status === 'cancelled' && row.task_id !== directionTask) continue
          const { data: task } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: row.task_id })
          if (task?.metadata?.plan_id === plan.id && task.metadata.chapter_id === plan.chapter_id) rows.push(task)
        }
        cursor = data.next_cursor
      } while (!stopped && cursor)
      if (stopped) return
      setTasks(rows)
      if (rows.some(task => task.status === 'queued' || task.status === 'running')) {
        timer = window.setTimeout(() => void load().catch(failed), 2000)
      }
    }
    const failed = () => { if (!stopped) setError(true) }
    setError(false)
    setTasks(undefined)
    void load().catch(failed)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [plan, refresh, directionTask, running])
  const selected = tasks?.find(row => row.task_id === directionTask)
  const focused = useRef(false)
  useEffect(() => {
    if (selected && !focused.current) {
      source.current?.scrollIntoView({ block: 'center' })
      focused.current = true
    }
  }, [selected])
  const script = plan.structured_script
  const pending = pendingScriptTargets(script)
  const direction = plan.direction
  const labels: Record<string, string> = {
    camera: t('摄影'), art: t('美术'), sound: t('声音'), editing: t('剪辑'),
    direction: t('导演'), performance: t('表演'), blocking: t('走位'),
  }
  const order = work.length ? work : plan.shooting_order
  const scope = script.scenes.filter(scene => order.includes(scene.id))
  const scenes = scope.map(scene => {
    const number = script.scenes.indexOf(scene) + 1
    const positions = new Map([[scene.id, ''], ...scene.items.map(item => [item.id, item.text] as const),
      ...(scene.participants ?? []).map(person => [person.id, person.name] as const)])
    const decisions = sceneDesigns(scene, direction)
    for (const target of positions.keys()) {
      const local = direction?.decisions?.[target]
      const common = direction?.shared?.find(row => row.targets.includes(target))
      if (local || common) decisions.push({ id: target, part: 'direction', text: local || common!.text,
        label: local ? t('导演') : t('共同设计') })
    }
    const rows = new Map<string, { part: string; target: string; state: string; text: string; todo: boolean; done: boolean; task?: TaskResultRead }>()
    for (const { part, id, text, label } of decisions) {
      const changed = !!plan.design_reviews?.[part]?.[id]?.length ||
        part === 'camera' && direction?.camera?.[id]?.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
      const reused = label === t('共同设计')
      rows.set(part + ':' + id, { part, target: id, state: changed ? t('依据已变化') : reused ? t('已复用') : t('已完成'),
        text, done: !changed, todo: changed })
    }
    // 同一专业、同一决定只看最近一次执行。后来人工补齐的决定覆盖旧失败。
    for (const task of tasks ?? []) {
      if (task.status === 'cancelled') continue
      const meta = task.metadata!
      for (const [part, target] of Object.entries<string>(meta.design_targets ?? {})) {
        if (!positions.has(target)) continue
        const key = part + ':' + target
        const existing = rows.get(key)
        if (existing?.task) continue
        const outcome = task.result?.parts?.[part] ?? task.result
        const active = task.status === 'queued' || task.status === 'running'
        const current = meta.review_revision === plan.revision && meta.applicable_parts?.includes(meta.collaboration_request ? part : 'single')
        if (existing && !active && !current) continue
        const failed = task.status === 'failed' || outcome?.status === 'failed'
        const unnecessary = current && outcome?.status === 'unnecessary'
        const state = task.status === 'queued' ? t('已排队') : task.status === 'running' ? t('正在执行')
          : failed ? t('失败') + ' · ' + t('续办待授权') : outcome?.status === 'blocked' ? t('等待前置') + ' · ' + t('待补资料')
          : !current ? t('依据已变化') : unnecessary ? t('无需单独设计') : t('待核对')
        rows.set(key, { part, target, state, text: outcome?.text || task.error || '', task,
          todo: !active && !unnecessary, done: unnecessary })
      }
    }
    const items = [...rows.values()]
    const waits = scene.items.filter(item => pending.has(item.id))
    const todos = items.filter(row => row.todo).length + waits.length
    const partial = items.some(row => row.done) && (todos || items.some(row => !row.done))
    return <div key={scene.id}>
      <strong>{t('第 {{count}} 场', { count: number })} · {scene.heading || scene.title || scene.location} · {
        !items.length && !waits.length ? t('尚未处理') : partial ? t('部分完成') : t('设计进度')
      } · {t('必要待办')} {todos}</strong>
      {waits.map(item => <p key={item.id}>{t('待补资料')} · {item.text}</p>)}
      {items.map(({ part, target, state, text, task }) => <p key={part + ':' + target}>
        <b>{labels[part]} · {state}</b> {positions.get(target)} · {text}{' '}
        <Button size="small" disabled={disabled} onClick={() => locate({ part, target })}>{t('定位{{part}}', { part: labels[part] })}</Button>
        {task?.result?.parts && part === Object.keys(task.result.parts)[0] &&
          <Button size="small" disabled={disabled} onClick={() => review(task)}>{t('核对这次协作')}</Button>}
      </p>)}
    </div>
  })
  return <>
    <Space wrap><Button type="link" onClick={() => setRefresh(value => value + 1)}>{t('刷新设计进度')}</Button>
      {work.length ? t('本次工作') : t('整个方案')}</Space>
    {error ? <p role="alert">{t('读取任务失败')}</p> : !tasks ? <span role="status">{t('加载中…')}</span> : <>
      {directionTask && <p ref={source}>{selected ? [plan.name, directionTask.slice(0, 8),
        ...Object.keys(selected.metadata?.design_targets ?? {}).map(key => labels[key]), selected.result?.excerpt || selected.error].filter(Boolean).join(' · ')
        : t('读取任务失败')}</p>}
      {direction?.statement && <p>{t('导演阐述')} · {t('已复用')} · {direction.statement}</p>}
      {scenes}
    </>}
  </>
}
