import type { CanvasModelCapability } from '../../../services/generated'

export function defaultVideoRatio(capability?: CanvasModelCapability) {
  return capability?.ratios?.includes('16:9') ? '16:9' : capability?.ratios?.[0]
}
