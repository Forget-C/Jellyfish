import { validLocalItem } from './scriptItems'
import { readWorkDraft, writeWorkDraft } from '../../../../store/workDraft'
import { useIdentityStore } from '../../../../store/useCurrentUser'
import type { ScriptDraft, ScriptObject, SourceIdentity, SourceClassification, SourceExplanation } from '../../../../services/generated'
import type { LocalChapter } from './ChapterRawTextEditorDrawer'

export type DraftReadIssue = 'unavailable' | 'damaged'

export function readChapterDraft(key: string, warn?: (reason: DraftReadIssue) => void, old?: string): LocalChapter | undefined {
  try {
    const draft = old === undefined ? readWorkDraft(key) : JSON.parse(old)
    if (draft === null) return
    if (draft.base && (!key.endsWith(':' + encodeURIComponent(draft.base.project_id) + ':edit:' + draft.base.id))) {
      warn?.('damaged')
      return
    }
    if (typeof draft?.title === 'string' && typeof draft.raw === 'string' && typeof draft.condensed === 'string'
      && (draft.guidance === undefined || (Array.isArray(draft.guidance)
        && draft.guidance.every((row: NonNullable<LocalChapter['guidance']>[number]) =>
          typeof row?.text === 'string' && (row.scope === 'chapter'
            || (row.scope === 'selection' && Number.isInteger(row.start) && typeof row.excerpt === 'string')
            || (['scene', 'item'].includes(row.scope) && typeof row.target === 'string')))))
      && (draft.scriptTask === undefined || (typeof draft.scriptTask?.taskId === 'string'
        && typeof draft.scriptTask.basis === 'string' && typeof draft.scriptTask.rewrite === 'boolean'))
      && (draft.scriptStart === undefined || ['raw', 'notes', 'identities', 'classifications', 'decisions', 'reading']
        .every(key => typeof draft.scriptStart?.[key] === 'string'))
      && (draft.script === undefined || (Array.isArray(draft.script?.scenes)
        && [draft.script.notes, draft.script.requirements].every(value => value === undefined || typeof value === 'string')
        && (draft.script.objects === undefined || (Array.isArray(draft.script.objects)
          && draft.script.objects.every((row: ScriptObject) => typeof row?.id === 'string'
            && typeof row.name === 'string' && row.origin === 'manual')))
        && (draft.script.removals === undefined || (Array.isArray(draft.script.removals) &&
          draft.script.removals.every((row: NonNullable<ScriptDraft['removals']>[number]) => typeof row?.intentional === 'boolean')))
        && [...draft.script.scenes, ...draft.script.removals?.map((row: NonNullable<ScriptDraft['removals']>[number]) => row.scene) ?? []].every((scene: NonNullable<LocalChapter['script']>['scenes'][number]) =>
          typeof scene?.id === 'string' && Array.isArray(scene.items)
          && [scene.heading, scene.source_number, scene.title, scene.location, scene.interior_exterior, scene.time_of_day,
            scene.story_time, scene.narrative_form, scene.notes, scene.requirements].every(value =>
            value === undefined || typeof value === 'string')
          && (scene.participants === undefined || (Array.isArray(scene.participants)
            && scene.participants.every(row => typeof row?.id === 'string' && typeof row.name === 'string'
              && [row.position, row.role_id, row.identity_id, row.object_id].every(value => value === undefined || value === null || typeof value === 'string'))))
          && scene.items.every(validLocalItem))))
      && (draft.idea === undefined || typeof draft.idea === 'string')
      && (draft.fromIdea === undefined || typeof draft.fromIdea === 'boolean')
      && (draft.identities === undefined || (Array.isArray(draft.identities)
        && draft.identities.every((item: SourceIdentity) => typeof item?.id === 'string'
          && typeof item.name === 'string' && typeof item.excerpt === 'string'
          && Number.isInteger(item.start) && Number.isInteger(item.end)
          && typeof item.mentioned_only === 'boolean' && item.source === 'manual')))
      && (draft.relationDrafts === undefined || (Array.isArray(draft.relationDrafts)
        && draft.relationDrafts.every((item: NonNullable<LocalChapter['relationDrafts']>[number]) =>
          typeof item?.action === 'string' && typeof item.reason === 'string' && Array.isArray(item.evidence)
          && item.evidence.every(row => row && typeof row === 'object' && !Array.isArray(row)))))
      && (draft.classifications === undefined || (Array.isArray(draft.classifications)
        && draft.classifications.every((item: SourceClassification) => typeof item?.id === 'string'
          && typeof item.excerpt === 'string' && typeof item.category === 'string'
          && Array.isArray(item.keep) && Array.isArray(item.exclude))))
      && Array.isArray(draft.notes) && draft.notes.every((note: SourceExplanation) =>
        typeof note?.id === 'string' && typeof note.text === 'string' && typeof note.source_version === 'string')) {
      // 旧回执比较快照依次缺少人工决定、大纲稿。只补比较值，保持原请求与编号。
      if (old === undefined && typeof draft.pending?.input === 'string') {
        const fields = JSON.parse(draft.pending.input)
        if (Array.isArray(fields) && (fields.length === 8 || fields.length === 9)) {
          if (fields.length === 8) fields.push([])
          draft.pending.input = JSON.stringify([...fields, null])
        }
      }
      const request = draft.unverifiedSimplify
      if (request && (typeof request.source !== 'string' || typeof request.requestId !== 'string')) delete draft.unverifiedSimplify
      const selection = draft.selection
      if (selection && (!Number.isInteger(selection.start) || !Number.isInteger(selection.end)
        || selection.start < 0 || selection.start >= selection.end || selection.end > Array.from(draft.raw).length)) {
        delete draft.selection
      }
      if (draft.reasons !== undefined && (!Array.isArray(draft.reasons)
        || !draft.reasons.every((entry: unknown) => Array.isArray(entry) && typeof entry[0] === 'string'
          && typeof entry[1]?.label === 'string' && typeof entry[1].reason === 'string'
          && typeof entry[1].action === 'string'))) {
        delete draft.reasons
        warn?.('damaged')
      }
      if (draft.projectChoices !== undefined && (!Array.isArray(draft.projectChoices)
        || !draft.projectChoices.every((row: NonNullable<LocalChapter['projectChoices']>[number]) =>
          typeof row?.owner === 'string' && typeof row.field === 'string' && Number.isInteger(row.start)
          && typeof row.value === 'string' && typeof row.excerpt === 'string' && typeof row.basis === 'string'
          && (row.pending === undefined || (typeof row.pending?.requestId === 'string'
            && Number.isInteger(row.pending.index) && row.pending.index >= 0 && row.pending.index < 32))
          && typeof row.selected === 'boolean' && typeof row.doubt === 'string'))) {
        delete draft.projectChoices
        warn?.('damaged')
      }
      const review = draft.review
      if (review && (!Array.isArray(review.report?.issues)
        || !review.report.issues.every((issue: { description: string }) => typeof issue?.description === 'string')
        || ![review.decisions, review.intent].every(map => map && typeof map === 'object'
          && Object.values(map).every(value => typeof value === 'string')))) delete draft.review
      return draft
    }
  } catch (error) {
    if (error instanceof DOMException) { warn?.('unavailable'); return }
  }
  warn?.('damaged')
}

