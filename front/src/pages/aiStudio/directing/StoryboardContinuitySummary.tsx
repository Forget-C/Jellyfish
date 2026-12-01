import { useEffect, useState } from 'react'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import { uiText } from '../../../uiText'
import { plannedTailStatus } from './visualContinuityRules'

/** Read the saved canvas and available results when reopening a completed storyboard. */
export function StoryboardContinuitySummary({ projectId, canvasId, taskId }: { projectId: string; canvasId: string; taskId: string }) {
  const [statuses, setStatuses] = useState<{ id: string; text: string }[]>([])
  useEffect(() => {
    let active = true
    const canvas = Canvases.canvasGet({ projectId, canvasId })
    let runtime: ReturnType<typeof Canvases.canvasRuntime> | undefined
    void canvas.then(async ({ data }) => {
      const document = data?.document
      if (!active || !document || document.storyboard?.task_id !== taskId) return
      const targets = document.storyboard.shots.flatMap((shot, shotIndex) => (shot.segments ?? []).flatMap((segment, index) =>
        index > 0 && segment.mode === 'first_frame' ? [{ id: segment.model_card_id, shotIndex, index }] : []))
      if (!targets.length) return
      runtime = Canvases.canvasRuntime({ projectId, canvasId })
      const { data: snapshot } = await runtime
      if (!active || !snapshot) return
      setStatuses(targets.flatMap(({ id, shotIndex, index }) => {
        const status = plannedTailStatus(document, id, snapshot.runs)
        return status && status.state !== 'planned' ? [{ id, text: uiText("镜头 {{shot}} · 片段 {{segment}} · {{status}}", {
          shot: shotIndex + 1, segment: index + 1, status: status.label,
        }) }] : []
      }))
    }).catch(() => { /* The saved plan is already shown in the completion message. */ })
    return () => { active = false; canvas.cancel(); runtime?.cancel() }
  }, [projectId, canvasId, taskId])
  return statuses.length > 0 ? <ul>{statuses.map(({ id, text }) => <li key={id}>{text}</li>)}</ul> : null
}
