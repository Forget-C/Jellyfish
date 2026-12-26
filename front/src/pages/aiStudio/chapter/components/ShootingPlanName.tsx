import { ShootingTiming } from './ShootingTiming'
import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { ApiError, StudioChaptersService, type ProjectRead, type PlanRequirements, type ManualObject, type ParticipantArrangement, type PlanDirection, type PlanRead, type PlanSummary } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

export function ShootingPlanList({ chapterId, refresh, open }: {
  chapterId: string; refresh: number; open: (id: string) => void
}) {
  const t = useUiText()
  const [plans, setPlans] = useState<PlanSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.listShootingPlans({ chapterId })
    void request.then(({ data }) => {
      if (!request.isCancelled) { setPlans(data ?? []); setError('') }
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [chapterId, refresh])
  if (error) return <Alert type="error" message={error} />
  return plans.length ? <section aria-label={t('尚未交付')}>
    <strong>{t('尚未交付')}</strong>
    {plans.map(plan => <div key={plan.id}>
      <Button type="link" style={{ maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere', height: 'auto' }}
        onClick={() => open(plan.id)}>{plan.name}</Button>
      <small> · {plan.id.slice(0, 8)}</small>
    </div>)}
  </section> : null
}

const textFields = [
  ['creative_direction', '共同方向'], ['directing_requirements', '导演要求'],
  ['cinematography_requirements', '摄影要求'], ['art_requirements', '美术要求'],
  ['performance_requirements', '表演要求'], ['sound_requirements', '声音要求'],
  ['editing_requirements', '剪辑要求'],
] as const

function prefill(project?: ProjectRead): PlanRequirements {
  const result: PlanRequirements = {
    visual_style: project?.unify_style ? project.visual_style : '',
    video_ratio: project?.default_video_ratio ?? '',
  }
  for (const [key] of textFields) result[key] = project?.[key] ?? ''
  return result
}

/** 新建时分配一次编号。未知回执先查同一目标，避免在断网后另建。 */
export function usePlanName(chapterId: string, version: string, initial?: PlanRead, scenes: PlanRead['structured_script']['scenes'] = [], project?: ProjectRead) {
  const t = useUiText()
  const [planId] = useState(() => initial?.id ?? crypto.randomUUID())
  const [plan, setPlan] = useState(initial)
  const [defaultName] = useState(() => t('拍摄方案'))
  const [name, setName] = useState(initial?.name ?? defaultName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [defaultOrder] = useState(() => scenes.map(scene => scene.id))
  const [shootingOrder, setOrder] = useState(initial?.shooting_order ?? defaultOrder)
  const setShootingOrder = (order: string[]) => { setOrder(order); setError('') }
  const matchesOrder = (order: string[]) => order.length === shootingOrder.length &&
    order.every((id, index) => shootingOrder[index] === id)
  const [defaults] = useState(() => initial?.requirements ?? prefill(project))
  const [requirements, setRequirements] = useState(defaults)
  const update = (key: keyof PlanRequirements, value: string | PlanRequirements["timings"]) => {
    setRequirements({ ...requirements, [key]: value })
    setError('')
  }
  const matches = (other: PlanRequirements) => Object.entries(requirements)
    .every(([key, value]) => key === 'timings'
      ? JSON.stringify(value) === JSON.stringify(other.timings ?? {})
      : value === other[key as keyof PlanRequirements])
  const changed = !matches(plan?.requirements ?? defaults) ||
    name.trim() !== (plan?.name ?? defaultName) || !matchesOrder(plan?.shooting_order ?? defaultOrder)
  const save = async (addition?: ManualObject, direction?: PlanDirection, arrangement?: ParticipantArrangement) => {
    if (busy || !name.trim()) return false
    setBusy(true)
    setError('')
    const scope = { chapterId, planId }
    const requestBody = { name: name.trim(), revision: plan?.revision ?? 0, basis_version: version, shooting_order: shootingOrder, requirements, add_object: addition, direction, arrangement }
    try {
      const { data } = await StudioChaptersService.saveShootingPlan({ ...scope, requestBody }).catch(async cause => {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        const receipt = await StudioChaptersService.getShootingPlan(scope)
        if (receipt.data?.name !== requestBody.name || !matchesOrder(receipt.data.shooting_order) ||
          receipt.data.revision !== requestBody.revision + 1) throw cause
        return receipt
      })
      if (!data?.requirements || !matches(data.requirements)) throw new Error(t('保存失败'))
      if (addition && !data.production_objects?.some(obj => obj.source === 'manual' && obj.source_id === addition.id)) {
        throw new Error(t('保存失败'))
      }
      if (arrangement && !data.production_objects?.some(obj => obj.uses.some(use =>
        use.scene_id === arrangement.scene_id && use.participant_id === arrangement.participant_id &&
        use.item_id === arrangement.item_id && use.position === arrangement.position &&
        use.state === arrangement.state && use.separate === arrangement.separate))) {
        throw new Error(t('保存失败'))
      }
      if (direction) {
        const actual = data.direction?.decisions ?? {}
        const expected = direction.decisions ?? {}
        if (direction.statement !== data.direction?.statement ||
          Object.keys(actual).length !== Object.keys(expected).length ||
          Object.entries(expected).some(([key, text]) => actual[key] !== text)) throw new Error(t('保存失败'))
      }
      setPlan(data)
      return true
    } catch (cause) { setError(apiErrorMessage(cause)); return false }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!changed || busy || error || !name.trim()) return
    const timer = window.setTimeout(() => void save(), 350)
    return () => window.clearTimeout(timer)
  })
  return {
    async startDirection(target: string, requestId: string) {
      if (!plan && !await save()) return
      const revision = plan?.revision ?? 1
      const { data } = await StudioChaptersService.generatePlanDirection({
        chapterId, planId, requestBody: { target, revision, request_id: requestId },
      })
      return data && { taskId: data.task_id, revision }
    },
    arrange: (value: ParticipantArrangement) => save(undefined, undefined, value),
    plan, busy, changed, addObject: save, adopt: (direction: PlanDirection) => save(undefined, direction), shootingOrder, setShootingOrder,
    editor: <Space direction="vertical" style={{ width: '100%', marginBlock: 12 }}>
      <Space wrap>
        <label>{t('方案名称')} <Input style={{ width: 195 }} value={name} maxLength={128}
          onChange={event => { setName(event.target.value); setError('') }} /></label>
        <Button type="primary" disabled={!name.trim() || (!!plan && !changed)} loading={busy}
          onClick={() => void save()}>{t('保存方案')}</Button>
        <span role="status">{busy ? t('保存中…') : !name.trim() ? t('请输入方案名称')
          : changed ? t('未保存') : plan ? t('方案已保存') : t('尚未创建拍摄方案。')}</span>
      </Space>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 8 }}>
        <label>{t('画幅比例')}<Input maxLength={16} value={requirements.video_ratio}
          onChange={event => update('video_ratio', event.target.value)} /></label>
        <label>{t('视觉风格')}<Input value={requirements.visual_style}
          onChange={event => update('visual_style', event.target.value)} /></label>
        <label>{t('风格参考')}<Input value={requirements.style_reference ?? ''}
          onChange={event => update('style_reference', event.target.value)} /></label>
        <label>{t('目标视频模型')}<Input placeholder={t('选填意向名称，不启动制作')} value={requirements.target_video_model ?? ''}
          onChange={event => update('target_video_model', event.target.value)} /></label>
        {textFields.map(([key, label]) => <label key={key} style={key === 'creative_direction' ? { gridColumn: '1 / -1' } : undefined}>
          {t(label)}<Input.TextArea rows={2} value={requirements[key] ?? ''}
            onChange={event => update(key, event.target.value)} />
        </label>)}
      </div>
      <ShootingTiming scenes={scenes} order={shootingOrder} timings={requirements.timings ?? {}}
        change={next => update('timings', next)} />
      {error && <Alert type="error" message={error} />}
    </Space>,
  }
}
