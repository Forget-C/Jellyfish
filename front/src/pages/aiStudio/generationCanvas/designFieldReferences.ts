import type { AcceptanceCriterionCard, ShotDesignCard, ReferenceDesignField, DesignFieldReference } from '../../../services/generated'
import type { GenerationCard } from './graphRules'

export type FlatDesignCard = ShotDesignCard | AcceptanceCriterionCard
export const isReferenceDesign = (card: GenerationCard): card is FlatDesignCard => card.type === 'direction.shot' || card.type === 'direction.criterion'
export function designFieldEntries(card: GenerationCard): [string, ReferenceDesignField][] {
  if (!isReferenceDesign(card)) return []
  return Object.entries(card).filter((entry): entry is [string, ReferenceDesignField] => !!entry[1] && typeof entry[1] === 'object' && !Array.isArray(entry[1]) && 'state' in entry[1])
}
export const designReferences = (card: GenerationCard, effective = false) => designFieldEntries(card).flatMap(([field, value]) => effective && ['empty', 'not_applicable'].includes(value.state || 'empty') ? [] : (value.document?.segments || []).filter((segment): segment is DesignFieldReference => segment.kind === 'reference').map(reference => ({ field, reference })))
