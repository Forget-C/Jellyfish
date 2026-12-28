import { deliveryItems } from './deliveryItems'
import { useEffect, useState } from 'react'
import { Button, Checkbox } from 'antd'
import { StudioChaptersService, type DynamicExpansion, type CanvasRead, type DynamicUpdateRequest, type PlanRead, type ShotDesignCard } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { departments } from '../../generationCanvas/CanvasDesign'

type Role = DynamicUpdateRequest['role']
type Selection = Pick<DynamicUpdateRequest, 'role' | 'shared_index' | 'scene_ids' | 'shot_ids'>

/** 每次只核对一个共同决定与一个画布专业。跨场共用同一镜卡，不能拆开授权。 */
export function DynamicReview({ plan, canvas, projectId, disabled, save }: {
  plan: PlanRead; projectId: string; canvas: CanvasRead; disabled: boolean; save: (choice: Selection) => void
}) {
  const t = useUiText()
  const [index, select] = useState(0)
  const [scope, setScope] = useState('')
  const [expanded, expand] = useState(false)
  const doc = canvas.document
  const roles = Object.keys(doc.design_requirements ?? {}) as Role[]
  const [role, setRole] = useState(roles[0])
  const groups = plan.direction?.shared ?? []
  const group = groups[index]
  const [inputs, setInputs] = useState<Record<string, DynamicExpansion> | null>()
  useEffect(() => {
    if (!group || !role) return
    const request = StudioChaptersService.reviewDynamic({ projectId, chapterId: plan.chapter_id, planId: plan.id,
      revision: plan.revision, canvasRevision: canvas.revision, role, sharedIndex: index })
    request.then(response => setInputs(response.data ?? null)).catch(() => {
      if (!request.isCancelled) setInputs(null)
    })
    return () => request.cancel()
  }, [group, role, index, projectId, plan, canvas.revision])
  if (!group || !role || !plan.first_delivery) return null
  if (!inputs) return <p>{t(inputs === null ? '读取失败，请重新查看设计差异' : '正在读取设计')}</p>
  const reset = (value = '') => { setScope(value); expand(false) }
  const scenes = plan.structured_script.scenes
  const label = (id: string) => t('第 {{count}} 场', { count: scenes.findIndex(scene => scene.id === id) + 1 })
  const history = [plan.first_delivery, ...(plan.additions ?? [])].flatMap(deliveryItems)
  const occupied = new Set(history.flatMap(row => [row.scene_id, ...(row.other_scene_ids ?? [])]))
  const targets = group.targets.filter(key => !plan.direction?.decisions?.[key])
  const rows = (plan.shots ?? []).flatMap((shot, i) => {
    const ids = scenes.filter(scene => scene.items.some(item => shot.item_ids.includes(item.id))).map(scene => scene.id)
    if (![...ids, ...shot.item_ids].some(key => targets.includes(key))) return []
    const receipt = history.find(item => item.shot_id === shot.id)
    const card = doc.cards?.find((c): c is ShotDesignCard => c.type === 'direction.shot' && c.id === receipt?.card_id)
    const models = card?.productions?.map(link => link.model_card_id).filter(id => inputs[id]) ?? []
    const local = doc.dynamic_requirements?.[shot.id]?.[role]
    const before = local ?? doc.design_requirements?.[role]
    const chosen = scope === 'all' || scope === 'shot:' + shot.id || ids.some(id => scope === 'scene:' + id) ||
      (scope === 'future' && ids.every(id => !occupied.has(id)))
    const title = ids.map(label).join('、') + ' · ' + (card?.name || t('镜头') + ' ' + (i + 1))
    return [{ id: shot.id, ids, title, before, local, models, changed: chosen && before !== group.text }]
  })
  const changed = rows.filter(row => row.changed)
  const scene_ids = [...new Set(changed.flatMap(row => row.ids))]
  const extra = scope.startsWith('scene:') ? scene_ids.filter(id => scope !== 'scene:' + id) : []
  return <section aria-label={t('动态文字范围')} style={{ overflowWrap: 'anywhere' }}>
    <strong>{t('动态文字范围')}</strong>
    <p>{t('当前方案')} · {group.text}</p>
    {groups.length > 1 && <select aria-label={t('共同设计')} value={index} style={{ maxWidth: '100%' }}
      onChange={e => { setInputs(undefined); select(Number(e.target.value)); reset() }}>
      {groups.map((candidate, i) => <option key={i} value={i}>{candidate.text}</option>)}
    </select>}
    <select aria-label={t('画布共同要求')} value={role} onChange={e => { setInputs(undefined); setRole(e.target.value as Role); reset() }}>
      {roles.map(key => <option key={key} value={key}>{t(departments[key])}</option>)}
    </select>
    <select aria-label={t('应用范围')} value={scope} style={{ maxWidth: '100%' }} onChange={e => reset(e.target.value)}>
      <option value="">{t('暂缓')}</option>
      <option value="future">{t('仅未交付场次')}</option>
      {scenes.filter(scene => rows.some(row => row.ids.includes(scene.id))).map(scene =>
        <option key={scene.id} value={'scene:' + scene.id}>{label(scene.id)}</option>)}
      {rows.map(row => <option key={row.id} value={'shot:' + row.id}>{row.title}</option>)}
      <option value="all">{t('全部适用处')}</option>
    </select>
    {rows.map(row => <p key={row.id}>
      {row.title} · {t(row.local ? '局部例外' : '画布共同要求')} · {row.before} → {row.changed ? group.text : row.before}
      {row.models.length ? row.models.map(id => <span key={id} style={{ display: 'block', whiteSpace: 'pre-wrap' }}>
        {id} · {inputs[id].before} → {row.changed ? inputs[id].after : inputs[id].before}
      </span>) : <span> · {t('尚无动态引用')}</span>}
    </p>)}
    {!!extra.length && <Checkbox checked={expanded} onChange={e => expand(e.target.checked)}>
      {t('跨场镜头无法拆分，同意扩大到')} · {extra.map(label).join('、')}
    </Checkbox>}
    {scope && <Button disabled={disabled} onClick={() => reset()}>{t('取消预览')}</Button>}
    <Button disabled={disabled || !changed.length || (!!extra.length && !expanded)}
      onClick={() => save({ role, shared_index: index, scene_ids, shot_ids: changed.map(row => row.id) })}>
      {t('确认动态文字')}
    </Button>
  </section>
}
