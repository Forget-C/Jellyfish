import { useUiText } from '../../../uiText'
import { designPhaseLabel } from './designScope'
import { isDesignFieldConfigured } from './designFieldConfiguration'
import type { CanvasDocument, CanvasResolvedOutput } from '../../../services/generated'
import type { FlatDesignCard } from './designFieldReferences'
import { designFieldEntries } from './designFieldReferences'
import { useGraphRules } from './CanvasCatalogContext'
import { DesignCardBody } from './VisualDesignCard'
import type { DesignSummaryRow } from './VisualDesignCard'
import type { DesignCardSizing } from './cardGeometry'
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
  const emptyHint = card.type === 'direction.shot' ? uiText("填写叙事作用和可见结果") : uiText("填写验收要求")
  const relations = ('input_bindings' in card && card.input_bindings || []).map(binding => ({ id: binding.input_port, label: portLabels[binding.input_port] || uiText("关联关系"), text: sourceName(binding.source) }))
  const scope = [
    { id: 'scope', label: uiText("内容适用范围"), text: card.scope?.description?.trim() },
    { id: 'phase', label: uiText("制作阶段"), text: card.scope?.phase && designPhaseLabel(card.scope.phase) },
    { id: 'condition', label: uiText("适用条件"), text: card.scope?.condition?.trim() },
    { id: 'source', label: uiText("卡片原始来源"), text: card.source_locator?.trim() },
  ].flatMap(row => row.text ? [{ ...row, text: row.text }] : [])

  rows.push(...relations, ...scope)
  const priorities = card.type === 'direction.shot' ? ['visible_result', 'narrative_role', 'estimated_duration'] : ['scope', 'condition']
  const summary = priorities.flatMap(id => {
    const row = rows.find(candidate => candidate.id === id && candidate.text)
    return row ? [{ ...row, lines: 2 }] : []
  })
  if (card.type === 'direction.criterion') {
    const items = card.acceptance_requirements || []
    const active = items.filter(item => item.enabled !== false && item.content.trim())
    const empty = items.length && items.every(item => item.enabled === false) ? uiText('全部停用') : uiText('尚未填写')
    summary.unshift({ id: 'requirements', label: uiText('启用 {{count}} 条', { count: active.length }),
      text: active.map(item => item.content).join('、') || empty, lines: 4 })
  }
  const auxiliary = rows.find(row => row.text)
  if (!summary.length && auxiliary) summary.push({ ...auxiliary, lines: 2 })
  return <DesignCardBody kind={kind} title={title} rows={summary.slice(0, 3)} summaryOnly emptyHint={emptyHint} sizing={sizing} />
}
