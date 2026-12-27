import type { PlanRead } from '../../../../services/generated'

/** 与正式分镜等待一致，跨场共用镜须先拆开，不能额外发送别场。 */
export function boardReady(plan: PlanRead, scene: string) {
  const row = plan.structured_script.scenes.find(s => s.id === scene)
  if (!row || !plan.shooting_order.includes(scene)) return false
  const keys = new Set(row.items.map(item => item.id))
  const shots = plan.shots?.filter(shot => shot.item_ids.some(id => keys.has(id)))
  return !!shots?.length && shots.every(shot => shot.item_ids.every(id => keys.has(id)))
    && !plan.shot_issues?.some(issue => issue.target === scene || keys.has(issue.target))
}
