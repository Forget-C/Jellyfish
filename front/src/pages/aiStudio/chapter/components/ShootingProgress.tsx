import { ScriptLink, ShotLink } from './PlanLocation'
import { WritingCandidate } from './PromptWriting'
import type { ShotChange } from './ShootingPlanName'
import { StructureReview } from './ShotStructure'
import { Button, Space } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { FilmService, type CorrectionPart, type CorrectionChoice, type PlanRead, type PlanShot, type TaskResultRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { sceneDesigns } from './ShootingImpact'
import { pendingScriptTargets } from './scriptItems'
import type { DesignFocus } from './designFocus'

type DraftFinding = {
  target: string
  position: number
  severity: 'error' | 'conflict' | 'uncertain' | 'risk' | 'suggestion'
  basis: string
  reason: string
  impact: string
  next_step: string
}

type Props = {
  plan: PlanRead
  work: string[]
  directionTask?: string
  disabled: boolean
  choose: (change: ShotChange) => Promise<boolean>
  adoptDraft: (id: string, structure?: boolean) => Promise<boolean>
  latestTask?: string
  review?: (task: TaskResultRead) => void
  locate: (focus: DesignFocus) => void
}

export function ShootingProgress(props: Props) {
  const t = useUiText()
  const [open, setOpen] = useState(!!props.directionTask)
  useEffect(() => { if (props.directionTask) setOpen(true) }, [props.directionTask])
  return <section aria-label={t('设计进度')} style={{ marginBlock: 12, overflowWrap: 'anywhere' }}>
    <Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('收起设计进度') : t('查看设计进度')}</Button>
    {open && <ProgressRows {...props} />}
  </section>
}

