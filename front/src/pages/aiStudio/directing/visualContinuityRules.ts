import { uiText } from '../../../uiText'
import type { CanvasVideoFrameRequest, CanvasCatalog, CanvasContinuitySuspension, CanvasDocument, CanvasModelCapability, CanvasRunRead, ImageContentCard, PromptInstruction, PromptReference, ShotDesignCard, VideoModelCard } from '../../../services/generated'
import type { GenerationCard } from '../generationCanvas/graphRules'
import { createGraphRules } from '../generationCanvas/graphRules'
import { bindingReferences } from '../generationCanvas/inputBindings'
import { createCanvasOperations } from '../generationCanvas/canvasOperations'
import type { CanvasSourceItem } from '../generationCanvas/CanvasSourcePopover'
type VideoFrameSource = Omit<CanvasVideoFrameRequest, 'request_id' | 'at_ms' | 'boundary'>

export const continuityPorts = {
  first_frame: '首帧', last_frame: '尾帧', key_frame: '关键帧', subject_image: '主体参考图',
} as const
export type ContinuityPort = keyof typeof continuityPorts

export function productionShot(document: CanvasDocument, cardId: string) {
  return document.cards?.find((card): card is ShotDesignCard => card.type === 'direction.shot' && 'productions' in card &&
    !!card.productions?.some(item => item.model_card_id === cardId))
}

export function storyboardShotIndex(document: CanvasDocument, cardId: string) {
  const owner = productionShot(document, cardId)
  return document.storyboard?.shots.findIndex(shot => shot.card_id === owner?.id) ?? -1
}

/** 分镜计划只确定是否需要承接，前段取自当前制作顺序。 */
export function plannedTailPredecessor(document: CanvasDocument, targetId: string) {
  if (!document.storyboard?.shots.some(shot => shot.segments?.some((segment, index) =>
    index > 0 && segment.model_card_id === targetId && segment.mode === 'first_frame'))) return undefined
  const segments = productionShot(document, targetId)?.productions?.filter(item => item.role === 'segment') ?? []
  const index = segments.findIndex(item => item.model_card_id === targetId)
  return segments[index - 1]?.model_card_id
}

function allowedContinuitySource(document: CanvasDocument, sourceId: string, targetId: string) {
  const precedingSegment = plannedTailPredecessor(document, targetId)
  if (precedingSegment) return sourceId === precedingSegment
  const source = storyboardShotIndex(document, sourceId)
  return source >= 0 && source < storyboardShotIndex(document, targetId)
}

/** 按前序镜头距离及最新成功运行排列固定成果。 */
export function continuityResults(document: CanvasDocument, targetId: string, runs: CanvasRunRead[]) {
  const target = storyboardShotIndex(document, targetId)
  const precedingSegment = plannedTailPredecessor(document, targetId)
  return runs.slice().reverse().flatMap(run => run.nodes.flatMap(node => {
    const index = storyboardShotIndex(document, node.card_id)
    if ((!precedingSegment && index < 0) || !allowedContinuitySource(document, node.card_id, targetId) || node.status !== 'succeeded' || !node.result_set_id ||
      !document.cards?.some(card => card.id === node.card_id && card.type === 'model.video')) return []
    const shotCard = productionShot(document, node.card_id)
    const name = shotCard && 'name' in shotCard && shotCard.name || `镜头 ${index + 1}`
    const shotName = precedingSegment ? uiText("{{name}} · 片段 {{value2}}", { name,
      value2: (shotCard?.productions?.filter(item => item.role === 'segment').findIndex(segment => segment.model_card_id === node.card_id) ?? -1) + 1 }) : name
    return node.outputs.flatMap((output, position) => output.modality === 'video' && output.file_id && output.available !== false ? [{
      id: `${node.id}:${position}`, resultSetId: node.result_set_id, index, recommended: !precedingSegment && index === target - 1,
      label: uiText("{{shotName}} · 运行 {{value2}} · 成果 {{value3}}", { shotName, value2: run.id.slice(0, 8), value3: position + 1 }),
      source: { source_card_id: node.card_id, source_file_id: output.file_id,
        result: { run_id: run.id, node_id: node.id, position } } satisfies VideoFrameSource,
    }] : [])
  })).sort((left, right) => right.index - left.index)
}

