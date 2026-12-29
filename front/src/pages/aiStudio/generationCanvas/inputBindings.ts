import { uiText } from '../../../uiText'
import type { CanvasDocument, InputBinding, OutputIdentity, PromptDocument, PromptInstruction, PromptReference, MissingPromptRequirement, PromptText } from '../../../services/generated'
import type { GenerationCard } from './graphRules'

/** 编辑表面可显示来源，但保存的来源权威只在输入绑定中。 */
export type EditorPromptReference = Omit<PromptReference, 'binding_id'> & { binding_id?: string; source: OutputIdentity }
export type EditorPromptInstruction = Omit<PromptInstruction, 'references'> & { references?: EditorPromptReference[] }
export type EditorPromptDocument = { segments?: ((PromptText & { literal?: boolean }) | EditorPromptReference | EditorPromptInstruction | MissingPromptRequirement)[] }
const key = (source: OutputIdentity) => JSON.stringify([source.canvas_id, source.card_id, source.port_id, source.object_id || source.position])
const commandPorts: Record<string, string> = { 首帧参考: 'first_frame', 尾帧参考: 'last_frame', 关键帧参考: 'key_frame', 主体参考: 'subject_image' }

/** Default body input and explicit commands resolve the same receiving purpose. */
export function promptInputPort(card: GenerationCard, source: OutputIdentity, command?: string) {
  const port = command ? commandPorts[command] || source.port_id : source.port_id
  if (card.type === 'model.video' && port === 'video') {
    const adopted = ('input_bindings' in card ? card.input_bindings : undefined)?.find(binding => key(binding.source) === key(source)
      && (binding.input_port === 'base_video' || binding.input_port === 'reference_video'))
    if (adopted) return adopted.input_port
  }
  if (card.type === 'model.video' && 'video_intent' in card && card.video_intent === 'edit') return port === 'video' ? 'base_video' : port === 'image' ? 'reference_image' : port
  if (card.type !== 'model.video') return port
  if (port === 'image') return 'subject_image'
  if (port === 'video' || port === 'subject_image' && source.port_id === 'video') return 'subject_video'
  return port
}


/** 整份对比时展开本画布文字，并保留引用代号与实际来源供核对。 */
export function promptSegmentLabel(document: CanvasDocument, card: { id: string; input_bindings?: InputBinding[] }, part: PromptReference) {
  return promptReferenceLabel(document, card.id, card.input_bindings?.find(binding => binding.id === part.binding_id))
}

export function promptReferenceLabel(document: CanvasDocument, receiver: string, binding?: InputBinding) {
  if (!binding || binding.source.canvas_id !== document.id || binding.input_port !== 'text' || binding.source.port_id !== 'text') return
  const source = document.cards?.find(item => item.id === binding.source.card_id)
  if (source?.type !== 'content.text' || !('text' in source) || !source.text) return
  // 仅静态单输出文字可按接收端顺序确定编号。多结果或重排连线不猜编号。
  const ids = new Set<string>()
  for (const id of document.input_order?.[receiver]?.text ?? []) {
    const edge = document.edges?.find(item => item.id === id)
    if (!edge || edge.order_anchor || edge.result_scope || edge.source_port !== 'text') break
    const card = document.cards?.find(item => item.id === edge.source_card)
    if (card?.type !== 'content.text' || !('text' in card) || !card.text) break
    ids.add(card.id)
    if (card.id === source.id) break
  }
  const token = ids.has(source.id) ? '@文本' + ids.size + ' · ' : ''
  return '〔' + token + binding.id + ' · ' + source.id + ' · ' + source.text + '〕'
}

export function editorPrompt(card: GenerationCard): EditorPromptDocument {
  if (!('prompt' in card)) return { segments: [] }
  const bindings = new Map((card.input_bindings || []).map(binding => [binding.id, binding]))
  const hydrate = (reference: PromptReference): EditorPromptReference => {
    const binding = bindings.get(reference.binding_id || '')!
    return { ...reference, binding_id: binding.id, source: binding.source }
  }
  return { segments: (card.prompt?.segments || []).map(segment => segment.kind === 'reference' ? hydrate(segment)
    : segment.kind === 'instruction' ? { ...segment, parameters: segment.command === '主体参考' ? { ...segment.parameters, name: bindings.get(segment.references?.[0]?.binding_id || '')?.subject_name ?? segment.parameters?.name ?? '' } : segment.parameters, references: segment.references?.map(hydrate) } : segment) }
}

