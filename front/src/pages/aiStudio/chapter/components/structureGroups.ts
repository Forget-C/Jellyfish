import { deliveryItems } from './deliveryItems'
import type { PlanRead } from '../../../../services/generated'

/** 从当前镜头向前追溯到实际交付的原镜。共享原镜或剧本条目的变更须同时核对。 */
export function structureGroups(plan: PlanRead) {
  if (!plan.first_delivery) return []
  const delivered = new Map([plan.first_delivery, ...(plan.additions ?? [])].flatMap(batch =>
    deliveryItems(batch).map(row => [row.shot_id, row.card_id] as const)))
  const parents = new Map<string, string[]>()
  for (const split of plan.shot_splits ?? []) {
    for (const child of split.children) parents.set(child, [split.original.id])
  }
  for (const merge of plan.shot_merges ?? []) parents.set(merge.child, merge.originals.map(s => s.id))
  const sources = new Map<string, string[]>()
  let groups: { ids: Set<string>; roots: Set<string>; items: Set<string>; kinds: Set<string> }[] = []
  for (const shot of plan.shots ?? []) {
    if (delivered.has(shot.id) || !parents.has(shot.id)) continue
    const roots = new Set<string>()
    const kinds = new Set<string>()
    const pending = new Set([shot.id])
    for (const id of pending) {
      const previous = parents.get(id)
      if (!previous || delivered.has(id)) roots.add(id)
      else {
        kinds.add(previous.length === 1 ? '拆镜' : '合镜')
        previous.forEach(parent => pending.add(parent))
      }
    }
    if (![...roots].some(id => delivered.has(id))) continue
    sources.set(shot.id, [...roots].map(id => delivered.get(id) ?? id))
    const ids = new Set([shot.id])
    const items = new Set(shot.item_ids)
    groups = groups.filter(group => {
      if (![...group.roots].some(id => roots.has(id)) && ![...group.items].some(id => items.has(id))) return true
      group.ids.forEach(id => ids.add(id))
      group.roots.forEach(id => roots.add(id))
      group.items.forEach(id => items.add(id))
      group.kinds.forEach(kind => kinds.add(kind))
      return false
    })
    groups.push({ ids, roots, kinds, items })
  }
  return groups.map(({ ids, roots, kinds }) => ({
    kinds: [...kinds], sources,
    missing: [...roots].some(id => !delivered.has(id)),
    original: [...delivered].filter(([id]) => roots.has(id)),
    current: plan.shots?.filter(s => ids.has(s.id)) ?? [],
  }))
}
