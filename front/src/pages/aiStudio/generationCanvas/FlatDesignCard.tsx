import { presentationShots } from './shotPresentation'
import { useUiText } from '../../../uiText'
import { isDesignFieldConfigured } from './designFieldConfiguration'
import type { CanvasDocument, CanvasResolvedOutput } from '../../../services/generated'
import type { FlatDesignCard } from './designFieldReferences'
import { designFieldEntries } from './designFieldReferences'
import { useGraphRules } from './CanvasCatalogContext'
import { DesignCardBody } from './VisualDesignCard'
import type { DesignSummaryRow } from './VisualDesignCard'
import type { DesignCardSizing } from './cardGeometry'
import { sourceKey } from './promptRules'
import { designSummarySourceLabel } from './designSummarySource'

const states: Record<string, string> = { not_applicable: '不适用', absent: '明确没有', undecided: '待确定', fact: '事实', proposal: '提议' }

/** Summaries show authored configuration, including retained references, independently of generation readiness. */
export function FlatDesignCardBody({ card, document, outputs, sizing }: { card: FlatDesignCard; document: CanvasDocument; outputs?: Record<string, CanvasResolvedOutput[]>; sizing?: DesignCardSizing }) {
  const uiText = useUiText()
  const { cardDefinitions, portLabels } = useGraphRules()
  const definition = cardDefinitions[card.type!], title = definition.title.replace(/卡$/, '')
  const sourceName = designSummarySourceLabel(document, card.id, cardDefinitions, outputs)
  const values = new Map(designFieldEntries(card))
  const rows: (DesignSummaryRow & { id: string })[] = definition.fields.flatMap(({ id, label, default_value }) => {
    const field = values.get(id)
    if (!field) return []
    const text = field.document ? field.document.segments?.map(part => part.kind === 'text' ? part.text : `@${sourceName(part.source)}`).join('')?.trim() : field.text?.trim()
    if (!isDesignFieldConfigured(field, default_value)) return []
    if (field.authorship === 'user') return [{ id, label, text: text || '' }]
    return [{ id, label, text: field.state === 'empty' ? '未填写（保留内容）' : [states[field.state || ''], text || field.source_locator].filter(Boolean).join('：') }]
  })
  const kind = card.type!.split('.')[1]
  const relations = ('input_bindings' in card && card.input_bindings || []).map(binding => ({ source: sourceKey(binding.source), id: binding.input_port, label: portLabels[binding.input_port] || uiText("关联关系"), text: sourceName(binding.source) }))
  rows.push(...relations)
  if (card.source_locator?.trim()) rows.push({ id: 'source', label: uiText('卡片原始来源'), text: card.source_locator.trim() })
  const board = document.storyboard
  const shots = board?.shots || []
  const shot = shots.find(item => item.card_id === card.id)
  const number = presentationShots(document).findIndex(item => item.id === card.id) + 1
  const scenes = board?.scenes?.filter(scene => shot && scene.shot_ids.includes(shot.shot_id)) || []
  // 分镜索引只保留交付来源，当前关系按身份汇总，同名对象仍各自展示。
  const participants = new Map(relations.filter(item => item.id === 'participant').map(item => [item.source, item.text]))
  for (const item of card.participants || []) {
    if (item.binding_id) {
      const source = card.input_bindings?.find(binding => binding.id === item.binding_id)?.source
      if (source) participants.delete(sourceKey(source))
    }
    participants.set('person:' + item.participant_id, [item.identity, item.look].filter(Boolean).join(' · ') || uiText('待定'))
  }
  const models = new Set((card.productions || []).map(item => item.model_card_id))
  const production = [...models].some(id => !document.cards?.some(item => item.id === id))
    ? uiText('待核对') : models.size ? uiText('已关联') + ' ' + models.size : card.production_positions?.length ? uiText('已安排') + ' ' + card.production_positions.length : uiText('未安排')
  const basis = document.fixed_source?.shot_basis?.[card.id]
  const metadata = [
    { label: uiText('镜号'), text: [number, basis?.shot.original_number].filter(Boolean).join(' · ') },
    ...(!basis || models.size || card.production_positions?.length ? [{ label: uiText('镜头制作'), text: production }] : []),
    ...(basis ? [{ label: uiText('场次'), text: basis.cross_scenes?.map(row =>
      uiText('第 {{count}} 场', { count: row.scene_number })).join('、') || [uiText('第 {{count}} 场', { count: basis.scene_number }),
      basis.scene.location || basis.scene.title || basis.scene.heading].filter(Boolean).join(' · ') }] : []),
    ...(basis?.designs.some(d => d.status === 'exception') ? [{ label: uiText('交付依据'), text: uiText('已确认例外') }] : []),
    ...(scenes.length ? [{ label: uiText('场次'), text: scenes.map(scene => scene.title).join('、') }] : []),
  ]
  const priorities = ['visible_result', 'sound', 'estimated_duration', 'narrative_role']
  const summary = priorities.flatMap(id => {
    const row = rows.find(candidate => candidate.id === id && candidate.text)
    return row ? [{ ...row, lines: rows.length <= 2 ? 2 : 1 }] : []
  })
  if (participants.size) summary.unshift({ id: 'participant', label: uiText('参与对象'), text: [...participants.values()].join('、'), lines: 1 })
  const auxiliary = rows.find(row => row.text)
  if (!summary.length && auxiliary) summary.push({ ...auxiliary, lines: 1 })
  return <DesignCardBody kind={kind} title={title} wrapMetadata={!!basis} metadata={metadata} rows={summary} summaryOnly sizing={sizing} />
}
