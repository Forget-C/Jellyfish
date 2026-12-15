import { useRef } from 'react'
import { useUiText } from '../../../uiText'
import { ApiError, StudioChaptersService, type AssetSummary, type CandidateBatch, type CandidateEdit, type CrossSceneItem, type DraftRead } from '../../../services/generated'
import { xStoryboardWindow } from './storyboardWindow'

export const candidateChanged = (item?: CandidateEdit) =>
  !!item && (typeof item.name === 'string' || typeof item.description === 'string' || !!item.story_id || !!item.appearance_id || !!item.reference_changed)

export const hasCandidateChanges = (draft: DraftRead) => Object.values(draft.candidate_edits ?? {}).some(batch =>
  Object.values(batch.items).some(candidateChanged))

/** 按实际清除范围合并提醒，忽略仅勾选的候选。 */
export function useCandidateLoss(draft: DraftRead) {
  const uiText = useUiText()
  return (targets: string[], extracting = false) => {
    const affected = draft.scenes.filter(scene => targets.includes(scene.id) &&
      Object.values(draft.candidate_edits?.[scene.id]?.items ?? {}).some(candidateChanged))
    const ids = affected.map(scene => scene.id)
    const message = ids.length ? uiText(extracting
      ? "能匹配的对象会保留手动修改。无法匹配时可能丢失 {{count}} 场的候选修改 · {{scenes}}"
      : "将清除 {{count}} 场的未采用修改 · {{scenes}}",
    { count: ids.length, scenes: affected.map(scene => scene.title).join('、') }) : ''
    return { ids, message }
  }
}

export type ConfirmationScope = { known: Set<string>; allowed: Set<string> }

/** 只保留进入批量时核对过且仍未变化的成员，重提复用 ID 也不能沿用原选择。 */
export function confirmationRange(rows: CrossSceneItem[], scope?: ConfirmationScope) {
  const key = (row: CrossSceneItem) => JSON.stringify([row.scene_id, row.task_id, row.candidate, row.story_id,
    row.appearance_id, row.asset_id, row.image_file_id])
  const known = new Set(rows.map(key))
  if (!scope) return { valid: rows, changed: false, snapshot: () => ({ known, allowed: known }) }
  const valid = rows.filter(row => scope.allowed.has(key(row)))
  const changed = known.size !== scope.known.size || [...known].some(id => !scope.known.has(id))
  return { valid, changed, snapshot: () => ({ known, allowed: new Set(valid.map(key)) }) }
}

/** 两入口只确认指定场次的原批次成员，不带入其他分组或未提交修改。 */
export async function confirmCandidates(projectId: string, chapterId: string, draft: DraftRead, rows: CrossSceneItem[],
  refresh: (draft: DraftRead) => void) {
  const location = { projectId, chapterId, draftId: draft.id }
  const requestBody = candidateConfirmation(draft, rows)
  const send = () => StudioChaptersService.saveStoryboardContext({ ...location, xStoryboardWindow, requestBody })
  try { return await send() } catch (cause) {
    const rejected = cause instanceof ApiError && cause.status < 500
    if (rejected && cause.status !== 409) throw cause
    const { data } = await StudioChaptersService.storyboardDraft(location)
    if (data) {
      // 只用原范围、原修订领取回执，不把失败请求自动套用到新草稿。
      if (!rejected && data.revision === draft.revision + 1) {
        try { return await send() } catch (error) { refresh(data); throw error }
      }
      refresh(data)
    }
    throw cause
  }
}

function candidateConfirmation(draft: DraftRead, rows: CrossSceneItem[]) {
  return {
    scope: 'references' as const, revision: draft.revision, expected_impact: draft.object_impact, scene_id: rows[0].scene_id, object_action: 'adopt' as const,
    object_task: rows[0].task_id, choices: Object.fromEntries(rows.map(row => [row.candidate.id, row.asset_id ?? null])),
    story_ids: Object.fromEntries(rows.map(row => [row.candidate.id, row.story_id ?? row.candidate.id])),
    expected_images: Object.fromEntries(rows.flatMap(row => row.image_file_id ? [[row.candidate.id, row.image_file_id]] : [])),
  }
}

export function candidateChoices(rows: CrossSceneItem[], stories: Record<string, string>,
  choices: Record<string, string | null> = {}, assets: AssetSummary[] = []): [CrossSceneItem, CandidateEdit][] {
  const changes: [CrossSceneItem, CandidateEdit][] = []
  for (const row of rows) {
    if (row.adopted || row.read_only) continue
    const id = row.candidate.id
    const edit: CandidateEdit = {}
    if (stories[id] && stories[id] !== row.story_id) edit.story_id = stories[id]
    if (id in choices && choices[id] !== (row.asset_id ?? null)) {
      edit.reference_changed = true
      edit.asset_id = choices[id]
      edit.image_file_id = assets.find(asset => asset.id === choices[id])?.main_image_file_id
    }
    if (edit.story_id || edit.reference_changed) changes.push([row, edit])
  }
  return changes
}

/** 候选编辑按操作顺序写入。 */
export function useCandidateEdits(projectId: string, chapterId: string, draft: DraftRead) {
  const pending = useRef(Promise.resolve())
  const save = (updates: [CrossSceneItem, CandidateEdit][]) => {
    const changes: Record<string, CandidateBatch> = {}
    for (const [row, edit] of updates) {
      if (!row.task_id) continue
      const batch = changes[row.scene_id] ??= { task_id: row.task_id, items: {} }
      batch.items[row.candidate.id] = edit
    }
    const request = pending.current.then(() => StudioChaptersService.saveStoryboardCandidateEdits({
      projectId, chapterId, draftId: draft.id, xStoryboardWindow, requestBody: { revision: draft.revision, changes },
    }))
    pending.current = request.then(() => {}, () => {})
    return request
  }
  return { save }
}
