import { usePlanTask } from './usePlanTask'
import { ProjectPlaceSelect } from './ProjectPlaceSelect'
import { useProjectPlaces } from './useProjectPlaces'
import type { DesignFocus } from './designFocus'
import { ShootingProgress } from './ShootingProgress'
import { Button, Checkbox, Space } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { usePlanDraft } from './planDraft'
import { ApiError, FilmService, type TaskResultRead, type SoundDecision, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { ShotChange, usePlanName } from './ShootingPlanName'

type Part = { alternatives?: string[]; story_change?: string; status: string; target: string; text: string; excerpt?: string; sound?: SoundDecision }
type Result = { split: boolean; place: string; basis?: string; applicable: string[]; requests?: number; taskId: string; revision: number; parts: Record<string, Part> }

/** 组合授权仍按场次和条目分别归属，复用项不进入请求。 */
export function ShootingTeam({ choose: chooseCorrections, adoptDraft, projectId, latestTask, locate, directionTask, draftKey, plan, scenes, work, waits, order, editing, busy, start, adopt }: {
  projectId: string
  choose: (change: ShotChange) => Promise<boolean>
  adoptDraft: (id: string, structure?: boolean) => Promise<boolean>
  latestTask?: string
  locate: (focus: DesignFocus) => void
  directionTask?: string
  draftKey: string | null
  plan?: PlanRead
  scenes: PlanRead['structured_script']['scenes']
  work: string[]
  waits?: Set<string> | null
  order: string[]
  editing: boolean
  busy: boolean
  start: ReturnType<typeof usePlanName>['startDirection']
  adopt: ReturnType<typeof usePlanName>['adopt']
}) {
  const t = useUiText()
  const waitForTask = usePlanTask()
  const [compare, setCompare] = useState(false)
  const [direct, setDirect] = useState(false)
  const [place, setPlace] = useState('')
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
    setPlace('')
    setTarget(id)
    setNotice('')
    setResult(undefined)
  }
  const options = scenes.flatMap((scene, index) => order.includes(scene.id)
    ? scene.items.map(item => ({ item, scene, index })) : [])
  const scoped = work.length ? options.filter(row => work.includes(row.scene.id)) : options
  const choices = direct ? scoped : options
  const selected = choices.find(row => row.item.id === target)
  const current = plan?.direction
  const labels = { art: t('美术'), camera: t('摄影'), sound: t('声音') }
  const sceneId = selected?.scene.id ?? ''
  const decision = (id: string) => current?.decisions?.[id] || current?.shared?.find(row => row.targets.includes(id))?.text
  const intent = [...new Set([current?.statement, decision(sceneId), decision(target)].filter(Boolean))]
  const roles = Object.entries(labels)
  const reviews = roles.filter(([key]) => plan?.design_reviews?.[key]?.[key === 'sound' ? target : sceneId]?.length)
    .map(([, label]) => label)
  const saved = ([key]: [string, string]) => !!current?.[key as keyof typeof labels]?.[key === 'sound' ? target : sceneId]
  const missing = roles.filter(row => !saved(row))
  const needPlace = !!selected && missing.some(([key]) => key === 'art')
  const places = useProjectPlaces(projectId, needPlace, setNotice)
  const reused = roles.filter(saved).map(([, label]) => label)
  const camera = selected && current?.camera?.[selected.scene.id]
  const review = camera && camera.video_ratio !== (plan?.requirements?.video_ratio?.trim() ?? '')
  // 美术与摄影读取整场，只有声音缺失时只检查当前条目。
  const unresolved = selected?.scene.items.some(item =>
    (item.id === target || missing.some(([key]) => key !== 'sound')) &&
    (waits?.has(item.id) || (item.piece && waits?.has(item.piece.original))))
  // 丢失受理响应时按原操作逐页核对。另一会话仅找本人最近一次协作。
  const recover = async () => {
    if (!plan) return
    let cursor: string | null | undefined
    do {
      const { data: page } = await FilmService.listTasksApiV1FilmTasksGet({
        projectId, targetType: 'shooting_direction', targetId: plan.id, cursor,
      })
      if (!page) throw new Error(t('读取任务失败'))
      for (const row of page.items) {
        if (row.source?.chapter_id !== plan.chapter_id) continue
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: row.task_id })
        const meta = data?.metadata
        if (meta?.plan_id === plan.id && meta.chapter_id === plan.chapter_id && meta.collaboration_request &&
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
      let requestId: string | undefined
      let authorized: number | undefined
      if (collaboration) {
        const request = crypto.randomUUID()
        requestId = request
        remember(request)
        const job = await start(target, request, false, { collaboration, artPlace: needPlace && place ? place : undefined })
        if (!job) {
          remember()
          throw new Error(t('读取任务失败'))
        }
        taskId = job.taskId
        if (!compare && !editing && !job.reused) authorized = job.revision
      } else {
        setDirect(false)
        data = selectedTask ?? await recover()
        if (!data) {
          setUnmatched(!!pending)
          setNotice(t('未查到原协作，请核实任务后再继续'))
          return
        }
        taskId = data.task_id
        setTarget(data.metadata?.target)
      }
      data = await waitForTask(taskId, data)
      if (!data) return
      if (!data.metadata?.collaboration_request) throw new Error(t('读取任务失败'))
      remember()
      if (['succeeded', 'failed'].includes(data.status) && data.result?.parts) {
        if (data.status === 'failed') setNotice(data.error || t('失败'))
        const receipt: Result = { taskId, split: data.metadata.split === true, place: data.metadata.place_id ?? '', basis: data.metadata.basis_version,
          revision: data.metadata.review_revision, applicable: data.metadata.applicable_parts ?? [],
          parts: data.result.parts, requests: data.usage?.plan?.requests }
        setResult(receipt)
        if (data.status === 'succeeded' && authorized === receipt.revision && authorized === data.metadata.revision &&
          data.metadata.collaboration_request === requestId && data.result.status === 'candidate') {
          await accept.current?.(receipt)
        }
      } else setNotice(data.status === 'cancelled' ? t('协作已取消') : data.error || t('读取任务失败'))
    } catch (error) {
      if (collaboration && error instanceof ApiError && [400, 403, 409, 422].includes(error.status)) remember()
      setNotice(apiErrorMessage(error))
    } finally { setRunning(false) }
  }
  const apply = async ({ parts, taskId, applicable, place: placeId }: Result, only?: string) => {
    const next = { statement: '', decisions: {}, ...current }
    for (const [key, part] of Object.entries(parts)) {
      if (part.status !== 'candidate' || !applicable.includes(key) || (only && key !== only)) continue
      if (key === 'art') next.art = { ...next.art, [part.target]: { text: part.text, place_id: placeId } }
      if (key === 'camera') next.camera = { ...next.camera, [part.target]: { text: part.text, video_ratio: plan?.requirements?.video_ratio?.trim() ?? '' } }
      if (key === 'sound' && part.sound) next.sound = { ...next.sound, [part.target]: part.sound }
    }
    if (await adopt(next, taskId)) choose(direct ? target : '')
  }
  // 首次建稿可能在发起任务时完成。只使用回执到达时的编辑权、修订和人工输入。
  const accept = useRef<((receipt: Result) => Promise<void>) | undefined>()
  useLayoutEffect(() => {
    accept.current = async receipt => {
      if (busy || editing || reviews.length || receipt.revision !== plan?.revision ||
        receipt.basis !== plan.basis_version || unresolved || review) return
      if (missing.length && missing.length === Object.keys(receipt.parts).length && missing.every(([key]) => {
        const row = receipt.parts[key]
        return receipt.applicable.includes(key) && row?.status === 'candidate' &&
          row.target === (key === 'sound' ? target : sceneId) && !row.alternatives?.length && !row.story_change
      })) await apply(receipt)
    }
    return () => { accept.current = undefined }
  })
  const usable = (key: string) => !!result && result.revision === plan?.revision && result.applicable.includes(key)
  const canAdopt = result && Object.keys(result.parts).some(key => usable(key) && result.parts[key].status === 'candidate')
  const disabled = busy || running
  return <>
  {plan && <ShootingProgress choose={chooseCorrections} adoptDraft={adoptDraft} locate={locate} latestTask={latestTask} plan={plan} work={work} directionTask={directionTask} disabled={disabled || editing}
    review={pending ? undefined : task => void generate(undefined, task)} />}
  <section aria-label={t('专业协作')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('专业协作')}</strong>
      {!target && <Button disabled={disabled || !!pending || !scoped.length} onClick={() => {
        setDirect(true)
        choose(scoped[0].item.id)
      }}>{t('生成分镜')}</Button>}
      {(plan || target) && <Button disabled={disabled || !!pending || !options.length} onClick={() => {
        setDirect(false)
        choose(target ? '' : options[0].item.id)
      }}>
        {target ? direct && !result && !!missing.length ? t('暂不授权') : t('收起') : t('选择协作范围')}
      </Button>}
      {plan && <Button disabled={running} onClick={() => void generate()}>{t('核对原协作')}</Button>}
    </Space>
    {pending && <p>{t('请先核对原协作，避免重复生成')}</p>}
    {notice && <span role="status">{notice}</span>}
    {unmatched && <Button disabled={disabled} onClick={() => {
      remember()
      setUnmatched(false)
      choose('')
    }}>{t('已核实未受理，重新选择')}</Button>}
    {target && <>
      {direct && <p>{t('本次只准备所选条目的分镜设计依据，不生成镜头或交付画布。')}</p>}
      <select aria-label={t('协作条目')} style={{ width: '100%', minHeight: 36, marginBlock: 8 }} disabled={disabled}
        value={selected ? target : ''} onChange={e => choose(e.target.value)}>
        {!selected && <option value="" disabled>{t('重新选择条目')}</option>}
        {choices.map(({ item, index }) => <option key={item.id} value={item.id}>{t('第 {{count}} 场', { count: index + 1 })} · {item.text}</option>)}
      </select>
      {needPlace && <ProjectPlaceSelect places={places} place={result?.place ?? place}
        disabled={disabled || !!result || !!pending} onChange={setPlace} />}
      {direct && selected && !!intent.length && <p>{t('导演决定')} · {intent.join(' · ')}</p>}
      {direct && !!reused.length && <p>{t('已采用')} · {reused.join('、')}</p>}
      {!!missing.length && <p>{t('仅补本场美术、摄影与所选条目声音。复用已有决定，查阅本场剧本、对象和相关要求。摄影还核对已采用的走位与共享空间，声音核对本场可听关系。组合最多两次文本请求。分开时每个缺项最多两次，摄影可参考同次美术候选。费用未知，不生成媒体。')}</p>}
      {!!reviews.length && <p>{t('需复查')} · {reviews.join('、')} · {t('请在对应专业核对原决定。')}</p>}
      {!selected ? <span role="status">{t('范围已变化，请重新选择条目。')}</span>
        : unresolved ? <span role="status">{t('请先回到剧本核对未决剧情，或改选其他范围。')}</span>
        : review ? <span role="status">{t('画幅已变化，请先单独复查摄影方向')}</span> : missing.length ? <Space wrap>
        {!result && <span>{t('待补')} · {missing.map(([, label]) => label).join('、')}</span>}
        <Checkbox checked={compare} disabled={disabled || !!pending || !!result} onChange={e => setCompare(e.target.checked)}>
          {t('仅生成候选，稍后核对')}
        </Checkbox>
        {!compare && <span>{t('全部缺项通过核对且无冲突时直接采用。')}</span>}
        <Button loading={running} disabled={disabled || !!pending || !selected || !!result}
          onClick={() => void generate('combined')}>{t('授权组合设计')}</Button>
        <Button disabled={disabled || !!pending || !selected || !!result}
          onClick={() => void generate('split')}>{t('授权分开设计')}</Button>
      </Space> : !reviews.length && t('全部复用')}
      {direct && selected && !review && !unresolved && !reviews.length && !missing.length && <p>{t('所选条目的视听设计可供分镜使用，无需新增请求。')}</p>}
      {result && <p>{t('原稿')} · {result.basis?.slice(0, 8) ?? t('未知')} → {t('方案依据')} · {plan?.basis_version.slice(0, 8)}</p>}
      {typeof result?.requests === 'number' && <p>{t('方案累计文本请求')} · {result.requests}</p>}
      {result && Object.entries(result.parts).map(([key, part]) => <p key={key}>
        <strong>{labels[key as keyof typeof labels]} · {part.status === 'candidate' ? usable(key) ? t('待核对') : t('仅可比较') : part.status === 'blocked'
          ? t('受阻') : part.status === 'unnecessary' ? t('无需设计') : t('失败')}</strong> {part.excerpt} · {part.text}
        {part.sound && Object.entries(part.sound).map(([field, value]) =>
          field !== 'layers' && value ? <span key={field}> · {value}</span> : null)}
        {part.status === 'candidate' && usable(key) &&
          Object.keys(result.parts).filter(k => usable(k) && result.parts[k].status === 'candidate').length > 1 &&
          !(key === 'camera' && result.parts.art?.status === 'candidate' && result.split) &&
          <Button size="small" disabled={disabled} onClick={() => void apply(result, key)}>{t('仅采用此项')}</Button>}
      </p>)}
      {result && !canAdopt && Object.values(result.parts).some(row => row.status === 'candidate') && <span role="status">{t('依据已变化，仅可比较')}</span>}
      {result && Object.values(result.parts).some(row => row.status === 'candidate') &&
        <Button disabled={disabled || !canAdopt} onClick={() => void apply(result)}>{t('采用独立结果')}</Button>}
    </>}
  </section></>
}
