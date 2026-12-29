import type { CanvasDocument } from '../../../services/generated'
import type { useUiText } from '../../../uiText'

/** 按图片卡顺序交接独立取帧，源视频只用于追溯，不决定图片能否领取。 */
export function frameOriginals(canvas: CanvasDocument, t: ReturnType<typeof useUiText>) {
  return (canvas.cards ?? []).flatMap(card =>
    card.type === 'content.image' && 'frame_origin' in card && card.frame_origin
      ? [{ id: card.id, fileId: card.file_id ?? undefined, origin: card.frame_origin }] : []
  ).map(({ id, fileId, origin }, index) => {
    const number = String(index + 1).padStart(3, '0')
    const purpose = t('独立取帧')
    const label = [number, purpose, fileId || t('缺项'), t('来源视频'), origin.source_file_id,
      origin.result?.run_id, origin.at_ms + ' ms'].filter(Boolean).join(' · ')
    return { key: JSON.stringify([id, fileId]), number, purpose, label, fileId, origin,
      stem: [number, purpose, fileId?.slice(0, 8)].join('-') }
  })
}
