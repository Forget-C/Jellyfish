import type { CanvasDocument, CanvasSnapshot, ShotDesignCard, ShotSelection } from '../../../services/generated'

export type AssistantReference = { value: string; label: string; members: string[]; file?: string }

/** A shared file does not make a previous run or a different slot current. */
export function isCurrentSelection(choice: ShotSelection, runs?: CanvasSnapshot['runs'], outputs?: CanvasSnapshot['current_outputs']) {
  const run = runs?.find(item => item.id === choice.run_id)
  const node = run?.nodes.find(item => item.card_id === choice.card_id)
  const origin = node?.outputs.find(item => item.file_id === choice.file_id && item.source.position === choice.position)
  return !!node?.result_set_id && !!origin && !!outputs?.[choice.card_id]?.some(output =>
    output.result_set_id === node.result_set_id && output.file_id === choice.file_id &&
    output.source.port_id === origin.source.port_id && output.source.position === choice.position)
}

/** 结果按运行和位置固定。后续生成不改变指向，原结果不可读时选项失效。 */
export function assistantReferences(doc: CanvasDocument, runs: CanvasSnapshot['runs'] | undefined,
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
  // Only expose readable, completed results from this canvas. Keep each position even when files coincide.
  const cards = new Set(doc.cards?.map(card => card.id))
  for (const run of runs ?? []) {
    if (run.canvas_id !== doc.id) continue
    for (const node of run.nodes) {
      const set = node.result_set_id
      if (!set || node.status !== 'succeeded' || !cards.has(node.card_id)) continue
      for (const { source, file_id: file, available, modality } of node.outputs) {
        if (!file || !available || source.canvas_id !== doc.id || source.card_id !== node.card_id ||
          !['image', 'video'].includes(modality)) continue
        const identity = [source.card_id, run.id, set, source.port_id, file]
        add(['result', source.position, ...identity],
          t('结果') + ' ' + (source.position + 1) + ' · ' + identity.join(' · '), [source.card_id], file)
      }
    }
  }
  return options
}