export function withEditorPrompt(card: GenerationCard, prompt: EditorPromptDocument): GenerationCard {
  if (!('prompt' in card)) return card
  const mentioned = new Set((card.prompt?.segments || []).flatMap(segment => segment.kind === 'reference' ? [segment.binding_id]
    : segment.kind === 'instruction' ? (segment.references || []).map(reference => reference.binding_id) : []))
  // 移除本次取消的正文引用，媒体仍可在输入区独立采用。
  const bindings: InputBinding[] = (card.input_bindings || []).filter(binding => !mentioned.has(binding.id) || binding.prompt_owned === false && binding.input_port !== 'text')
    .map(binding => !mentioned.has(binding.id) ? { ...binding, prompt_owned: binding.prompt_owned ?? false } : binding)
  const bind = (reference: EditorPromptReference, command?: string, subject_name?: string): PromptReference => {
    // 正文可以引用已指定用途的同一素材。改动相邻文字时按原绑定身份保留用途与分组。
    if (!command && reference.binding_id) {
      const original = card.input_bindings?.find(value => value.id === reference.binding_id && key(value.source) === key(reference.source))
      if (original) {
        if (!bindings.some(value => value.id === original.id)) bindings.push(original)
        return { id: reference.id, kind: 'reference', binding_id: original.id }
      }
    }
    const input_port = promptInputPort(card, reference.source, command)
    let binding = bindings.find(value => key(value.source) === key(reference.source) && value.input_port === input_port && (value.subject_name || '') === (subject_name || ''))
    if (!binding) {
      const existing = card.input_bindings?.find(value => key(value.source) === key(reference.source) && value.input_port === input_port && (value.subject_name || '') === (subject_name || ''))
      binding = { ...existing, id: existing?.id || crypto.randomUUID(), source: reference.source, input_port, subject_name, prompt_owned: existing?.prompt_owned ?? (!existing || mentioned.has(existing.id)) }
      bindings.push(binding)
    }
    return { id: reference.id, kind: 'reference', binding_id: binding.id }
  }
  const next: PromptDocument = { segments: (prompt.segments || []).map(segment => segment.kind === 'reference' ? bind(segment)
    : segment.kind === 'instruction' ? { ...segment, references: segment.references?.map(reference => bind(reference, segment.command, segment.command === '主体参考' ? String(segment.parameters?.name || '').trim() : undefined)) } : segment.kind === 'missing_requirement' ? segment : { id: segment.id, kind: segment.kind, text: segment.text }) }
  if (card.type === 'model.video') {
    const order = new Map((card.input_bindings || []).map((binding, index) => [binding.id, index]))
    bindings.sort((left, right) => (order.get(left.id) ?? Infinity) - (order.get(right.id) ?? Infinity))
  }
  return { ...card, prompt: next, input_bindings: bindings }
}

/** 取消采用前列出正文和指令依赖；普通编辑不能静默删除引用。 */
export function bindingReferences(card: GenerationCard, id: string) {
  if (!('prompt' in card)) return []
  return (card.prompt?.segments || []).flatMap(segment => segment.kind === 'reference'
    ? segment.binding_id === id ? [{ segmentId: segment.id, referenceId: segment.id, label: uiText("正文引用") }] : []
    : segment.kind === 'instruction' ? (segment.references || []).filter(ref => ref.binding_id === id).map(ref => ({ segmentId: segment.id, referenceId: ref.id, label: uiText("{{command}}指令引用", { command: segment.command }) })) : [])
}

/** 解除没有显式引用的采用，仅移除绑定拥有的配置，保留候选来源。 */
export function withoutInputBinding(card: GenerationCard, id: string): GenerationCard {
  if (!('prompt' in card) || bindingReferences(card, id).length) return card
  return { ...card, input_bindings: card.input_bindings?.filter(binding => binding.id !== id) }
}
