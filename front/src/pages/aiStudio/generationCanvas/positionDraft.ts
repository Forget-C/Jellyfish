import { promptReferenceLabel } from './inputBindings'
import type { CanvasDocument, ImageModelCard, VideoModelCard } from '../../../services/generated'
import { draftDesignPrompt } from '../designPrompt'
import { arrangedPositions } from './ShotPositions'

/** 制作归属仅用来定位。跨范围设计和引用无法可靠拆分时，保留原卡让用户核对。 */
export function positionDraft(document: CanvasDocument, card: ImageModelCard | VideoModelCard, seconds?: number | null) {
  if (card.prompt?.segments?.some(part => part.kind !== 'text' || part.text))
    return { issue: '已有正文或引用，请先手动核对' }
  return positionBasis(document, card, seconds)
}

/** 单卡更新只替换整份文字。逐项保留明确绑定的引用，预览与落稿使用同一顺序。 */
export function replacementDraft(document: CanvasDocument, card: ImageModelCard | VideoModelCard, seconds?: number | null) {
  const basis = positionBasis(document, card, seconds, true)
  if ('issue' in basis) return basis
  let before = '', references = ''
  for (const part of card.prompt?.segments ?? []) {
    if (part.kind === 'text') {
      before += part.text
      continue
    }
    if (part.kind !== 'reference') return { issue: '已有正文或引用，请先手动核对' }
    const binding = card.input_bindings?.find(item => item.id === part.binding_id)
    const label = promptReferenceLabel(document, card.id, binding)
    if (!label) return { issue: '请核对参与者身份与素材引用' }
    before += label
    references += label
  }
  return { ...basis, comparison: { before, after: basis.text + references } }
}

/** 两种编写方式共用取材规则。智能编写另由助手读取现稿，候选仍须用户采用。 */
export function positionBasis(document: CanvasDocument, card: ImageModelCard | VideoModelCard, seconds?: number | null, allowTextReferences = false) {
  const matches = document.cards?.flatMap(shot => shot.type === 'direction.shot' && 'productions' in shot
    ? (shot.productions ?? []).filter(item => item.model_card_id === card.id).map(item => ({ shot, item })) : [])
  if (matches?.length !== 1 || !matches[0].item.position_id) return { issue: '请在镜头卡中指定唯一制作位置' }
  const { shot, item } = matches[0]
  const position = arrangedPositions(shot).find(value => value.position_id === item.position_id)
  if (!position) return { issue: '请在镜头卡中指定唯一制作位置' }
  const video = card.type === 'model.video'
  const sound = video && shot.sound
  const camera = shot.design_requirements?.cinematography
  const scoped = position.alternative || position.purpose === 'segment'
  // 单卡更新只允许正文已明确引用的本画布文字。
  const unresolved = card.input_bindings?.some(binding => !allowTextReferences ||
    binding.source.canvas_id !== document.id || binding.input_port !== 'text' || binding.source.port_id !== 'text' ||
    !document.cards?.some(source => source.id === binding.source.card_id && source.type === 'content.text') ||
    !card.prompt?.segments?.some(part => part.kind === 'reference' && part.binding_id === binding.id))
  if (unresolved || card.prompt_basis?.length || shot.input_bindings?.length ||
      ('design_media_uses' in card && card.design_media_uses?.length) || position.external_sources?.length ||
      (sound && sound.document?.segments?.length)) return { issue: '请核对参与者身份与素材引用' }
  if (Object.keys(document.design_requirements ?? {}).length || Object.keys(shot.design_exceptions ?? {}).length ||
      Object.keys(shot.design_requirements ?? {}).some(key => key !== 'cinematography') ||
      (scoped && (camera || shot.participants?.length || sound && sound.text)) ||
      (sound && sound.text && sound.state !== 'fact'))
    return { issue: '请核对整镜设计在本位置的适用范围' }
  return draftDesignPrompt(position, video ? 'video' : 'image', seconds, {
    camera, participants: shot.participants, sound: sound ? sound.text : undefined,
  })
}

/** 同一版内只取紧邻的下一段。归属不唯一或未建卡时不扩大审查范围。 */
export function nextReviewCard(document: CanvasDocument, id: string) {
  const owners = document.cards?.flatMap(shot => shot.type === 'direction.shot' && 'productions' in shot
    ? (shot.productions ?? []).filter(item => item.model_card_id === id).map(item => ({ shot, item })) : [])
  if (owners?.length !== 1 || !owners[0].item.position_id) return
  const { shot, item } = owners[0]
  const positions = arrangedPositions(shot).filter(value => value.purpose === 'segment')
  const index = positions.findIndex(value => value.position_id === item.position_id)
  const next = positions[index + 1]
  if (index < 0 || !next || positions[index].alternative !== next.alternative) return
  const links = shot.productions?.filter(entry => entry.position_id === next.position_id && entry.role === 'segment')
  if (links?.length !== 1) return
  const card = document.cards?.find(entry => entry.id === links[0].model_card_id)
  if (card?.type === 'model.video' && 'prompt' in card && card.prompt?.segments?.length) return card
}
