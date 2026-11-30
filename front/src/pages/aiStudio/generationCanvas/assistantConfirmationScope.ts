import type { CanvasAssistantEditGroup, CanvasAssistantReadContext, CanvasDocument, GenerationCanvasEdge } from '../../../services/generated'
import type { useUiText } from '../../../uiText'

type ScopeEdge = Pick<GenerationCanvasEdge, 'source_card' | 'target_card'> & Partial<Pick<GenerationCanvasEdge, 'source_port' | 'target_port'>>

export function confirmationGroupScope({ group, context }: { group: Pick<CanvasAssistantEditGroup, 'edits' | 'review_cards'>; context?: CanvasAssistantReadContext | null }, currentEdges: GenerationCanvasEdge[], cardName: (id: string) => string) {
  const affected = new Map(group.review_cards.map(id => [id, cardName(id)]))
  const links = new Map<string, { from: string; to?: string; ports?: string }>()
  const historicalEdges = (context?.edges ?? []) as Partial<GenerationCanvasEdge>[]
  const edges = new Map(historicalEdges.filter((edge): edge is GenerationCanvasEdge =>
    typeof edge.id === 'string' && typeof edge.source_card === 'string' && typeof edge.target_card === 'string')
    .map(edge => [edge.id, edge]))
  for (const edge of currentEdges) edges.set(edge.id, edge)

  function addLink(id: string, edge: ScopeEdge) {
    const from = affected.get(edge.source_card) ?? cardName(edge.source_card)
    const to = affected.get(edge.target_card) ?? cardName(edge.target_card)
    affected.set(edge.source_card, from)
    affected.set(edge.target_card, to)
    const ports = edge.source_port && edge.target_port ? edge.source_port + ' → ' + edge.target_port : undefined
    links.set(id, { from, to, ports })
  }

  for (const { card_id, target, before } of group.edits) {
    if (!affected.has(card_id)) affected.set(card_id, cardName(card_id))
    if ('source_card' in target) addLink(target.connection_id, target)
    else if ('reference_card_id' in target) {
      affected.set(target.reference_card_id, '图片内容卡')
      addLink(target.edge_id, { source_card: target.reference_card_id, source_port: 'image', target_card: card_id, target_port: 'first_frame' })
    } else if ('use' in target) addLink(target.identity, target.use)
    else if ('movement_card_id' in target) {
      affected.set(target.movement_card_id, cardName(target.movement_card_id))
      if (target.copy_card_id) affected.set(target.copy_card_id, '运镜卡')
      const edge = edges.get(target.connection_id)
      if (edge) addLink(edge.id, edge)
    } else if ('edge_id' in target) {
      const edge = edges.get(target.edge_id)
      if (edge) addLink(edge.id, edge)
      else links.set(target.edge_id, { from: before || '断开连线' })
    } else if (target.kind === 'delete_card') {
      for (const edge of edges.values()) {
        if (edge.source_card === card_id || edge.target_card === card_id) addLink(edge.id, edge)
      }
    }
  }
  return { affected, links }
}

export function confirmationScopeSummary(groups: Parameters<typeof confirmationGroupScope>[0][], currentCard: string,
  document: CanvasDocument, uiText: ReturnType<typeof useUiText>, generationCount = 0) {
  const scopes = groups.map(group => confirmationGroupScope(group, document.edges ?? [], id => id))
  const related = new Set(scopes.flatMap(scope => [...scope.affected.keys()]))
  const edits = groups.flatMap(({ group }) => group.edits)
  for (const { card_id, target } of edits) {
    if (target.kind !== 'release_binding' || !('binding_id' in target)) continue
    const card = document.cards?.find(item => item.id === card_id)
    const binding = card && 'input_bindings' in card ? card.input_bindings?.find(item => item.id === target.binding_id) : undefined
    if (binding && (!binding.source.canvas_id || binding.source.canvas_id === document.id)) related.add(binding.source.card_id)
  }
  related.delete(currentCard)
  const targets = edits.map(edit => edit.target.kind)
  return [
    related.size ? uiText('本卡及 {{count}} 张关联卡', { count: related.size }) : uiText('本卡'),
    targets.includes('delete_card') && uiText('包含删除卡片'),
    (targets.includes('disconnect_cards')
      || (targets.includes('delete_card') && scopes.some(scope => scope.links.size))) && uiText('包含断开连线'),
    targets.includes('release_binding') && uiText('包含取消素材采用'),
    generationCount > 0 && uiText('提交生成 {{count}} 次', { count: generationCount }),
  ].filter(Boolean).join(' · ')
}