export function plannedTailStatus(document: CanvasDocument, targetId: string, runs: CanvasRunRead[]) {
  const predecessor = plannedTailPredecessor(document, targetId)
  const adopted = activeVisualContinuity(document, targetId)
  if (adopted?.stale) return { state: 'review', label: uiText("承接待复核") }
  if (!predecessor) return undefined
  const card = document.cards?.find(item => item.id === targetId)
  if (!adopted && card?.type === 'model.video' && 'input_bindings' in card && card.input_bindings?.some(item => item.input_port === 'first_frame')) return undefined
  if (adopted?.binding.input_port === 'first_frame' && adopted.origin.source_card_id === predecessor && adopted.origin.boundary === 'end')
    return { state: 'adopted', label: uiText("已采用前一片段末帧") }
  return continuityResults(document, targetId, runs).length ? { state: 'waiting', label: uiText("待采用前一片段末帧") }
    : { state: 'planned', label: uiText("计划采用前一片段末帧") }
}

export function activeVisualContinuity(document: CanvasDocument, targetId: string) {
  const record = document.storyboard?.visual_continuity?.[targetId]
  const card = document.cards?.find(item => item.id === targetId)
  const binding = record && card?.type === 'model.video' && 'input_bindings' in card
    ? card.input_bindings?.find(item => item.id === record.binding_id) : undefined
  const frame = binding && document.cards?.find(item => item.id === binding.source.card_id)
  return binding && frame && 'frame_origin' in frame && frame.frame_origin
    ? { record, binding, stale: !allowedContinuitySource(document, frame.frame_origin.source_card_id, targetId), frame: frame as ImageContentCard, origin: frame.frame_origin } : undefined
}

type ContinuityResult = ReturnType<typeof continuityResults>[number]
type AdoptedOrigin = NonNullable<ReturnType<typeof activeVisualContinuity>>['origin']

export function isAdoptedContinuityResult(result: ContinuityResult, origin: AdoptedOrigin) {
  return result.resultSetId === origin.result_set_id && result.source.result?.position === origin.result?.position
    && result.source.source_file_id === origin.source_file_id
}

/** 只比较原来源卡的最新可用成功成果，文件相同不代表同一次生成。 */
export function newContinuityResult(results: ContinuityResult[], origin: AdoptedOrigin, runs: CanvasRunRead[]) {
  const index = runs.findIndex(run => run.id === origin.result?.run_id)
  if (index < 0) return undefined
  const laterRuns = new Set(runs.slice(index + 1).map(run => run.id))
  return results.find(item => item.source.source_card_id === origin.source_card_id && item.resultSetId !== origin.result_set_id
    && !!item.source.result && laterRuns.has(item.source.result.run_id))
}

export function visualContinuitySources(card: GenerationCard, document: CanvasDocument): CanvasSourceItem[] {
  const adopted = activeVisualContinuity(document, card.id)
  if (!adopted) return []
  const { origin } = adopted
  const missing = !document.cards?.some(item => item.id === origin.source_card_id)
  return [{ source: { card_id: origin.source_card_id }, label: uiText("来源视频"), fileId: origin.source_file_id, position: `${(origin.at_ms / 1000).toFixed(3)} 秒`,
    missing, issue: missing ? '来源卡片已删除或不可用' : undefined }]
}

const isSubjectInput = (item: { input_port: string }) => ['subject_image', 'subject_video'].includes(item.input_port)

/** 保留主体采用和受影响的结构化片段，普通正文、其他采用及素材关系继续使用。 */
export function planSubjectSuspension(model: VideoModelCard) {
  const bindings = model.input_bindings || [], uses = model.design_media_uses || [], segments = model.prompt?.segments || []
  const suspension: CanvasContinuitySuspension = {
    model_id: model.model_id || '',
    input_bindings: Object.fromEntries(bindings.flatMap((item, index) => isSubjectInput(item) ? [[index, item]] : [])),
    design_media_uses: Object.fromEntries(uses.flatMap((item, index) => isSubjectInput(item) ? [[index, item]] : [])),
    prompt_segments: {},
    prompt_order: segments.map(segment => segment.id),
  }
  const pausedBindings = Object.values(suspension.input_bindings || {})
  if (!pausedBindings.length && !Object.values(suspension.design_media_uses || {}).length) return undefined
  const ids = new Set(pausedBindings.map(binding => binding.id))
  const changes: Record<number, PromptReference | PromptInstruction> = {}
  const retained = segments.flatMap((segment, index) => {
    if (segment.kind === 'reference' && segment.binding_id && ids.has(segment.binding_id)) {
      changes[index] = segment
      return []
    }
    if (segment.kind === 'instruction') {
      const refs = (segment.references || []).filter(ref => !ref.binding_id || !ids.has(ref.binding_id))
      if (refs.length !== (segment.references || []).length) {
        changes[index] = segment
        return refs.length ? [{ ...segment, references: refs }] : []
      }
    }
    return [segment]
  })
  suspension.prompt_segments = changes
  return { suspension, card: { ...model, input_bindings: bindings.filter(item => !isSubjectInput(item)),
    design_media_uses: uses.filter(item => !isSubjectInput(item)), prompt: { segments: retained } } }
}

