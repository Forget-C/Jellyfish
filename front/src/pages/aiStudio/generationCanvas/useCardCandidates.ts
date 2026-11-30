import { useEffect, useRef, useState } from 'react'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCompiledInput, CanvasModelCapability, CanvasResolvedOutput } from '../../../services/generated'

/** 候选只取已保存修订的直接出口，旧响应不能覆盖新的查询范围。 */
export function useCardCandidates(projectId: string, canvasId: string, cardId: string, revision?: number, published?: Record<string, CanvasResolvedOutput[]>, compile = true, compileCapability?: CanvasModelCapability) {
  const [value, setValue] = useState<{ entity: string; scope: string; candidates: CanvasResolvedOutput[]; outputs: CanvasResolvedOutput[]; revision: number; compiled?: CanvasCompiledInput; error: string }>()
  const publishedKey = Object.entries(published || {}).filter(([, outputs]) => outputs.length > 0).sort(([a], [b]) => a.localeCompare(b))
  const entity = JSON.stringify([projectId, canvasId, cardId, compile])
  const outputsScope = JSON.stringify([projectId, canvasId, cardId, revision, publishedKey])
  // Capability only invalidates this video's saved compilation, not the direct candidates or outputs.
  const scope = JSON.stringify([outputsScope, compile, compileCapability])
  const outputsRead = useRef<{ scope: string; request: ReturnType<typeof Canvases.canvasCardOutputs> }>()
  const latest = useRef(scope); latest.current = scope
  useEffect(() => {
    if (revision === -1) return
    let active = true
    if (outputsRead.current?.scope !== outputsScope) {
      outputsRead.current = { scope: outputsScope, request: Canvases.canvasCardOutputs({ projectId, canvasId, cardId }) }
    }
    void Promise.allSettled([
      outputsRead.current.request,
      compile ? Canvases.canvasCompile({ projectId, canvasId, cardId }) : Promise.resolve(undefined),
    ]).then(([outputs, compiled]) => {
      if (!active || latest.current !== scope) return
      const data = outputs.status === 'fulfilled' ? outputs.value.data : undefined
      const input = compiled.status === 'fulfilled' ? compiled.value?.data : undefined
      if (!data) {
        outputsRead.current = undefined
        throw new Error('missing outputs')
      }
      if (revision !== undefined && data.revision !== revision) {
        outputsRead.current = undefined
        return
      }
      if (revision !== undefined && input && input.revision !== revision) return
      setValue({ entity, scope, candidates: data.candidates, outputs: data.outputs, revision: data.revision, compiled: input || undefined,
        error: input || !compile ? '' : '已保存输入诊断读取失败，请保存或重开后重试' })
    }).catch(() => {
      if (!active || latest.current !== scope) return
      setValue(previous => ({ ...(previous?.entity === entity ? previous : {entity, candidates: [], outputs: [], revision: revision || 0}),
        scope, error: '已保存输入读取失败，请保存或重开后重试' }))
    })
    return () => { active = false }
  }, [projectId, canvasId, cardId, revision, outputsScope, scope, compile, entity])
  if (value?.entity === entity) return { ...value, loading: value.scope !== scope }
  return { candidates: [], outputs: [], revision, compiled: undefined, error: '', loading: true }
}
