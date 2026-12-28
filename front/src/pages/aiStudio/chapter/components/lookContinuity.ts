import type { PlanRead, ScriptContinuity } from '../../../../services/generated'
import { visualParticipation } from './visualParticipation'

// 仅对照明确承接两端的同一制作对象。称呼用于筛选候选，不凭同名合并对象或继承状态。
export function lookContinuity(plan: PlanRead) {
  const visual = visualParticipation(plan.structured_script)
  return (edge: ScriptContinuity, objectId?: string) => {
    if (!['外观', '伤势', '未完动作'].includes(edge.kind)) return []
    return (plan.production_objects ?? []).flatMap(obj => {
      if (objectId && obj.id !== objectId) return []
      const at = (id: string) => obj.uses.flatMap(use => {
        if (use.item_id !== id || !visual(use)) return []
        const scene = plan.structured_script.scenes.find(row => row.id === use.scene_id)
        const members = scene?.participants ?? []
        const index = members.findIndex(p => p.id === use.participant_id)
        const member = members[index]
        const design = plan.object_designs?.find(row => row.scene_id === use.scene_id && row.object_id === obj.id)
        if (!member || ['exclude', 'defer'].includes(design?.choice?.method ?? '')) return []
        const look = plan.shared_looks?.find(row => row.id === (use.look_id ?? design?.look_id) && row.object_id === obj.id)
        return [{
          participant: member.id, index, name: member.name, look: look?.id, description: look?.description,
          variation: design?.variation, state: use.state, photo: use.look_photo?.look_image_id,
          unavailable: use.look_photo_unavailable,
        }]
      })
      const source = at(edge.source)
      const target = at(edge.target)
      const both = [...source, ...target]
      if (!source.length || !target.length || !both.some(row => row.look || row.variation || row.state || row.photo)) return []
      if (!objectId && edge.subject !== obj.name && !both.some(row => row.name === edge.subject)) return []
      return [{ object: obj.id, source, target }]
    })
  }
}
