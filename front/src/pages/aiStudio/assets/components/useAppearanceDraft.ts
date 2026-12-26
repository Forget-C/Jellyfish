import type { AssistanceDraft } from './CandidateAssistance'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FilmService, StudioFilesService, type AppearanceCandidateRequest, type CandidateReference, type TaskResultRead } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { readWorkDraft, removeWorkDraft, workDraftKeys, writeWorkDraft } from '../../../../store/workDraft'
import { useUiText } from '../../../../uiText'
import { readResourceImages } from '../resourceImages'
import { personDraftScope } from './personDraft'
import { candidatePhoto, matchesCandidateScope, taskFromPhotoKey } from './CandidateComparison'
import type { Direction } from './CandidateDirection'
import type { PhotoDraft } from './useActorPhotoConfirmation'

type Draft = {
  review?: AssistanceDraft
  appearance?: string
  direction: Direction
  defaultStyle: string
  views: NonNullable<AppearanceCandidateRequest['views']>
  references: CandidateReference[]
  taskIds: string[]
  selected: string[]
  photo?: PhotoDraft
}
type Saved = Draft & { draftKey: string; updated: number }

/** 暂存只记录输入、设置和选项编号。原输出和当前可用性必须从服务端重新取得。 */
async function verify(draft: Draft, projectId?: string, actorId?: string, role?: string, portrait?: boolean) {
  if (actorId || role && role !== 'unsaved') {
    const { data } = await StudioEntitiesApi.get(actorId ? 'actor' : 'character', actorId ?? role!)
    if (!data || (data.project_id ?? null) !== (projectId ?? null)) throw new Error()
  }
  const results: Record<string, TaskResultRead> = {}
  const ids = new Set([...draft.taskIds, ...draft.selected.map(taskFromPhotoKey)])
  for (const taskId of ids) {
    const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
    if (!data || !matchesCandidateScope(data, projectId, portrait ? actorId : undefined)) throw new Error()
    results[taskId] = data
  }
  const files = new Set(draft.references.map(item => item.file_id))
  for (const key of draft.selected) {
    const photo = candidatePhoto(results[taskFromPhotoKey(key)], [])
    if (!photo || photo.key !== key) throw new Error()
    files.add(photo.fileId)
  }
  if (draft.references.some(item => item.source_image_id)) {
    if (!actorId) throw new Error()
    const photos = await readResourceImages('actor', actorId)
    for (const ref of draft.references) {
      if (ref.source_image_id && !photos.some(row => row.id === ref.source_image_id && row.file_id === ref.file_id)) throw new Error()
    }
  }
  for (const fileId of files) {
    const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    if (!data || data.deleted || data.type !== 'image') throw new Error()
    await StudioFilesService.downloadFileApiApiV1StudioFilesFileIdDownloadGet({ fileId, range: 'bytes=0-0' })
  }
  return results
}

export function useAppearanceDraft({ projectId, actorId, role, portrait, dirty, content }: {
  projectId?: string
  actorId?: string
  role?: string
  portrait?: boolean
  dirty: boolean
  content: Draft
}) {
  const t = useUiText()
  const kind = JSON.stringify(['appearance', role, actorId, !!portrait])
  const [prefix, setPrefix] = useState('')
  const [entries, setEntries] = useState<Saved[]>([])
  const [warning, setWarning] = useState('')
  const active = useRef('')
  const version = useRef(0)
  useEffect(() => {
    let current = true
    active.current = ''
    setPrefix('')
    setEntries([])
    personDraftScope(kind, projectId, portrait ? actorId : undefined).then(scope => {
      if (!current) return
      const items: Saved[] = workDraftKeys(scope).map(key => readWorkDraft(key)).filter(Boolean)
      setEntries(items.sort((a, b) => b.updated - a.updated))
      setPrefix(scope)
    }).catch(() => { if (current) setWarning(t('暂时无法恢复本机草稿，请重新打开核实')) })
    return () => { current = false }
  }, [kind, projectId, actorId, portrait, t])

  const clear = useCallback(() => {
    if (!active.current) return
    try {
      if (readWorkDraft(active.current)?.updated === version.current) removeWorkDraft(active.current)
    }
    catch { setWarning(t('无法清理本机草稿')) }
    active.current = ''
  }, [t])
  const store = useCallback((value: Draft) => {
    if (!prefix) return false
    try {
      // 另一标签页改过或已清理旧稿时另存当前编辑，不能覆盖或删除对方的新内容。
      if (!active.current || readWorkDraft(active.current)?.updated !== version.current) {
        active.current = prefix + crypto.randomUUID()
      }
      const updated = Math.max(version.current + 1, Date.now())
      writeWorkDraft(active.current, { ...value, updated })
      version.current = updated
      setWarning('')
      return true
    } catch {
      setWarning(t('无法暂存到本机，请及时保存'))
      return false
    }
  }, [prefix, t])
  const serialized = dirty ? JSON.stringify(content) : ''
  useEffect(() => {
    if (!prefix) return
    if (!serialized) clear()
    else store(JSON.parse(serialized))
  }, [clear, prefix, serialized, store])
  // 采用的照片和请求编号已经生效，保留尚未提交的另一版外貌输入。
  const keepInput = () => store({ ...content, photo: undefined, selected: [] })

  async function restore(entry: Saved) {
    const scope = await personDraftScope(kind, projectId, portrait ? actorId : undefined)
    if (scope !== prefix || !entry.draftKey.startsWith(scope)) throw new Error()
    const draft: Saved = readWorkDraft(entry.draftKey)
    if (!draft || draft.updated !== entry.updated) throw new Error()
    const results = await verify(draft, projectId, actorId, role, portrait)
    if (readWorkDraft(entry.draftKey)?.updated !== entry.updated) throw new Error()
    active.current = draft.draftKey
    version.current = draft.updated
    setEntries(items => items.filter(item => item.draftKey !== draft.draftKey))
    return { draft, results }
  }
  return { entries, warning, clear, keepInput, restore, saved: dirty && !!prefix && !warning }
}
