import { useRef } from 'react'
import { useUiText } from '../../../uiText'
import { StudioChaptersService, type AssetSummary, type CandidateBatch, type CandidateEdit, type CrossSceneItem, type DraftRead } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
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

/** 两入口只确认指定场次的原批次成员，不带入其他分组或未提交修改。 */
export function candidateConfirmation(draft: DraftRead, rows: CrossSceneItem[]) {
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
    if (id in choices && (choices[id] !== (row.asset_id ?? null) || row.reason_code === 'image_changed')) {
      edit.reference_changed = true
      edit.asset_id = choices[id]
      edit.image_file_id = assets.find(asset => asset.id === choices[id])?.main_image_file_id
    }
    if (edit.story_id || edit.reference_changed) changes.push([row, edit])
  }
  return changes
}

/** 勾选随草稿恢复，按点击顺序写入，不占用编辑保护或生成操作。 */
export function useCandidateEdits(projectId: string, chapterId: string, draft: DraftRead, onError: (error: string) => void) {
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
  const select = (items: CrossSceneItem[], checked: (id: string) => boolean) => {
    if (items.length) void save(items.map(item => [item, { selected: checked(item.candidate.id) }]))
      .catch(error => onError(apiErrorMessage(error)))
  }
  return { save, select }
}
