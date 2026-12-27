import { uiText } from '../../../uiText'
import { designReferences } from './designFieldReferences'
import type { CanvasDocument, OutputIdentity } from '../../../services/generated'
import type { GenerationCard, createGraphRules } from './graphRules'
import { editorPrompt } from './inputBindings'
import type { EditorPromptDocument as PromptDocument, EditorPromptReference as PromptReference } from './inputBindings'
export type Candidate = { source: OutputIdentity; token: string; displayLabel?: string; available: boolean; name?: string; fileId?: string | null; adopted?: boolean; disabledReason?: string; inputPorts?: string[] }
export const sourceKey = (source: OutputIdentity) => JSON.stringify([source.canvas_id, source.card_id, source.port_id, source.object_id || source.position])
export const referencesIn = (prompt?: PromptDocument): PromptReference[] => (prompt?.segments || []).flatMap(segment => segment.kind === 'reference' ? [segment] : segment.kind === 'instruction' ? segment.references || [] : [])
export function referenceIssue(document: CanvasDocument, _receiver: GenerationCard, source: OutputIdentity, candidates: Candidate[] = []) {
  if (source.canvas_id !== document.id) return '来源属于其他画布'
  const item = candidates.find(candidate => sourceKey(candidate.source) === sourceKey(source))
  return !item ? '来源未连接' : !item.available ? item.disabledReason || '来源输出缺失' : ''
}
export type ConnectionBlocker = { message: string; cardId: string; segmentId: string; referenceId: string; requirementId?: string }
/** 收集保留消费者的依赖；未提供断线策略时，所有实际采用均受保护。 */
export function referenceProtection(document: CanvasDocument, disconnectPolicy: ReturnType<typeof createGraphRules>['connectionPolicy'] | undefined, sourceCard: string, receiverId?: string, removedConsumers: string[] = [], result?: Pick<OutputIdentity, 'port_id' | 'position'>) {
  const blockers: ConnectionBlocker[] = []
  const add = (cardId: string, id: string, message: string, segmentId = id) => {
    if (!blockers.some(item => item.cardId === cardId && item.referenceId === id)) blockers.push({ cardId, segmentId, referenceId: id, message })
  }
  const matches = (source: OutputIdentity | null | undefined) => source?.canvas_id === document.id
    && source.card_id === sourceCard && (!result || source.port_id === result.port_id && source.position === result.position)
  for (const card of document.cards || []) {
    if (removedConsumers.includes(card.id) || receiverId && card.id !== receiverId) continue
    if ('participants' in card) for (const person of card.participants || []) {
      if (!receiverId && person.references?.some(ref => ref.card_id === sourceCard)) {
        add(card.id, person.participant_id, uiText('请先移除镜头参与者的图片参考'))
      }
      if (person.binding_id && card.input_bindings?.some(binding => binding.id === person.binding_id && matches(binding.source))) {
        add(card.id, person.participant_id, uiText('请先解除镜头参与者的对象关联'))
      }
    }
    if (card.type === 'review.check' && 'acceptance_requirements' in card) {
      for (const item of card.acceptance_requirements || []) for (const part of item.document?.segments || []) {
        if (part.kind === 'reference' && matches(part.source)) blockers.push({
          cardId: card.id, requirementId: item.id, segmentId: part.id, referenceId: part.id,
          message: uiText('请先替换或移除验收要求中的引用'),
        })
      }
    }
    for (const { reference, field } of designReferences(card)) if (matches(reference.source)) add(card.id, reference.id, `请先清理 ${card.id} 的参数引用 ${field}`)
    if ('name_binding' in card && matches(card.name_binding)) add(card.id, 'name', '请先取消已采用的名称关联')
    if ('image_binding' in card && matches(card.image_binding?.source)) add(card.id, 'image', '请先取消或替换已采用主图来源')
    for (const binding of 'input_bindings' in card ? card.input_bindings || [] : []) {
      if (!matches(binding.source)) continue
      const refs = referencesIn(editorPrompt(card)).filter(reference => reference.binding_id === binding.id)
      const rule = disconnectPolicy?.(document, { id: '', source_card: sourceCard, source_port: binding.source.port_id, target_card: card.id, target_port: binding.input_port })
      if (!refs.length && rule?.disconnect === 'release') continue
      if (refs.length) for (const ref of refs) add(card.id, ref.id, `请先清理 ${card.id} 的引用 ${ref.id}`)
      else add(card.id, binding.id, '请先清理 ' + card.id + ' 的实际输入绑定 ' + binding.id)
    }
  }
  return blockers.length ? { ...blockers[0], message: blockers.map(item => item.message).join('；'), blockers } : undefined
}
