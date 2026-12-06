import { useCallback, useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import { StudioFilesService } from '../../../services/generated'
import type { CanvasNodeRead, CanvasResolvedOutput, NamedImageReferenceCard } from '../../../services/generated'
import type { GraphSize } from './graphLayout'
import type { GenerationCard } from './graphRules'

export function referencePreviewFile(card: NamedImageReferenceCard, outputs?: CanvasResolvedOutput[]) {
  return card.scene_object_source
    ? outputs?.find(output => output.modality === 'image' && output.source.position === 0 && output.available !== false)?.file_id
    : card.image_binding?.file_id
}

export function modelPreviewMedia(card: GenerationCard, outputs: CanvasResolvedOutput[]) {
  return outputs.filter(output => output.file_id && (!['model.video', 'model.video_edit'].includes(card.type || '') || output.available !== false))
}

export function mediaOutputFile(output?: CanvasResolvedOutput) {
  return output?.available !== false && (output?.modality === 'image' || output?.modality === 'video') ? output.file_id : undefined
}

export function cardPreviewFile(card: GenerationCard, outputs: CanvasResolvedOutput[], position: number) {
  if ((card.type === 'content.image' || card.type === 'content.video') && 'file_id' in card) return card.file_id
  if (card.type === 'model.image' || card.type === 'model.video' || card.type === 'model.video_edit') {
    const media = modelPreviewMedia(card, outputs)
    return mediaOutputFile(media[Math.min(position, media.length - 1)])
  }
  if (card.type?.startsWith('reference.')) return referencePreviewFile(card as NamedImageReferenceCard, outputs)
  return undefined
}

export function modelPlaceholderRatio(card: GenerationCard, node?: CanvasNodeRead) {
  if ((card.type !== 'model.image' && card.type !== 'model.video' && card.type !== 'model.video_edit') || !('config' in card)) return undefined
  const key = card.type === 'model.image' ? 'target_ratio' : 'ratio'
  const config = node ? node.basis.model?.params || node.basis.card?.config : card.config
  const value = config?.[key]
  if (typeof value !== 'string' || !/^\d+:\d+$/.test(value)) return undefined
  const [width, height] = value.split(':').map(Number)
  return width > 0 && height > 0 ? width / height : undefined
}

/** Keep one outer rectangle for painting and every layout consumer. */
export function mediaCardSize(type: string | undefined, ratio: number | undefined, reservePending = false): GraphSize | undefined {
  const model = type === 'model.image' || type === 'model.video' || type === 'model.video_edit'
  if (!model && !['content.image', 'content.video', 'result.image', 'result.video'].includes(type || '') && !type?.startsWith('reference.')) return undefined
  const maxWidth = model ? 360 : 300
  const maxPreviewHeight = model ? 358 : 260
  if (!ratio || !Number.isFinite(ratio)) return { width: maxWidth, height: reservePending ? maxPreviewHeight + 66 : model ? 178 : 251 }
  const previewWidth = Math.min(maxWidth - 2, maxPreviewHeight * ratio)
  return { width: Math.max(220, Math.round(previewWidth + 2)), height: Math.max(112, Math.round(previewWidth / ratio)) + 66 }
}

/** Metadata wins when available. Browser measurements cover legacy files with no stored dimensions. */
export function useMediaRatios(fileIds: (string | null | undefined)[]) {
  const [stored, setStored] = useState<Record<string, number>>({})
  const [measured, setMeasured] = useState<Record<string, number>>({})
  const requested = useRef(new Set<string>())
  useEffect(() => {
    for (const fileId of fileIds) {
      if (!fileId || requested.current.has(fileId)) continue
      requested.current.add(fileId)
      void StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId }).then(({ data }) => {
        if (data?.width && data.width > 0 && data.height && data.height > 0) {
          setStored(previous => ({ ...previous, [fileId]: data.width! / data.height! }))
        }
      }).catch(() => {})
    }
  }, [fileIds])
  const measure = useCallback((event: SyntheticEvent) => {
    const target = event.target
    if (!(target instanceof HTMLImageElement || target instanceof HTMLVideoElement)) return
    const fileId = target.dataset.previewFileId
    if (!fileId || !target.closest('[data-card-id] .generation-output-preview')) return
    const [width, height] = target instanceof HTMLImageElement
      ? [target.naturalWidth, target.naturalHeight] : [target.videoWidth, target.videoHeight]
    if (width > 0 && height > 0) {
      const ratio = width / height
      setMeasured(previous => previous[fileId] === ratio ? previous : { ...previous, [fileId]: ratio })
    }
  }, [])
  return { ratios: { ...measured, ...stored }, measure }
}
