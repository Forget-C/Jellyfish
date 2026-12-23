import type { StoryRelation } from '../../../../../services/generated'

/** Keep each claim distinguishable in graph details and change previews. */
export function relationDetails(edge: StoryRelation) {
  return [edge.kinship_type, edge.share, edge.name, edge.source_role, edge.target_role, edge.role]
}
