import type { CanvasDocument, CanvasSnapshot, ShotDesignCard } from '../../../services/generated'

export type AssistantReference = { value: string; label: string; members: string[]; file?: string }

/** 选项按稳定身份匹配。名称和序号仅作展示，制作归属与结果替换后旧选项失效。 */
export function assistantReferences(doc: CanvasDocument, outputs: CanvasSnapshot['current_outputs'] | undefined,
  t: (text: string) => string) {
  const options: AssistantReference[] = []
  const add = (keys: (string | number)[], label: string, members: string[], file?: string) => {
    if (members.length) options.push({ value: 'pin:' + JSON.stringify([keys, members]), label, members, file })
  }
  const scenes = new Map<string, { number: number; members: string[] }>()
  const shots = (doc.cards ?? []).filter((card): card is ShotDesignCard => card.type === 'direction.shot')
  for (const card of shots) {
    const title = doc.display_titles?.['card:' + card.id] || card.name || t('镜头')
    for (const [index, plan] of [card, ...(card.alternatives ?? [])].entries()) {
      const planId = 'alternative_id' in plan ? plan.alternative_id : ''
      const name = title + ' · ' + (index ? t('备选拍法') + ' ' + index : t('原拍法'))
      const members: string[] = []
      let segment = 0
      for (const position of plan.production_positions ?? []) {
        if (position.purpose === 'segment') segment++
        for (const production of card.productions ?? []) {
          if (production.position_id !== position.position_id) continue
          members.push(production.model_card_id)
          if (position.purpose === 'segment') {
            add(['segment', card.id, planId, position.position_id],
              name + ' · ' + t('片段') + ' ' + segment + ' · ' + production.model_card_id, [production.model_card_id])
          }
        }
      }
      add(['plan', card.id, planId], name + ' · ' + card.id, members)
    }
    const basis = doc.fixed_source?.shot_basis?.[card.id]
    if (basis && basis.shot.id === card.shot_id) {
      for (const scene of basis.cross_scenes?.length ? basis.cross_scenes : [{ ...basis.scene, scene_number: basis.scene_number }]) {
        const entry = scenes.get(scene.id) ?? { number: scene.scene_number, members: [] }
        entry.members.push(card.id)
        scenes.set(scene.id, entry)
      }
    }
  }
  for (const [id, { number, members }] of scenes) {
    add(['scene', id], t('第') + ' ' + number + ' ' + t('场') + ' · ' + id, members.sort())
  }
  for (const scene of doc.storyboard?.scenes ?? []) {
    add(['sceneCard', scene.scene_id], t('场次') + ' · ' + scene.title + ' · ' + scene.scene_id, [scene.card_id])
  }
  for (const items of Object.values(outputs ?? {})) {
    for (const { source, result_set_id: set, file_id: file, available, modality } of items) {
      if (!set || !file || !available || source.canvas_id !== doc.id || !['image', 'video'].includes(modality)) continue
      add(['result', set, source.port_id, source.position, file],
        t('结果') + ' ' + (source.position + 1) + ' · ' + source.card_id + ' · ' + set + ' · ' + file, [source.card_id], file)
    }
  }
  return options
}