export function subjectSuspensionLabels(document: CanvasDocument, card: VideoModelCard, plan: CanvasContinuitySuspension) {
  return [...Object.values(plan.input_bindings || {}), ...Object.values(plan.design_media_uses || {})].map(item => {
    const source = document.cards?.find(candidate => candidate.id === item.source.card_id)
    const label = source && 'name' in source && source.name || uiText("来源卡片 {{value1}}", { value1: item.source.card_id.slice(0, 8) })
    const referenceLabels = Array.from(new Set(bindingReferences(card, item.id).map(ref => ref.label)))
    const purpose = item.input_port === 'subject_video' ? '主体视频' : '主体图片'
    return [item.subject_name || '未命名主体', purpose, label, ...referenceLabels].join(' · ')
  })
}

/** 仅用真实图片及实际用途构建一次可保存变更，不调用运行或写入历史视频。 */
export function applyVisualContinuity(document: CanvasDocument, catalog: CanvasCatalog, capability: CanvasModelCapability,
  targetId: string, frame: ImageContentCard, port: ContinuityPort, subjectName: string, bindingId: string, suspension?: CanvasContinuitySuspension) {
  const target = document.cards?.find(card => card.id === targetId) as VideoModelCard | undefined
  const origin = frame.frame_origin
  if (!document.storyboard || target?.type !== 'model.video' || target.model_id !== capability.model_id ||
    !origin || !allowedContinuitySource(document, origin.source_card_id, targetId) ||
    (plannedTailPredecessor(document, targetId) && (origin.boundary !== 'end' || port !== 'first_frame')))
    throw new Error(uiText("当前镜头或模型已变化，请重新选择来源"))
  const existing = activeVisualContinuity(document, targetId)
  if (existing && (existing.binding.input_port !== port || suspension)) throw new Error(uiText("重新采用时须保留当前参考用途"))
  const previous = document.storyboard.visual_continuity?.[targetId]
  if (suspension && previous?.suspended && !previous.restored)
    throw new Error(uiText("请先核对当前已停用的主体参考"))
  const plan = suspension ? planSubjectSuspension(target) : undefined
  if (suspension && (!plan || JSON.stringify(suspension) !== JSON.stringify(plan.suspension)))
    throw new Error(uiText("主体参考已变化，请重新核对后确认切换"))
  const next = plan?.card ?? target
  const rules = createGraphRules(catalog)
  const operations = createCanvasOperations(rules)
  const withFrame = { ...document, cards: [...(document.cards || []), frame] }
  const sourceFrame = { canvas_id: document.id, card_id: frame.id, port_id: 'image', position: 0 }
  const bindings = next.input_bindings || []
  const inputs = existing
    ? bindings.map(binding => binding.id === existing.binding.id ? { ...binding, source: sourceFrame } : binding)
    : [...bindings, { id: bindingId, source: sourceFrame, input_port: port,
      subject_name: port === 'subject_image' ? subjectName : null, prompt_owned: false }]
  const result = operations.update(withFrame, { ...next, input_bindings: inputs }, capability)
  if (!result.document) throw new Error(result.reason)
  const uses = [...inputs, ...(next.design_media_uses || [])]
  const previousCandidates = (result.document.edges || []).filter(edge => edge.target_card === targetId
    && edge.source_card === existing?.frame.id && !uses.some(use => use.input_port === edge.target_port
      && use.source.card_id === edge.source_card && use.source.port_id === edge.source_port))
  const updated = previousCandidates.reduce((current, edge) => rules.disconnect(current, edge.id), result.document)
  return { ...updated, storyboard: { ...document.storyboard, visual_continuity: {
    ...document.storyboard.visual_continuity, [targetId]: {
      ...(suspension ? { suspended: suspension } : previous),
      binding_id: existing?.binding.id ?? bindingId,
    },
  } } }
}
