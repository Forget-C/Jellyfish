import { Button, Space } from 'antd'
import { useState } from 'react'
import { FilmService, type SoundDecision, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { usePlanName } from './ShootingPlanName'

type Part = { status: string; target: string; text: string; excerpt?: string; sound?: SoundDecision }
type Result = { taskId: string; revision: number; parts: Record<string, Part> }

/** 组合授权仍按场次和条目分别归属，复用项不进入请求。 */
export function ShootingTeam({ plan, order, busy, start, adopt }: {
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
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const choose = (id: string) => {
    setTarget(id)
    setNotice('')
    setResult(undefined)
    setRequest(crypto.randomUUID())
  }
  const options = plan.structured_script.scenes.flatMap((scene, index) => order.includes(scene.id)
    ? scene.items.map(item => ({ item, scene, index })) : [])
  const selected = options.find(row => row.item.id === target)
  const current = plan.direction
  const labels = { art: t('美术'), camera: t('摄影'), sound: t('声音') }
  const missing = Object.entries(labels).filter(([key]) => !current?.[key as keyof typeof labels]?.[key === 'sound' ? target : selected?.scene.id ?? ''])
  const camera = selected && current?.camera?.[selected.scene.id]
  const review = camera && camera.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
  const generate = async (collaboration: 'combined' | 'split') => {
    setRunning(true)
    setResult(undefined)
    setNotice('')
    try {
      const job = await start(target, request, false, { collaboration })
      if (!job) throw new Error(t('读取任务失败'))
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequest(crypto.randomUUID())
        if (data.status === 'succeeded' && data.result?.parts) setResult({ ...job, parts: data.result.parts })
        else setNotice(data.error || t('读取任务失败'))
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const apply = async ({ parts, taskId }: Result) => {
    const next = { ...current }
    for (const [key, part] of Object.entries(parts)) {
      if (part.status !== 'candidate') continue
      if (key === 'art') next.art = { ...next.art, [part.target]: { text: part.text, place_id: '' } }
      if (key === 'camera') next.camera = { ...next.camera, [part.target]: { text: part.text, video_ratio: plan.requirements?.video_ratio?.trim() ?? '' } }
      if (key === 'sound' && part.sound) next.sound = { ...next.sound, [part.target]: part.sound }
    }
    if (await adopt(next, taskId)) choose('')
  }
  const disabled = busy || running
  return <section aria-label={t('专业协作')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('专业协作')}</strong>
      <Button disabled={disabled || !options.length} onClick={() => choose(target ? '' : options[0].item.id)}>
        {target ? t('收起') : t('选择协作范围')}
      </Button>
    </Space>
    {target && <>
      <select aria-label={t('协作条目')} style={{ width: '100%', minHeight: 36, marginBlock: 8 }} disabled={disabled}
        value={target} onChange={e => choose(e.target.value)}>
        {options.map(({ item, index }) => <option key={item.id} value={item.id}>{t('第 {{count}} 场', { count: index + 1 })} · {item.text}</option>)}
      </select>
      <p>{t('仅补本场美术、摄影与所选条目声音。复用已有决定，查阅本场剧本、对象和相关要求。摄影还核对已采用的走位与共享空间。组合最多两次文本请求。分开时每个缺项最多两次，摄影可参考同次美术候选。费用未知，不生成媒体。')}</p>
      {review ? <span role="status">{t('画幅已变化，请先单独复查摄影方向')}</span> : missing.length ? <Space wrap>
        {!result && <span>{t('待补')} · {missing.map(([, label]) => label).join('、')}</span>}
        <Button loading={running} disabled={disabled || !selected || !!result}
          onClick={() => void generate('combined')}>{t('授权组合设计')}</Button>
        <Button disabled={disabled || !selected || !!result}
          onClick={() => void generate('split')}>{t('授权分开设计')}</Button>
      </Space> : t('全部复用')}
      {result && Object.entries(result.parts).map(([key, part]) => <p key={key}>
        <strong>{labels[key as keyof typeof labels]} · {part.status === 'candidate' ? t('待核对') : part.status === 'blocked'
          ? t('受阻') : part.status === 'unnecessary' ? t('无需设计') : t('失败')}</strong> {part.excerpt} · {part.text}
        {part.sound && Object.entries(part.sound).map(([field, value]) =>
          field !== 'layers' && value ? <span key={field}> · {value}</span> : null)}
      </p>)}
      {result && result.revision !== plan.revision && <span role="status">{t('依据已变化，仅可比较')}</span>}
      {result && Object.values(result.parts).some(row => row.status === 'candidate') &&
        <Button disabled={disabled || plan.revision !== result.revision} onClick={() => void apply(result)}>{t('采用独立结果')}</Button>}
      {notice && <span role="status">{notice}</span>}
    </>}
  </section>
}
