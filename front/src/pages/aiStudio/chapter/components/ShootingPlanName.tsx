import { ShootingTiming } from './ShootingTiming'
import { prefill, textFields } from './planRequirements'
import { RequirementsComparison } from './RequirementsComparison'
import { Alert, Button, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { ApiError, StudioChaptersService, type ProjectRead, type PlanRequirements, type ManualObject, type ObjectDesign, type ParticipantArrangement, type PlanDirection, type PlanRead, type PlanSummary } from '../../../../services/generated'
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

/** 新建时分配一次编号。未知回执先查同一目标，避免在断网后另建。 */
export function usePlanName(chapterId: string, projectId: string, version: string, initial?: PlanRead, scenes: PlanRead['structured_script']['scenes'] = [], project?: ProjectRead) {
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
  const update = (key: keyof PlanRequirements, value: string | PlanRequirements['timings']) => {
    setRequirements({ ...requirements, [key]: value })
    setError('')
  }
  const matches = (other: PlanRequirements, expected = requirements) => {
    const timings = expected.timings ?? {}
    return Object.entries(expected).every(([key, value]) => key === 'timings'
      ? Object.keys(timings).length === Object.keys(other.timings ?? {}).length &&
        Object.entries(timings).every(([id, row]) => {
          const actual = other.timings?.[id]
          return actual && row.target === actual.target && row.exact === actual.exact && row.pace === actual.pace
        })
      : value === other[key as keyof PlanRequirements])
  }
  const changed = !matches(plan?.requirements ?? defaults) ||
    name.trim() !== (plan?.name ?? defaultName) || !matchesOrder(plan?.shooting_order ?? defaultOrder)
  const save = async ({ addition, direction, arrangement, design, review }: {
    design?: ObjectDesign; addition?: ManualObject; direction?: PlanDirection; arrangement?: ParticipantArrangement; review?: { value: PlanRequirements; latest: PlanRequirements }
  } = {}) => {
    if (busy || !name.trim()) return false
    setBusy(true)
    setError('')
    const scope = { chapterId, planId }
    const requestBody = { name: name.trim(), revision: plan?.revision ?? 0, basis_version: version, shooting_order: shootingOrder,
      requirements: review?.value ?? requirements, expected_project_requirements: review?.latest, object_design: design, add_object: addition, direction, arrangement }
    try {
      const { data } = await StudioChaptersService.saveShootingPlan({ ...scope, requestBody }).catch(async cause => {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        const receipt = await StudioChaptersService.getShootingPlan(scope)
        if (receipt.data?.name !== requestBody.name || !matchesOrder(receipt.data.shooting_order) ||
          receipt.data.revision !== requestBody.revision + 1) throw cause
        return receipt
      })
      if (!data?.requirements || !matches(data.requirements, requestBody.requirements)) throw new Error(t('保存失败'))
      if (addition && !data.production_objects?.some(obj => obj.source === 'manual' && obj.source_id === addition.id)) {
        throw new Error(t('保存失败'))
      }
      if (arrangement && !data.production_objects?.some(obj => obj.uses.some(use =>
        use.scene_id === arrangement.scene_id && use.participant_id === arrangement.participant_id &&
        use.item_id === arrangement.item_id && use.position === arrangement.position &&
        use.state === arrangement.state && use.separate === arrangement.separate))) {
        throw new Error(t('保存失败'))
      }
      if (design) {
        const saved = data.object_designs?.find(row => row.object_id === design.object_id && row.scene_id === design.scene_id)
        if (design.total || design.members.length || design.purposes.length || design.relations.length
          ? JSON.stringify(saved) !== JSON.stringify(design) : saved) throw new Error(t('保存失败'))
      }
      if (direction) {
        const actual = data.direction?.decisions ?? {}
        const expected = direction.decisions ?? {}
        if (direction.statement !== data.direction?.statement ||
          Object.keys(actual).length !== Object.keys(expected).length ||
          Object.entries(expected).some(([key, text]) => actual[key] !== text)) throw new Error(t('保存失败'))
      }
      if (review) setRequirements(data.requirements)
      setPlan(data)
      return true
    } catch (cause) {
      if (review) throw cause
      setError(apiErrorMessage(cause))
      return false
    }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!changed || busy || error || !name.trim()) return
    const timer = window.setTimeout(() => void save(), 350)
    return () => window.clearTimeout(timer)
  })
  return {
    saveDesign: (design: ObjectDesign) => save({ design }),
    arrange: (value: ParticipantArrangement) => save({ arrangement: value }),
    plan, busy, changed, addObject: (addition: ManualObject) => save({ addition }),
    adopt: (direction: PlanDirection) => save({ direction }), shootingOrder, setShootingOrder,
    async startDirection(target: string, requestId: string) {
      if (!plan && !await save()) return
      const revision = plan?.revision ?? 1
      const { data } = await StudioChaptersService.generatePlanDirection({
        chapterId, planId, requestBody: { target, revision, request_id: requestId },
      })
      return data && { taskId: data.task_id, revision }
    },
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
      {plan && <RequirementsComparison apply={(value, latest) => save({ review: { value, latest } })}
        projectId={projectId} plan={plan} disabled={busy || changed} />}
      {error && <Alert type="error" message={error} />}
    </Space>,
  }
}
