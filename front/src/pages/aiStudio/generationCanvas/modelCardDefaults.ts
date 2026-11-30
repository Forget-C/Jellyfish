import type { CanvasModelCapability } from '../../../services/generated'
import { videoRatios, type CanvasVideoMode } from './videoCardOptions'

export function defaultVideoRatio(capability?: CanvasModelCapability, mode: CanvasVideoMode = 'text_to_video') {
  if (capability?.video_modes?.[mode]?.supported === false) return undefined
  const ratios = videoRatios(capability, mode)
  return ratios.includes('16:9') ? '16:9' : ratios[0]
}
