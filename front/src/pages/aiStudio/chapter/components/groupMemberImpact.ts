import type { ObjectDesignRead, PlanRead, ProductionUse } from '../../../../services/generated'
import { uiText as t } from '../../../../uiText'
import { sceneDesigns } from './ShootingImpact'
import { withPieces } from './scriptCuts'

/** 只沿成员在本场的实际位置追踪承接，不能按同名人物推断其他场次。 */
export function groupMemberImpact(plan: PlanRead, scene: PlanRead['structured_script']['scenes'][number],
  uses: ProductionUse[], design?: ObjectDesignRead) {
  const items = new Set(uses.map(use => use.item_id))
  const participants = new Set(uses.map(use => use.participant_id))
  const notes = new Set<string>()
  notes.add(t('只调整本场制作方式，群体总人数和剧本职责不变。请核对连续性和已有设计。'))
  for (const use of uses) {
    if (use.character_name) notes.add(t('本场制作角色 · {{name}}', { name: use.character_name }))
    const look = plan.shared_looks?.find(row => row.id === (use.look_id ?? design?.look_id))
    if (look) notes.add([look.name, look.description].filter(Boolean).join(' · '))
    if (use.look_photo) notes.add(t('定妆照') + ' · ' + use.look_photo.purpose)
    if (use.actor_photo) notes.add(t('档案照') + ' · ' + use.actor_photo.purpose)
  }
  if (design?.variation) notes.add(t('本场差异') + ' · ' + design.variation)
  if (design?.reference_note) notes.add(t('参考用途与待核实项') + ' · ' + design.reference_note)
  const direction = plan.direction
  for (const row of sceneDesigns(scene, direction)) {
    if (row.id !== scene.id && !items.has(row.id) && !participants.has(row.id)) continue
    const review = plan.design_reviews?.[row.part]?.[row.id]?.length
    notes.add([review && t('需复查'), row.label, row.text].filter(Boolean).join(' · '))
  }
  for (const row of direction?.carry ?? []) {
    if (items.has(row.source) || (items.has(row.target) && participants.has(row.participant))) {
      notes.add([t('连续性'), row.subject, row.explanation].filter(Boolean).join(' · '))
    }
  }
  for (const edge of withPieces(plan.structured_script).conversion?.continuity ?? []) {
    if (items.has(edge.source) || items.has(edge.target)) {
      notes.add([t('连续性'), edge.subject, edge.excerpt].join(' · '))
    }
  }
  return [...notes]
}
