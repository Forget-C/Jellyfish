import type { AdoptedScript, ProductionUse } from '../../../../services/generated'

// 仅出声即使经媒介传来，也不沿用本场形象。未明确方式时保留原有准备入口。
export function visualParticipation(script: AdoptedScript) {
  const items = new Map(script.scenes.flatMap(scene => scene.items.map(item => [item.id, item] as const)))
  return (use: ProductionUse) => {
    if (use.manual_mode) return use.manual_mode !== 'voice'
    const detail = use.item_id && use.participant_id
      ? items.get(use.item_id)?.participation?.[use.participant_id] : undefined
    const modes = use.modes ?? detail?.modes
    return !modes?.length || (!modes.includes('voice') && modes.some(mode => mode !== 'mentioned'))
  }
}
