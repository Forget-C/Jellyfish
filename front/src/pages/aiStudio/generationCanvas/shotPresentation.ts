import type { useUiText } from '../../../uiText'
import type { CanvasDocument, ShotDesignCard } from '../../../services/generated'

/** 交付顺序优先。手动新增镜头按文档相对顺序接续，坐标与层级不参与编号。 */
export function presentationShots(canvas: CanvasDocument) {
  const cards = new Map((canvas.cards ?? []).filter((card): card is ShotDesignCard =>
    card.type === 'direction.shot').map(card => [card.id, card]))
  const ordered = new Set(canvas.storyboard?.shots.map(item => item.card_id))
  for (const id of cards.keys()) ordered.add(id)
  return [...ordered].flatMap(id => cards.get(id) ?? [])
}

export function shotScenes(canvas: CanvasDocument, shot: ShotDesignCard, t: ReturnType<typeof useUiText>) {
  const shotId = shot.shot_id || canvas.storyboard?.shots.find(item => item.card_id === shot.id)?.shot_id
  const basis = canvas.fixed_source?.shot_basis?.[shot.id]
  // 拍摄方案交付的镜头沿用固定场次，跨场镜头在每个相关场次均可勾选。
  return basis
    ? (basis.cross_scenes?.length ? basis.cross_scenes : [{ id: basis.scene.id, scene_number: basis.scene_number }])
      .map(scene => ({ scene_id: scene.id, title: t('第 {{count}} 场', { count: scene.scene_number }) }))
    : canvas.storyboard?.scenes?.filter(item => shotId && item.shot_ids.includes(shotId)) ?? []
}

/** 待答会阻止新一轮请求，优先提示用户去哪里解除。 */
export function suggestionBlocked({ snapshot, commandPending, busy }: {
  snapshot?: { pending_question?: unknown }; commandPending: boolean; busy: boolean
}, t: ReturnType<typeof useUiText>) {
  if (!snapshot) return t('正在加载画布助手')
  if (snapshot.pending_question) return t('请先回画布助手作答')
  if (commandPending) return t('正在提交助手请求')
  if (busy) return t('画布助手正在处理')
}