// 只在展开时读本人可见的执行回执。任务中心按新到旧分页，正式决定始终从方案读取。
function ProgressRows({ choose, adoptDraft, plan, work, directionTask, disabled, latestTask, review, locate }: Props) {
  const t = useUiText()
  const [refresh, setRefresh] = useState(0)
  const [tasks, setTasks] = useState<TaskResultRead[]>()
  const [withdrawing, setWithdrawing] = useState(false)
  const [summary, setSummary] = useState('')
  const [error, setError] = useState(false)
  const source = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    let stopped = false
    let timer: number
    const finished = new Map<string, TaskResultRead>()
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
          if (row.source?.chapter_id !== plan.chapter_id) continue
          const task = finished.get(row.task_id) ?? (await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: row.task_id })).data
          if (task && task.status !== 'queued' && task.status !== 'running') finished.set(row.task_id, task)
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
  }, [plan, refresh, directionTask, latestTask])
  const selected = tasks?.find(row => row.task_id === directionTask)
  const receipt = useRef<HTMLElement>(null)
  const focused = useRef<string>()
  const [temporaryTask, setTemporaryTask] = useState<string>()
  const order = work.length ? work : plan.shooting_order
  const script = plan.structured_script
  const selectedTarget = selected?.metadata?.target
  const selectedScene = script.scenes.find(scene => scene.id === selectedTarget ||
    scene.items.some(item => item.id === selectedTarget) || scene.participants?.some(person => person.id === selectedTarget))
  const outside = selectedScene && !order.includes(selectedScene.id)
  const temporary = outside && temporaryTask === directionTask
  useEffect(() => {
    if (!outside || temporaryTask !== directionTask) setTemporaryTask(undefined)
  }, [directionTask, outside, temporaryTask])
  useEffect(() => {
    if (selected && focused.current !== selected.task_id) {
      const target = receipt.current ?? source.current
      target?.focus()
      target?.scrollIntoView({ block: 'center' })
      focused.current = selected.task_id
    }
  }, [selected, temporary])
  const shotLink = (id: string) => <ShotLink key={id} id={id} plan={plan} locate={locate} />
  const pending = pendingScriptTargets(script)
  const direction = plan.direction
  const labels: Record<string, string> = {
    storyboard: t('分镜草案'), objects: t('制作对象补查'), camera: t('摄影'), art: t('美术'), sound: t('声音'), editing: t('剪辑'),
    direction: t('导演'), performance: t('表演'), blocking: t('走位'),
  }
  const severity = {
    error: t('必须纠正'), conflict: t('明确冲突'), uncertain: t('依据不足'), risk: t('风险'), suggestion: t('建议'),
  }
  // 仅展开任务对应场次，不扩大工作范围、交付范围或批量撤回授权。
  const visible = temporary ? [...order, selectedScene.id] : order
  const scope = script.scenes.filter(scene => visible.includes(scene.id))
  const overall = tasks?.find(task => task.metadata?.design_targets?.direction === '' && task.status !== 'cancelled')
  const candidates = (tasks ?? []).filter(task => task.metadata?.correction &&
    visible.includes(task.metadata.target) && task.metadata.review_revision === plan.revision &&
    task.metadata.eligible_shots?.length && !plan.adopted_drafts?.[task.task_id])
  const waits = (tasks ?? []).filter(task => task.status === 'queued' && task.metadata?.wait_for_scene &&
    order.includes(task.metadata.target))
  const withdraw = async (rows: TaskResultRead[]) => {
    setWithdrawing(true)
    setSummary('')
    const results = await Promise.allSettled(rows.map(task =>
      FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({ taskId: task.task_id, requestBody: { queued_only: true } })))
    const count = results.filter(row => row.status === 'fulfilled' && row.value.data?.status === 'cancelled').length
    setSummary(t('已撤回 {{count}} 项，未撤回 {{other}} 项', { count, other: rows.length - count }))
    setRefresh(value => value + 1)
    setWithdrawing(false)
  }
  const scenes = scope.map(scene => {
    const number = script.scenes.indexOf(scene) + 1
    const positions = new Map([[scene.id, ''], ...scene.items.map(item => [item.id, item.text] as const),
      ...(scene.participants ?? []).map(person => [person.id, person.name] as const)])
    const reviewed = new Set(tasks?.flatMap(task =>
      task.metadata?.revision === plan.revision && task.result?.draft_review?.complete &&
      task.metadata.inspection === 'all' ? task.metadata.inspected_shots ?? [] : []))
    const unchecked = plan.shots?.flatMap((row, index) =>
      !reviewed.has(row.id) && row.item_ids.some(id => positions.has(id)) ? [index + 1] : [])
    const decisions = sceneDesigns(scene, direction)
    for (const target of positions.keys()) {
      const local = direction?.decisions?.[target]
      const common = direction?.shared?.find(row => row.targets.includes(target))
      if (local || common) decisions.push({ id: target, part: 'direction', text: local || common!.text,
        label: local ? t('导演') : t('共同设计') })
    }
    const rows = new Map<string, { part: string; target: string; state: string; text: string; todo: boolean; done: boolean; task?: TaskResultRead }>()
    for (const { part, id, text } of decisions) {
      const changed = !!plan.design_reviews?.[part]?.[id]?.length ||
        part === 'camera' && direction?.camera?.[id]?.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
      const reused = part === 'direction' && !direction?.decisions?.[id]
      rows.set(part + ':' + id, { part, target: id, state: changed ? t('依据已变化') : reused ? t('已复用') : t('已完成'),
        text, done: !changed, todo: changed })
    }
    // 同一专业、同一决定只看最近一次执行。后来人工补齐的决定覆盖旧失败。
    for (const task of tasks ?? []) {
      if (task.status === 'cancelled' && !task.metadata?.wait_for_scene && !task.metadata?.draft_checkpoint) continue
      const meta = task.metadata!
      if (candidates.includes(task)) continue
      if (meta.choice?.action === 'reject' && positions.has(meta.target)) {
        rows.set(task.task_id, { part: 'storyboard', target: meta.target, task, state: t('已拒绝'),
          text: '', todo: false, done: true })
        continue
      }
      for (const [part, target] of Object.entries<string>(meta.design_targets ?? {})) {
        if (!positions.has(target)) continue
        const key = part === 'storyboard' ? task.task_id : part + ':' + target
        const existing = rows.get(key)
        if (existing?.task) continue
        const outcome = task.result?.parts?.[part] ?? task.result
        const active = task.status === 'queued' || task.status === 'running'
        const current = meta.review_revision === plan.revision && meta.applicable_parts?.includes(meta.collaboration_request ? part : 'single')
        if (existing && !active && !current) continue
        const failed = task.status === 'failed' || outcome?.status === 'failed'
        if (part === 'objects' && task.status === 'succeeded') {
          // 制作补查只给建议，暂缓也算核对过，不增加必要待办。
          const proposals: { name: string; reason: string }[] = outcome?.proposals ?? []
          const checked = proposals.length > 0 && proposals.every(proposal => plan.object_reviews?.some(row =>
            row.item_id === target && row.name === proposal.name && row.reason === proposal.reason))
          rows.set(key, { part, target, task, state: checked ? t('已核对') : proposals.length ? t('普通建议') : t('无需补充'),
            text: proposals.map(row => row.name).join('、'), todo: false, done: checked })
          continue
        }
        if (meta.inspection && !failed && !active && current) {
          const report = outcome?.draft_review
          const limited = report?.findings.some((finding: DraftFinding) => finding.severity === 'uncertain')
          const state = !report?.complete ? t('独立审查未完成') : limited ? t('资料受限') : t('已查')
          const todo = !report?.complete || report.findings.some((finding: DraftFinding) =>
            finding.severity !== 'risk' && finding.severity !== 'suggestion')
          rows.set(key, { part, target, task, state, text: '', todo, done: !todo })
          continue
        }
        const adopted = plan.adopted_drafts?.[task.task_id]
        if (part === 'storyboard' && adopted) {
          const count = adopted.filter(id => id && plan.shots?.some(shot => shot.id === id)).length
          const pending = adopted.length - count
          rows.set(key, { part, target, task, text: '', done: count > 0, todo: pending > 0,
            state: t('已采用 {{accepted}} 镜，待核对 {{pending}} 镜', { accepted: count, pending }) })
          continue
        }
        const unnecessary = current && outcome?.status === 'unnecessary'
        const state = task.status === 'cancelled' ? t('任务已取消') : task.stage === 'waiting_plan_storyboard' ? t('等待前场正式分镜')
          : task.status === 'queued' ? t('已排队') : task.status === 'running' ? t('正在执行')
          : failed && task.error_code === 'chapter_request_unknown' ? t('请求结果未明，请先核对回执')
          : failed ? t('失败') + ' · ' + t('续办待授权') : outcome?.status === 'blocked' ? t('等待前置') + ' · ' + t('待补资料')
          : !current ? t('依据已变化') : unnecessary ? t('无需单独设计') : part === 'storyboard' ? t('待审') : t('待核对')
        rows.set(key, { part, target, state, text: outcome?.text || task.error || '', task,
          todo: !meta.structure && part !== 'objects' && !active && !unnecessary, done: unnecessary })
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
      {!!unchecked?.length && <p>{t('本版未做全面审查的镜头')} · {unchecked.join('、')}</p>}
      {waits.map(item => <p key={item.id}>{t('待补资料')} · {item.text}</p>)}
      {items.map(({ part, target, state, text, task }, i) => part === 'storyboard' && task ?
        task.metadata?.structure ? <StructureReview key={task.task_id} plan={plan} task={task} disabled={disabled}
          adopt={() => void adoptDraft(task.task_id, true)} /> : <article key={task.task_id} tabIndex={-1} ref={task === selected ? receipt : undefined}>
          <b>{task.metadata?.correction ? t('局部修正') : task.metadata?.inspection ? t('已保存分镜审查') : labels[part]} · {state}</b> · {task.task_id.slice(0, 8)}
          {task.metadata?.correction && <p>{task.metadata.correction}</p>}
          {task.metadata?.choice?.reason && <p>{task.metadata.choice.reason}</p>}
          {!plan.adopted_drafts?.[task.task_id] && task.metadata?.review_revision === plan.revision &&
            !!task.metadata.eligible_shots?.length &&
            <Button size="small" disabled={disabled} onClick={() => adoptDraft(task.task_id)}>{task.metadata.correction ? t('采用局部修正') : t('采用合格分镜')}</Button>}
          {task.metadata?.inspected_shots && <p>{task.metadata.inspection === 'all' ? t('全面审查') :
            task.metadata.inspection === 'coverage' ? t('覆盖') : labels[task.metadata.inspection]} · {t('审查镜头')} · {task.metadata.inspected_shots.map(shotLink)}</p>}
          {!task.metadata?.inspected_shots && plan.adopted_drafts?.[task.task_id]?.map(id => id && shotLink(id))}
          {task.metadata?.wait_for_scene && <p>{t('等待前场正式分镜')} · {t('第 {{count}} 场', {
            count: script.scenes.findIndex(row => row.id === task.metadata?.wait_for_scene) + 1,
          })} · {t('前场全部条目须有正式镜头并通过规则核对。停止后可手动补齐再授权。')}</p>}
          {(task.status === 'queued' || task.status === 'running') && <Button size="small" disabled={withdrawing || task.cancel_requested}
            onClick={() => task.stage === 'waiting_plan_storyboard' ? void withdraw([task]) : void FilmService.cancelTaskApiV1FilmTasksTaskIdCancelPost({ taskId: task.task_id, requestBody: {} })
              .then(() => setRefresh(value => value + 1)).catch(() => setError(true))}>
            {task.stage === 'waiting_plan_storyboard' ? t('撤销等待授权') : t('停止本场分镜')}</Button>}
          {task.error && <p>{task.error}</p>}
          {task.metadata?.draft_checkpoint && <p>
            {t('已保存候选，独立审查未完成')} · {task.metadata.draft_checkpoint.remaining.length
              ? t('待细化位置') + ' · ' + task.metadata.draft_checkpoint.remaining.join('、')
              : t('待复查')}
            {task.metadata.revision !== plan.revision && <> · {t('依据已变化')}</>}
          </p>}
          {task.result?.shots && <p>{task.result.draft_review?.complete ? t('独立审查完成') : t('独立审查未完成')}</p>}
          {task.result?.draft_review?.findings.map((issue: DraftFinding, index: number) =>
            <p key={index}><b>{severity[issue.severity]}</b> · {positions.get(issue.target) || issue.target} · {
              issue.target === scene.id ? t('第 {{count}} 场', { count: number }) : issue.position ? task.metadata?.inspected_shots?.[issue.position - 1] || t('第 {{count}} 镜', { count: issue.position }) : t('缺少承担镜头')
            }
              {!issue.position && <ScriptLink id={issue.target} plan={plan} locate={locate} />}
              <br />{[issue.basis, issue.reason, issue.impact, issue.next_step].join(' · ')}</p>)}
          {task.metadata?.choice?.action !== 'reject' && (task.result?.shots ?? task.metadata?.draft_checkpoint?.shots)?.map((shot: Omit<PlanShot, 'id'>, index: number) =>
            <p key={index}>{plan.adopted_drafts?.[task.task_id] &&
              (plan.shots?.some(row => row.id === plan.adopted_drafts?.[task.task_id]?.[index]) ? t('已采用') : t('待核对'))} {t('第 {{count}} 镜', { count: index + 1 })} · {shot.item_ids.map(id => positions.get(id) || id).join(' · ')}<br />
              {[shot.intent, shot.picture, shot.sound, shot.technique, shot.duration + 's'].filter(Boolean).join(' · ')}</p>)}
        </article> : <p key={part + ':' + target}>
        <b>{labels[part]} · {state}</b> {positions.get(target)} · {text}{' '}
        {part === 'camera' && task && <small>
          {t('任务')} · {task.task_id} · {t('发起人')} · {task.initiator_user_id || t('未知')}{' '}
        </small>}
        <Button size="small" disabled={disabled} onClick={() => locate({ part, target })}>{t('定位{{part}}', { part: labels[part] })}</Button>
        {task?.result?.parts && task !== selected && items.findIndex(row => row.task === task) === i &&
          <Button size="small" disabled={disabled || !review} onClick={() => review?.(task)}>{t('核对这次协作')}</Button>}
      </p>)}
    </div>
  })
  return <>
    <Space wrap><Button type="link" onClick={() => setRefresh(value => value + 1)}>{t('刷新设计进度')}</Button>
      {work.length ? t('本次工作') : t('整个方案')}
      {!!waits.length && <Button loading={withdrawing} onClick={() => void withdraw(waits)}>
        {t('撤回本范围全部未启动的等待授权（{{count}}）', { count: waits.length })}
      </Button>}
      {summary && <span role="status">{summary}</span>}
    </Space>
    {error ? <p role="alert">{t('读取任务失败')}</p> : !tasks ? <span role="status">{t('加载中…')}</span> : <>
      {tasks.filter(task => task.metadata?.writing || task.metadata?.prompt_review).map(task =>
        <article key={task.task_id} tabIndex={-1} ref={task === selected ? receipt : undefined}>
          <WritingCandidate locate={locate} task={task} plan={plan} disabled={disabled} choose={choose} />
        </article>)}
      {directionTask && !selected?.metadata?.writing && !selected?.metadata?.prompt_review && <p ref={source} tabIndex={-1}>{selected ? [plan.name, directionTask.slice(0, 8),
        !selectedTarget ? t('整个方案') : selectedScene ? t('第 {{count}} 场', { count: script.scenes.indexOf(selectedScene) + 1 }) : t('原设计位置已变化，请在当前方案中重新选择。'),
        ...Object.keys(selected.metadata?.design_targets ?? {}).map(key => labels[key]), selected.result?.excerpt || selected.error].filter(Boolean).join(' · ')
        : t('任务已删除或无权访问，请在当前方案中重新选择。')}
        {outside && <Button size="small" onClick={() => {
          if (temporary) source.current?.focus()
          else focused.current = undefined
          setTemporaryTask(temporary ? undefined : directionTask)
        }}>{temporary ? t('收起临时场次') : t('临时查看任务所在场次')}</Button>}
        {selected?.result?.parts && selectedScene && visible.includes(selectedScene.id) &&
          <Button size="small" disabled={disabled || !review} onClick={() => review?.(selected)}>{t('核对这次协作')}</Button>}
      </p>}
      {(direction?.statement || overall) && <p>{t('导演阐述')} · {direction?.statement ? t('已复用') : overall?.status === 'queued'
        ? t('已排队') : overall?.status === 'running' ? t('正在执行') : overall?.status === 'failed' ? t('失败') : t('待核对')}
        {' · '}{direction?.statement || overall?.result?.text || overall?.error}{' '}
        <Button size="small" disabled={disabled} onClick={() => locate({ part: 'direction', target: '' })}>{t('定位导演阐述')}</Button>
      </p>}
      {!!candidates.length && <CorrectionChoices selectedTask={selected} receipt={receipt} shotLink={shotLink} key={plan.revision} plan={plan} tasks={candidates} choose={choose} disabled={disabled} />}
      {scenes}
    </>}
  </>
}

// 配套位置按稳定编号匹配。同一位置的多份答复只选一份，批量操作只作用于本次勾选。
function CorrectionChoices({ plan, choose, disabled, tasks, shotLink, selectedTask, receipt }: Pick<Props, 'plan' | 'choose' | 'disabled'> & { selectedTask?: TaskResultRead; receipt: React.RefObject<HTMLElement>; tasks: TaskResultRead[]; shotLink: (id: string) => React.ReactNode }) {
  const t = useUiText()
  const [selection, setSelection] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const groups = new Map<string, TaskResultRead[]>()
  const position = (part: CorrectionPart) => part.shot_id + ':' + part.focus
  for (const task of tasks) {
    const parts: CorrectionPart[] = task.metadata?.package ?? []
    const key = parts.length ? JSON.stringify([task.metadata?.correction, parts.map(position).sort()]) : task.task_id
    groups.set(key, [...(groups.get(key) ?? []), task])
  }
  const active = tasks.filter(task => selection.includes(task.task_id))
  const incomplete = active.some(task => task.metadata?.package?.length)
  const submit = (action: CorrectionChoice['action'], selected: TaskResultRead[]) =>
    choose({ corrections: { action, task_ids: selected.map(task => task.task_id), reason: action === 'adopt' ? '' : reason.trim() } })
  return <fieldset disabled={disabled}>
    <legend>{t('集中核对局部修正')}</legend>
    <label>{t('取舍原因')} <input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
    {Array.from(groups, ([key, rows]) => {
      const first = rows[0].metadata!
      const parts: CorrectionPart[] = first.package?.length ? first.package : [{ shot_id: first.inspected_shots[0], focus: first.inspection }]
      const selected = rows.filter(task => active.includes(task))
      const complete = parts.every(part => selected.some(task => task.metadata?.inspection === part.focus &&
        task.metadata.inspected_shots[0] === part.shot_id))
      const ready = complete ? selected : rows.length === 1 && parts.length === 1 ? rows : []
      return <article key={key} tabIndex={-1} ref={selectedTask && rows.includes(selectedTask) ? receipt : undefined}>
        <b>{parts.length > 1 ? t('配套修改') : t('独立修改')} · {first.correction}</b>
        {parts.map(part => {
          const index = plan.shots?.findIndex(row => row.id === part.shot_id) ?? -1
          const field = part.focus === 'sound' ? 'sound' : 'picture'
          const options = rows.filter(task => task.metadata?.inspection === part.focus && task.metadata.inspected_shots[0] === part.shot_id)
          return <div key={position(part)}>
            {shotLink(part.shot_id)} · {field === 'sound' ? t('声音') : t('动作收尾')} · {plan.shots?.[index]?.[field] || t('无')}
            {!options.length && <b> · {t('尚缺合格候选')}</b>}
            {options.map(task => <div key={task.task_id}>
              <label><input type="checkbox" checked={active.includes(task)} onChange={e => {
                const others = selection.filter(id => !options.some(option => option.task_id === id))
                setSelection(e.target.checked ? [...others, task.task_id] : others)
              }} /> → {task.result?.shots[0][field]} · {task.task_id.slice(0, 8)}</label>
              {task.metadata?.choice?.action === 'defer' && <p>{t('已暂缓')} · {task.metadata.choice.reason}</p>}
              {task.result?.draft_review.findings.map((issue: DraftFinding, i: number) =>
                <p key={i}>{[issue.basis, issue.reason, issue.impact, issue.next_step].join(' · ')}</p>)}
            </div>)}
          </div>
        })}
        <Space wrap>
          <Button disabled={disabled || !ready.length} onClick={() => void submit('adopt', ready)}>{t('采用局部修正')}</Button>
          <Button disabled={disabled || !ready.length || !reason.trim()} onClick={() => void submit('reject', ready)}>{t('拒绝修正')}</Button>
          <Button disabled={disabled || !ready.length || !reason.trim()} onClick={() => void submit('defer', ready)}>{t('暂缓修正')}</Button>
        </Space>
      </article>
    })}
    {active.length > 1 && !incomplete && <Button disabled={disabled} onClick={() => void submit('adopt', active)}>{t('采用所选修正')}</Button>}
  </fieldset>
}
