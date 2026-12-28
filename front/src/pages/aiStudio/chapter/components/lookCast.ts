import type { LookImageRead, PlanActor, ProductionUse } from '../../../../services/generated'

/** 局部指定优先。明确空选、失效或待核对时不沿用上层人选。 */
export function lookCast(use: ProductionUse, actor?: PlanActor, actual?: LookImageRead['actual_actor']) {
  const local = use.action_cast ?? use.scene_cast
  const cast = local
    ? local.status === 'valid' && local.actor_id ? { id: local.actor_id, name: local.actor_name ?? '' } : undefined
    : actor?.unavailable ? undefined : actor
  const difference = actual && cast && cast.id !== actual.id
    ? { actual_actor_id: actual.id, cast_actor_id: cast.id } : undefined
  return { local, cast, difference }
}