// 仅承接 41aedcb49 的无版本单用户格式。旧锁和窗口交接信息没有编辑效力。
function legacyKey(key: string) {
  const { user } = useIdentityStore.getState()
  const owner = 'jellyfish:chapter:v1:owner:default:admin:'
  if (key.startsWith(owner + 'instance:') && key.slice(owner.length).split(':').length > 3) return
  return user?.tenant_id === 'default' && user.user_id === 'admin' && user.is_tenant_admin && key.startsWith(owner)
    ? 'jellyfish:chapter:' + key.slice(owner.length) : undefined
}

export function hasLegacyChapter(key: string, projectId: string, chapterId: string) {
  const old = legacyKey(key)
  try {
    return !!old && (old in localStorage
      || legacySimplifyKey(projectId, chapterId) in sessionStorage)
  } catch { return false }
}

function legacySimplifyKey(projectId: string, chapterId: string) {
  return 'jellyfish:simplification:' + projectId + ':' + chapterId
}

/** 旧版仅在正式章的当前浏览器会话存放待核实精简请求，不因恢复自动执行。 */
export function adoptSimplification(key: string, projectId: string, chapterId: string) {
  const old = legacySimplifyKey(projectId, chapterId)
  const raw = sessionStorage.getItem(old)
  if (!raw) return
  let request
  try { request = JSON.parse(raw) } catch { return }
  if (typeof request?.source !== 'string' || typeof request.requestId !== 'string' || !request.requestId
    || 'draftKey' in request || 'draftVersion' in request) return
  if (!readWorkDraft(key)) writeWorkDraft(key, request)
  const stored = readWorkDraft(key)
  if (stored?.source === request.source && stored.requestId === request.requestId && sessionStorage.getItem(old) === raw) {
    sessionStorage.removeItem(old)
  }
}

