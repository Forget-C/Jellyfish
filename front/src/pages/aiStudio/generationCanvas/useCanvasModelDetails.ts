import { useCallback, useEffect, useState } from 'react'
import { StudioGenerationCanvasesService as Canvases, type CanvasModelOptionDetail } from '../../../services/generated'

type Detail = { option?: CanvasModelOptionDetail; failed?: true }

/** Load selected model capabilities independently of the model popup and canvas persistence. */
export function useCanvasModelDetails(videoPlanning = false) {
  const [scope] = useState(() => ({
    pending: new Map<string, ReturnType<typeof Canvases.canvasModelOption>>(),
    details: new Map<string, Detail>(),
  }))
  const [, render] = useState(0)
  useEffect(() => () => {
    for (const pending of scope.pending.values()) pending.cancel()
    scope.pending.clear()
  }, [scope])

  const read = useCallback(async (modelId: string, refresh = true) => {
    const known = scope.details.get(modelId)
    if (!refresh && known) return known.option
    const existing = scope.pending.get(modelId)
    if (existing) return (await existing.catch(() => undefined))?.data ?? undefined
    const pending = Canvases.canvasModelOption({ modelId, videoPlanning })
    scope.pending.set(modelId, pending)
    try {
      const option = (await pending).data
      if (!option) throw new Error('Missing canvas model detail')
      if (scope.pending.get(modelId) !== pending) return undefined
      scope.details.set(modelId, { option })
      render(version => version + 1)
      return option
    } catch {
      if (scope.pending.get(modelId) === pending) {
        // Keep the pinned name during a refresh failure while discarding stale controls.
        scope.details.set(modelId, { option: known?.option && { ...known.option, capability: undefined }, failed: true })
        render(version => version + 1)
      }
      return undefined
    } finally {
      if (scope.pending.get(modelId) === pending) scope.pending.delete(modelId)
    }
  }, [scope, videoPlanning])
  return { details: scope.details, read }
}
