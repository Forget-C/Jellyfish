import type { CanvasDocument, ShotDesignCard, CanvasProductionPosition } from '../../../services/generated'

function supplied(shot: ShotDesignCard) {
  const ids = new Set(shot.productions?.map(item => item.position_id))
  for (const plan of [shot, ...(shot.alternatives ?? [])]) {
    for (const position of plan.production_positions ?? []) {
      if (position.external_sources?.length) ids.add(position.position_id)
    }
  }
  return ids
}

/** 只记录最后一个来源消失的稳定位置。保留其他尝试，重连后解除限制。 */
export function rememberDetached(before: CanvasDocument, next: CanvasDocument): CanvasDocument {
  const old = new Map(before.cards?.map(card => [card.id, card]))
  const cards = next.cards?.map(card => {
    if (card.type !== 'direction.shot' || !('productions' in card || 'production_positions' in card || 'alternatives' in card)) return card
    const previous = old.get(card.id)
    if (!previous || previous === card || previous.type !== 'direction.shot') return card
    const had = supplied(previous as ShotDesignCard)
    const has = supplied(card)
    const mark = (position: CanvasProductionPosition) => {
      if (has.has(position.position_id)) return position.manual_rebuild ? { ...position, manual_rebuild: undefined } : position
      return had.has(position.position_id) ? { ...position, manual_rebuild: true } : position
    }
    return { ...card, production_positions: card.production_positions?.map(mark),
      alternatives: card.alternatives?.map(plan => ({ ...plan, production_positions: plan.production_positions?.map(mark) })) }
  })
  return { ...next, cards }
}
