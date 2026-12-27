import { StudioEntitiesService } from '../../../../services/generated'
import { loadCurrentUser } from '../../../../store/useCurrentUser'
import { readWorkDraft, workDraftKeys, workDraftPrefix } from '../../../../store/workDraft'
import type { AssetFacts } from './AssetFactsFields'

export type Fields = AssetFacts & {
  name?: string; description?: string; tags?: string[]
  visual_style?: '现实' | '动漫' | null; style?: string | null
}
export type PersonDraft = {
  draftKey: string; changes: Fields; original: Fields
  lookId?: string
  reselect?: boolean
  actorId: string | null; opening: boolean; updated: number
}

/** 重读档案后按实际归属核权。新建和并行编辑各自保有独立的操作编号。 */
export async function personDraftScope(kind: string, projectId?: string, assetId?: string) {
  const { data } = await StudioEntitiesService.checkPersonDraftAccess({ action: assetId ? 'update' : 'create', projectId })
  const owner = await loadCurrentUser(true)
  if (!owner) throw new Error()
  return workDraftPrefix('person', owner, JSON.stringify([projectId ?? null, kind, assetId ?? null]), data)
}

export function personDrafts(scope: string): PersonDraft[] {
  return workDraftKeys(scope).filter(key => !key.startsWith(scope + 'generation:')).map(key => readWorkDraft(key) as PersonDraft).filter(Boolean)
    .sort((a, b) => b.updated - a.updated)
}

/** 首次确认还需核对保留的旧文字，平时仅存改过的字段和比较依据。长期参考、档案照与已确认人选独立生效。 */
export function personChanges(baseline: string, serialized: string, confirmDetails = false) {
  const saved = JSON.parse(baseline)
  const current = JSON.parse(serialized)
  const changed = Object.entries(current).filter(([key, value]) =>
    key !== 'references' && (JSON.stringify(value) !== JSON.stringify(saved[key])
      || (confirmDetails && key !== 'name' && saved[key]?.length)))
  return {
    reselect: JSON.stringify(saved.references ?? []) !== JSON.stringify(current.references ?? []),
    changes: Object.fromEntries(changed) as Fields,
    original: Object.fromEntries(changed.map(([key]) => [key, saved[key]])) as Fields,
  }
}
