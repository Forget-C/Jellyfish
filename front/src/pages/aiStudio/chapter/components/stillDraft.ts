import type { PlanRead, StillPosition } from '../../../../services/generated'
import { draftDesignPrompt } from '../../designPrompt'

export function stillDraft(plan: Pick<PlanRead, 'shot_designs'>, { shot_id, position }: StillPosition) {
  const designs = (plan.shot_designs?.[shot_id] ?? []).filter(item =>
    ['camera', 'art', 'objects'].includes(item.part) && item.status !== 'elsewhere' && item.status !== 'production')
  const camera = designs.filter(item => item.part === 'camera')
  const visual = designs.map(item => {
    if (item.status === 'exception') return item.note
    if (item.part === 'objects') return [item.content.name, item.content.look, item.content.variation].filter(Boolean).join('，')
    return item.content.text
  }).filter(Boolean).join('；')
  return designs.some(item => item.changed || item.status === 'conflict') || camera.length > 1
    ? { issue: '请核对本位置的摄影、美术或造型冲突' }
    : !camera.length ? { issue: '请补充本位置的摄影方向' }
      : draftDesignPrompt({ ...position, handoff: '' }, 'image', null, { camera: visual })
}
