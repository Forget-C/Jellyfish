import type { DesignFocus } from './designFocus'
import { ShootingProgress } from './ShootingProgress'
import { Button, Space } from 'antd'
import { useState } from 'react'
import { usePlanDraft } from './planDraft'
import { ApiError, FilmService, type TaskResultRead, type SoundDecision, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { usePlanName } from './ShootingPlanName'

type Part = { status: string; target: string; text: string; excerpt?: string; sound?: SoundDecision }
type Result = { basis?: string; applicable: string[]; requests?: number; taskId: string; revision: number; parts: Record<string, Part> }

/** 组合授权仍按场次和条目分别归属，复用项不进入请求。 */
export function ShootingTeam({ locate, directionTask, work, draftKey, plan, order, busy, start, adopt }: {
  locate: (focus: DesignFocus) => void
  directionTask?: string
  work: string[]
  draftKey: string | null
  plan: PlanRead
  order: string[]
  busy: boolean
  start: ReturnType<typeof usePlanName>['startDirection']
  adopt: ReturnType<typeof usePlanName>['adopt']
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [running, setRunning] = useState(false)
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState<Result>()
  const { restored, persist } = usePlanDraft<string>(draftKey, value => typeof value === 'string' && !!value)
  const [pending, setPending] = useState(restored)
  const [unmatched, setUnmatched] = useState(false)
  const remember = (id?: string) => {
    setPending(id)
    persist(id)
  }
  const choose = (id: string) => {
    setTarget(id)
    setNotice('')
    setResult(undefined)
  }
  const options = plan.structured_script.scenes.flatMap((scene, index) => order.includes(scene.id)
    ? scene.items.map(item => ({ item, scene, index })) : [])
  const selected = options.find(row => row.item.id === target)
  const current = plan.direction
  const labels = { art: t('美术'), camera: t('摄影'), sound: t('声音') }
  const missing = Object.entries(labels).filter(([key]) => !current?.[key as keyof typeof labels]?.[key === 'sound' ? target : selected?.scene.id ?? ''])
  const camera = selected && current?.camera?.[selected.scene.id]
  const review = camera && camera.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
  // 丢失受理响应时按原操作逐页核对。另一会话仅找本人最近一次协作。
  const recover = async () => {
    let cursor: string | null | undefined
    do {
      const { data: page } = await FilmService.listTasksApiV1FilmTasksGet({
        targetType: 'shooting_direction', targetId: plan.id, cursor,
      })
      if (!page) throw new Error(t('读取任务失败'))
      for (const row of page.items) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: row.task_id })
        const meta = data?.metadata
        if (meta?.plan_id === plan.id && meta.collaboration_request &&
          (pending ? pending === meta.collaboration_request : !target || target === meta.target)) return data
      }
      cursor = page.next_cursor
    } while (cursor)
  }
  const generate = async (collaboration?: 'combined' | 'split', selectedTask?: TaskResultRead) => {
    setUnmatched(false)
    setRunning(true)
    setResult(undefined)
    setNotice('')
    try {
      let data: TaskResultRead | null | undefined
      let taskId: string
      if (collaboration) {
        const request = crypto.randomUUID()
        remember(request)
        const job = await start(target, request, false, { collaboration })
        if (!job) throw new Error(t('读取任务失败'))
        taskId = job.taskId
      } else {
        data = selectedTask ?? await recover()
        if (!data) {
          setUnmatched(!!pending)
          setNotice(t('未查到原协作，请核实任务后再继续'))
          return
        }
        taskId = data.task_id
        setTarget(data.metadata?.target)
      }
      for (;;) {
        data ??= (await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })).data
        if (!data?.metadata?.collaboration_request) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          data = undefined
          continue
        }
        remember()
        if (data.status === 'succeeded' && data.result?.parts) {
          setResult({ taskId, basis: data.metadata.basis_version,
            revision: data.metadata.review_revision, applicable: data.metadata.applicable_parts ?? [],
            parts: data.result.parts, requests: data.usage?.plan?.requests })
        } else setNotice(data.status === 'cancelled' ? t('协作已取消') : data.error || t('读取任务失败'))
        break
      }
    } catch (error) {
      if (collaboration && error instanceof ApiError && [400, 403, 409, 422].includes(error.status)) remember()
      setNotice(apiErrorMessage(error))
    } finally { setRunning(false) }
  }
  const apply = async ({ parts, taskId, applicable }: Result) => {
    const next = { ...current }
    for (const [key, part] of Object.entries(parts)) {
      if (part.status !== 'candidate' || !applicable.includes(key)) continue
      if (key === 'art') next.art = { ...next.art, [part.target]: { text: part.text, place_id: '' } }
      if (key === 'camera') next.camera = { ...next.camera, [part.target]: { text: part.text, video_ratio: plan.requirements?.video_ratio?.trim() ?? '' } }
      if (key === 'sound' && part.sound) next.sound = { ...next.sound, [part.target]: part.sound }
    }
    if (await adopt(next, taskId)) choose('')
  }
  const usable = (key: string) => result?.revision === plan.revision && result.applicable.includes(key)
  const canAdopt = result && Object.keys(result.parts).some(key => usable(key) && result.parts[key].status === 'candidate')
  const disabled = busy || running
  return <>
  <ShootingProgress locate={locate} running={running} plan={plan} work={work} directionTask={directionTask} disabled={disabled || !!pending}
    review={task => void generate(undefined, task)} />
  <section aria-label={t('专业协作')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('专业协作')}</strong>
      <Button disabled={disabled || !!pending || !options.length} onClick={() => choose(target ? '' : options[0].item.id)}>
        {target ? t('收起') : t('选择协作范围')}
      </Button>
      <Button disabled={running} onClick={() => void generate()}>{t('核对原协作')}</Button>
    </Space>
    {pending && <p>{t('请先核对原协作，避免重复生成')}</p>}
    {notice && <span role="status">{notice}</span>}
    {unmatched && <Button disabled={disabled} onClick={() => {
      remember()
      setUnmatched(false)
      choose('')
    }}>{t('已核实未受理，重新选择')}</Button>}
    {target && <>
      <select aria-label={t('协作条目')} style={{ width: '100%', minHeight: 36, marginBlock: 8 }} disabled={disabled}
        value={target} onChange={e => choose(e.target.value)}>
        {options.map(({ item, index }) => <option key={item.id} value={item.id}>{t('第 {{count}} 场', { count: index + 1 })} · {item.text}</option>)}
      </select>
      <p>{t('仅补本场美术、摄影与所选条目声音。复用已有决定，查阅本场剧本、对象和相关要求。摄影还核对已采用的走位与共享空间。组合最多两次文本请求。分开时每个缺项最多两次，摄影可参考同次美术候选。费用未知，不生成媒体。')}</p>
      {review ? <span role="status">{t('画幅已变化，请先单独复查摄影方向')}</span> : missing.length ? <Space wrap>
        {!result && <span>{t('待补')} · {missing.map(([, label]) => label).join('、')}</span>}
        <Button loading={running} disabled={disabled || !!pending || !selected || !!result}
          onClick={() => void generate('combined')}>{t('授权组合设计')}</Button>
        <Button disabled={disabled || !!pending || !selected || !!result}
          onClick={() => void generate('split')}>{t('授权分开设计')}</Button>
      </Space> : t('全部复用')}
      {result && <p>{t('原稿')} · {result.basis?.slice(0, 8) ?? t('未知')} → {t('方案依据')} · {plan.basis_version.slice(0, 8)}</p>}
      {typeof result?.requests === 'number' && <p>{t('方案累计文本请求')} · {result.requests}</p>}
      {result && Object.entries(result.parts).map(([key, part]) => <p key={key}>
        <strong>{labels[key as keyof typeof labels]} · {part.status === 'candidate' ? usable(key) ? t('待核对') : t('仅可比较') : part.status === 'blocked'
          ? t('受阻') : part.status === 'unnecessary' ? t('无需设计') : t('失败')}</strong> {part.excerpt} · {part.text}
        {part.sound && Object.entries(part.sound).map(([field, value]) =>
          field !== 'layers' && value ? <span key={field}> · {value}</span> : null)}
      </p>)}
      {result && !canAdopt && Object.values(result.parts).some(row => row.status === 'candidate') && <span role="status">{t('依据已变化，仅可比较')}</span>}
      {result && Object.values(result.parts).some(row => row.status === 'candidate') &&
        <Button disabled={disabled || !canAdopt} onClick={() => void apply(result)}>{t('采用独立结果')}</Button>}
    </>}
  </section></>
}
