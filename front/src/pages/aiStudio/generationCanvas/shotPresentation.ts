import type { CanvasDocument, ShotDesignCard } from '../../../services/generated'

/** 交付顺序优先。手动新增镜头按文档相对顺序接续，坐标与层级不参与编号。 */
export function presentationShots(canvas: CanvasDocument) {
  const cards = new Map((canvas.cards ?? []).filter((card): card is ShotDesignCard =>
    card.type === 'direction.shot').map(card => [card.id, card]))
  const ordered = new Set(canvas.storyboard?.shots.map(item => item.card_id))
  for (const id of cards.keys()) ordered.add(id)
  return [...ordered].flatMap(id => cards.get(id) ?? [])
}
