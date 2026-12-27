import type { PlanRead, StillPosition, VideoPosition } from '../../../../services/generated'

/** 与正式分镜等待一致，跨场共用镜须先拆开，不能额外发送别场。 */
export function boardReady(plan: PlanRead, scene: string) {
  const row = plan.structured_script.scenes.find(s => s.id === scene)
  if (!row || !plan.shooting_order.includes(scene)) return false
  const keys = new Set(row.items.map(item => item.id))
  const shots = plan.shots?.filter(shot => shot.item_ids.some(id => keys.has(id)))
  return !!shots?.length && shots.every(shot => shot.item_ids.every(id => keys.has(id)))
    && !plan.shot_issues?.some(issue => issue.target === scene || keys.has(issue.target))
}

/** 正式正文按镜头、拍法、位置和用途匹配，不以规则预填代替已保存文字。 */
export function hasSavedPrompt(plan: PlanRead, { shot_id, approach_id, position }: VideoPosition | StillPosition) {
  return plan.position_prompts?.some(row => row.shot_id === shot_id && row.approach_id === approach_id &&
    row.position_id === position.position_id && row.purpose === position.purpose && row.text.trim())
}