export function legacyChapter(key: string, chapterId?: string) {
  const old = legacyKey(key)
  if (!old) return
  const raw = localStorage.getItem(old)
  if (!raw) return
  const draft = readChapterDraft(key, undefined, raw)
  if (!draft || 'draftKey' in draft || 'draftVersion' in draft || JSON.stringify(draft) !== JSON.stringify(JSON.parse(raw))) return
  if (chapterId) {
    if (draft.base?.id !== chapterId || !draft.base.basis_version) return
  } else {
    if (draft.base || !old.includes(':new:') || (draft.draftReading && !key.endsWith(':new:' + draft.draftReading.id))) return
    const work = draft.ideaWork
    if (work?.candidates && !Array.isArray(work.candidates)) return
    for (const basis of [work?.pending, work?.failed?.basis, ...(work?.candidates ?? []).map(item => item?.basis)]) {
      if (basis && !key.endsWith(':' + encodeURIComponent(basis.project_id) + ':new:' + basis.draft_id)) return
    }
  }
  if ((draft.identityDraft && !draft.identityDraft.impact?.understanding) ||
      (draft.pending && (typeof draft.pending.requestId !== 'string' || typeof draft.pending.input !== 'string'))) return
  return { old, raw, draft, current: readChapterDraft(key) }
}

/** 只允许复制有效对象中的文字，不能凭损坏字段恢复任务、回执或手工决定。 */
export function damagedText(key: string, chapterId?: string): string[] {
  const old = legacyKey(key)
  if (!old) return []
  try {
    const draft = JSON.parse(localStorage.getItem(old) ?? 'null')
    if (!draft || typeof draft !== 'object' || 'draftKey' in draft || 'draftVersion' in draft
      || draft.draftReading || draft.ideaWork || draft.base?.id !== chapterId
      || (chapterId && !key.endsWith(':' + encodeURIComponent(draft.base.project_id) + ':edit:' + chapterId))) return []
    return [draft.title, draft.idea, draft.raw, draft.condensed].filter(value => typeof value === 'string' && value)
  } catch { return [] }
}

export function canResumeDraft(key: string, warn?: (reason: DraftReadIssue) => void) {
  try {
    if (readChapterDraft(key, warn)) return true
    if (readWorkDraft(key.slice(0, key.lastIndexOf(':new:')) + ':closed:' + key.split(':').pop())) return false
    return !!(legacyChapter(key) || damagedText(key).length)
  } catch { return false }
}

/** 仅在建章资格核实后列出该项目的新建稿，取得窗口锁之前不迁移。 */
export function legacyNewDrafts(prefix: string, keys: string[]) {
  const old = legacyKey(prefix)
  if (!old) return []
  return Object.keys(localStorage).filter(key => key.startsWith(old)).flatMap(item => {
    const id = item.slice(old.length)
    const key = prefix + id
    if (!id || id.includes(':') || keys.includes(key)) return []
    const draft = legacyChapter(key)?.draft
    if (readWorkDraft(prefix.slice(0, -4) + 'closed:' + id)) return []
    if (!draft) return damagedText(key).length ? [{ key, name: id.slice(-6), preview: '' }] : []
    const preview = draft.raw.trim() || draft.idea?.trim() || ''
    return [{ key, name: (draft.title.trim() || preview).slice(0, 32), preview: preview.slice(0, 16) }]
  })
}

/** 仅比较旧稿实际携带的创作输入，忽略布局、归属和新版本独有字段。 */
export function independentChanges(legacy: LocalChapter, current: LocalChapter) {
  const { base } = legacy
  const original: Partial<LocalChapter> = base ? {
    raw: base.raw_text ?? '', condensed: base.condensed_text ?? '', title: base.title,
    notes: base.source_explanations ?? [], classifications: base.source_classifications ?? [], identities: base.source_identities ?? [],
  } : { raw: '', title: '', condensed: '', notes: [], idea: '', fromIdea: false, identities: [], classifications: [] }
  return (Object.keys(legacy) as (keyof LocalChapter)[]).some(field => {
    if (field === 'base' || field === 'pane' || field === 'understanding') return false
    const value = JSON.stringify(legacy[field])
    return value !== JSON.stringify(current[field]) && value !== JSON.stringify(original[field])
  })
}

/** 只在持有原稿窗口锁时调用。确认原记录未被替换，写入后完整回读，再移除对应旧项。 */
export function adoptChapterDraft(key: string, legacy: NonNullable<ReturnType<typeof legacyChapter>>, selected: LocalChapter) {
  if (legacyKey(key) !== legacy.old || localStorage.getItem(legacy.old) !== legacy.raw
    || JSON.stringify(readWorkDraft(key)) !== JSON.stringify(legacy.current ?? null)) throw new Error('Draft changed')
  if (selected !== legacy.current) writeWorkDraft(key, selected)
  if (JSON.stringify(readWorkDraft(key)) !== JSON.stringify({ ...selected, draftVersion: 1, draftKey: key })
    || localStorage.getItem(legacy.old) !== legacy.raw) throw new Error('Draft verification failed')
  localStorage.removeItem(legacy.old)
}
