import type { DeliveredCasting, PlanRead, ProductionUse } from '../../services/generated'
import { useUiText } from '../../uiText'

export function deliveryCasting(plan: PlanRead, use: ProductionUse, explicit: boolean): DeliveredCasting | undefined {
  const local = use.action_cast ?? use.scene_cast
  const character = local?.character_id ?? use.character_id
  if (!character) return
  const actor = plan.plan_cast?.[character]
  const photo = !explicit && use.look_photo || null
  return {
    character_id: character, character_name: local?.character_name ?? use.character_name ?? '',
    actor_id: local ? local.actor_id : actor?.id ?? null,
    actor_name: local ? local.actor_name : actor?.name ?? null,
    scope: use.action_cast ? 'action' : local ? 'scene' : 'plan',
    photo, angle: photo ? use.look_angle ?? null : null,
    photo_actor_id: photo ? use.look_actor?.id ?? null : null,
    omitted: !explicit && !!use.no_look_photo,
  }
}

export function CastingLine({ value }: { value: DeliveredCasting }) {
  const t = useUiText()
  const photo = value.photo
  return <div style={{ overflowWrap: 'anywhere' }}>
    {[value.character_name, t(value.scope === 'action' ? '本次动作选角' : value.scope === 'scene' ? '本场选角' : '方案选角'),
      value.actor_name ?? t('暂未选角'), value.actor_id, value.omitted && t('本次不用定妆照'),
      photo && [value.angle, photo.purpose, t('输入顺序 {{order}}', { order: photo.order }), photo.look_image_id, photo.file_id].join(' · ')]
      .filter(Boolean).join(' · ')}
  </div>
}
