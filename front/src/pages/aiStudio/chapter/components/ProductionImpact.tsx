import { imagePurpose } from './stillPurpose'
import { hasSavedPrompt } from './planBoards'
import { useEffect, useState } from 'react'
import { FilmService, type TaskResultRead } from '../../../../services/generated'
import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 原镜记录只作核对，不进入可编辑的当前安排。 */
export function ProductionImpact({ plan, stages, cut, exit, checked }: { exit?: string; checked?: (ready: boolean) => void; plan: PlanRead; stages?: PlanShot[]; cut?: number }) {
  const t = useUiText()
  const data = stages ? plan : plan.production_history
  if (!data) return null
  const ids = stages?.map(s => s.id) ?? [...new Set([
    ...plan.shot_splits?.map(r => r.original.id) ?? [],
    ...plan.shot_merges?.flatMap(r => r.originals.map(s => s.id)) ?? [],
  ])]
  const content = ids.map(id => {
    const shot = stages?.find(s => s.id === id)
    const main = data.video_positions?.filter(v => v.shot_id === id) ?? []
    const takes = data.alternatives?.filter(a => a.positions[0].shot_id === id) ?? []
    const aligned = !cut || main.some(v => v.end_seconds === cut && !v.segment?.bridge)
    const unresolved = takes.filter(a => cut && a.positions[0].start_seconds < cut && a.positions[a.positions.length - 1].end_seconds > cut)
      .flatMap(a => a.positions)
    return <section key={id} style={{ overflowWrap: 'anywhere' }}>
      <strong>{id} · {shot?.picture}</strong>
      {exit && shot && <p>{shot.intent} · {shot.sound} · {shot.technique} · {shot.duration} {t('秒')}</p>}
      {shot?.staging?.players?.map(p => <p key={p.participant_id}>{p.alias || p.participant_id} · {p.action}
        {typeof p.reference === 'object' && p.reference && <> · {p.reference.purpose} · {p.reference.file_id}</>}
        {p.spans?.map(s => <span key={s.id}> · {s.action} {s.start_seconds}–{s.end_seconds}
          {cut && s.start_seconds < cut && s.end_seconds > cut && t('跨切点，留原镜核对')}</span>)}
      </p>)}
      {[...main, ...takes.flatMap(a => a.positions)].map(v => <p key={v.approach_id + v.position.position_id}>
        {v.approach_id === id ? t('主拍法') : t('备选拍法')} · {v.position.position_id} · {v.start_seconds}–{v.end_seconds}
        {exit && <> · {t(hasSavedPrompt(plan, v) ? '已有正文' : '缺正文，请编写')}</>}
        {!exit && ' → '}{exit ? null : !stages || !aligned || unresolved.includes(v) || (cut && v.start_seconds < cut && v.end_seconds > cut)
          ? t('留原镜核对') : cut ? t(v.end_seconds <= cut ? '前镜' : '后镜') : t('合镜')}
        {' · '}{v.segment?.action} · {v.segment?.count} · {v.position.start} → {v.position.end} · {v.model_id} · {v.mode} · {v.resolution} · {v.ratio} · {v.seconds} {t('秒')}
        {v.segment?.bridge && <> · {t('承接画面来源')} · {v.segment.bridge.kind} · {
          'file_id' in v.segment.bridge ? v.segment.bridge.file_id : 'still_id' in v.segment.bridge ? v.segment.bridge.still_id
            : 'position_id' in v.segment.bridge ? v.segment.bridge.position_id : t('等待人工选帧')}</>}
        {v.image_inputs?.map(img => ' · ' + img.role + ' ' + img.file_id)}
      </p>)}
      {data.still_positions?.filter(v => v.shot_id === id).map(v => <p key={v.position.position_id}>
        {!exit && t('留原镜核对') + ' · '} {v.position.purpose} · {v.position.position_id} · {v.source} {v.file_id}
        {exit && imagePurpose(v.position.purpose) && <>
          {' · '}{t(hasSavedPrompt(plan, v) ? '已有正文' : '缺正文，请编写')}
          {' · '}{t(v.file_id ? '已指定素材' : '待素材，请指定图片')}
        </>}
      </p>)}
      {data.position_prompts?.filter(p => p.shot_id === id).map(p => <p key={p.approach_id + p.position_id + p.purpose}>
        {p.position_id} · {p.text}{p.references?.map(r => ' · ' + r.purpose + ' ' + r.file_id)}
      </p>)}
      {shot && plan.shot_issues?.filter(i => i.shot_ids.includes(id)).map((i, n) => <p key={n}>{exit && t('必要待办') + ' · '}{i.reason} · {i.next_step}</p>)}
    </section>
  })
  if (exit) return <section style={{ whiteSpace: 'pre-wrap' }} aria-label={t('受影响的未交付成果')}>
    <strong>{t('受影响的未交付成果')} · {t('共 {{count}} 镜', { count: ids.length })}</strong>
    <p>{exit}</p>
    {checked && <ActiveTasks planId={plan.id} chapterId={plan.chapter_id} shots={ids} checked={checked} />}
    {content}
  </section>
  return stages ? <section aria-label={t('制作成果对应')}>
    <strong>{t('制作成果对应')}</strong>
    <p>{t('仅完整匹配的位置与正文随镜头迁移。冲突引用、跨切点安排留原镜核对。任务和待办仍按原记录追溯，不重发、不拼片。')}</p>
    <ActiveTasks planId={plan.id} chapterId={plan.chapter_id} shots={ids} />
    {content}
  </section> : <details><summary>{t('拆合原镜制作记录')}</summary>{content}</details>
}

/** 打开预览时只查本方案在途回执。编辑切点时复用本次快照。 */
function ActiveTasks({ planId, chapterId, shots, checked }: { checked?: (ready: boolean) => void; planId: string; chapterId: string; shots: string[] }) {
  const t = useUiText()
  const [tasks, setTasks] = useState<TaskResultRead[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    const read = async () => {
      let cursor: string | undefined
      const rows: TaskResultRead[] = []
      do {
        const response = await FilmService.listTasksApiV1FilmTasksGet({
          targetType: 'shooting_direction', targetId: planId, statuses: ['queued', 'running'], cursor,
        })
        const page = response.data
        if (!page || !live) return
        const receipts = await Promise.all(page.items.map(row =>
          FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: row.task_id })))
        for (const { data } of receipts) if (data?.metadata?.chapter_id === chapterId) rows.push(data)
        cursor = page.next_cursor ?? undefined
      } while (cursor && live)
      if (live) { setTasks(rows); checked?.(true) }
    }
    read().catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [planId, chapterId, checked])
  if (failed) return <p role="alert">{t('在途任务读取失败，请核对任务中心')}</p>
  if (!tasks) return <p>{t('正在核对在途任务')}</p>
  if (!tasks.length && checked) return <p>{t('方案暂无在途专业任务')}</p>
  return tasks.map(row => <p key={row.task_id} style={{ overflowWrap: 'anywhere' }}>
    {shots.includes(row.metadata?.target) ? t('原镜任务') : t('方案任务')} · {row.task_id}
    {' · '}{row.metadata?.target} · {row.metadata?.writing} · {row.status}
  </p>)
}
