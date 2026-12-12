import type { CanvasDocument, CanvasResolvedOutput, InputBinding } from '../../../services/generated'
import type { GenerationCard } from './graphRules'
import { sourceKey } from './promptRules'

/** Only connected business ports or retained bindings offer adoption; text references are separate. */
export function candidateRelationPorts(card: GenerationCard, document: CanvasDocument, item: CanvasResolvedOutput) {
  if (card.type !== 'direction.shot') return []
  const eligible = (port: string) => port === 'participant' && item.payload?.kind === 'object_reference'
    && 'category' in item.payload && ['character', 'prop', 'costume'].includes(item.payload.category)
  const connected = (document.edges || []).filter(edge => edge.target_card === card.id && edge.source_card === item.source.card_id && edge.source_port === item.source.port_id).map(edge => edge.target_port).filter(eligible)
  const retained = ('input_bindings' in card ? card.input_bindings || [] : []).filter(binding => sourceKey(binding.source) === sourceKey(item.source)).map(binding => binding.input_port)
  return [...new Set([...connected, ...retained])].filter(port => port === 'participant')
}

/** Replace a single role atomically; removing a role never edits edges or field references. */
export function withDesignRelation(card: GenerationCard, item: CanvasResolvedOutput, port: string, single: boolean): GenerationCard {
  const bindings = 'input_bindings' in card ? card.input_bindings || [] : []
  const existing = bindings.find(binding => binding.input_port === port && sourceKey(binding.source) === sourceKey(item.source))
  const next: InputBinding[] = existing ? bindings.filter(binding => binding.id !== existing.id)
    : [...bindings.filter(binding => !single || binding.input_port !== port), { id: crypto.randomUUID(), input_port: port, source: item.source }]
  return { ...card, input_bindings: next } as GenerationCard
}
