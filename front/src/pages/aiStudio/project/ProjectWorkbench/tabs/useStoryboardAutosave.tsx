import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { Alert, Button, Input, Space, type InputRef } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { ApiError, StudioChaptersService, type DraftRead } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'

export type SaveDraftScenes = (scenes: DraftRead['scenes'], stage: DraftRead['stage'], sourceNotes?: DraftRead['source_notes']) => Promise<boolean>

type Save = () => Promise<DraftRead>
type Failure = { message: string; conflict: boolean; retry: Save }

/** 只重试原草稿、原修订的同一操作。失败期间保留输入，禁止被下一次写入覆盖。 */
export function useStoryboardAutosave(projectId: string, chapterId: string, draft: DraftRead | undefined,
  readOnly: boolean, onSaved: (value: DraftRead) => void, reload: () => void) {
  const uiText = useUiText()
  const nameInput = useRef<InputRef>(null)
  const [name, edit] = useState<string>()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<Failure>()
  const [latest, setLatest] = useState<DraftRead>()
  const saving = useRef(false)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const reset = () => { setFailure(undefined); setLatest(undefined); edit(undefined); setPending(false) }
  useEffect(reset, [draft?.id])
  const save = async (request: Save) => {
    if (readOnly || saving.current) return false
    saving.current = true
    setPending(true)
    try {
      const value = await request()
      onSaved(value)
      if (failure && name !== undefined) requestAnimationFrame(() => nameInput.current?.focus({ preventScroll: true }))
      edit(undefined)
      setFailure(undefined)
      setPending(false)
      return true
    } catch (cause) {
      setPending(false)
      setFailure({ message: apiErrorMessage(cause), conflict: cause instanceof ApiError && cause.status === 409, retry: request })
      return false
    } finally { saving.current = false }
  }
  const saveScenes: SaveDraftScenes = async (scenes, stage, sourceNotes) => {
    if (!draft) return false
    return save(async () => {
      const { data } = await StudioChaptersService.saveStoryboardDivision({
        xStoryboardWindow,
        projectId, chapterId, draftId: draft.id,
        requestBody: { revision: draft.revision, source_version: draft.source_version, scenes, stage, source_notes: sourceNotes },
      })
      if (!data) throw new Error(uiText("草稿保存失败"))
      return data
    })
  }
  const reviewLatest = async () => {
    if (!draft) return
    try {
      const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId: draft.id })
      if (data) setLatest(data)
    } catch (cause) {
      setFailure(value => value && { ...value, message: apiErrorMessage(cause) })
    }
  }
  const rename = () => {
    if (readOnly) return
    const title = name?.trim()
    if (!draft || !title || title === draft.name) { edit(undefined); return }
    const scope = { projectId, chapterId, draftId: draft.id }
    void save(async () => {
      if (!draft.revision) {
        const { data } = await StudioChaptersService.saveStoryboardDivision({ xStoryboardWindow, ...scope, requestBody: {
          revision: 0, source_version: draft.source_version, scenes: [], name: title, stage: 'division',
        } })
        if (!data) throw new Error(uiText("草稿保存失败"))
        return data
      }
      try {
        await StudioChaptersService.storyboardDraftRename({ xStoryboardWindow, ...scope, requestBody: { name: title, expected_revision: draft.revision } })
      } catch (cause) {
        const { data } = await StudioChaptersService.storyboardDraft(scope).catch(() => ({ data: null }))
        if (data?.name === title && data.revision === draft.revision + 1) return data
        throw cause
      }
      return { ...draft, name: title, revision: draft.revision + 1 }
    })
  }
  const blocked = !!failure || pending
  useWorkspaceDraft({
    name: uiText("分镜流程草稿"), busy: pending, dirty: !!failure || (name !== undefined && name !== draft?.name),
    discard: reset, save: failure && !failure.conflict ? () => save(failure.retry) : undefined,
    saveWarning: failure?.message,
  })
  const status = failure ? uiText("保存失败") : !online ? uiText("等待连接") : pending ? uiText("正在保存…")
    : name !== undefined && name !== draft?.name ? uiText("待保存") : draft?.revision ? uiText("已保存") : uiText("新建")
  const heading = draft && (
    <Input ref={nameInput} aria-label={uiText("画布名称")} maxLength={255} value={name ?? draft.name} title={name ?? draft.name}
      disabled={readOnly || blocked} onChange={event => edit(event.target.value)} onBlur={rename}
      onPressEnter={event => { if (!event.nativeEvent.isComposing) event.currentTarget.blur() }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); edit(undefined) }
      }} />
  )
  const feedback = !readOnly && failure && <Alert type="error" message={failure.message}
    description={latest && <>
      <p>{uiText("最新名称")} · {latest.name}</p>
      <p>{uiText("最新修订")} · {latest.revision}</p>
      <p>{latest.scenes.map(scene => scene.title).join('、')}</p>
    </>} action={<Space wrap>
      {failure.conflict && <Button disabled={!online} onClick={() => void reviewLatest()}>{uiText("核对最新内容")}</Button>}
      {!failure.conflict && <Button disabled={!online || pending} onClick={() => void save(failure.retry)}>{uiText("重试保存")}</Button>}
      <Button disabled={pending} onClick={() => { reset(); reload() }}>{failure.conflict ? uiText("放弃临时修改并查看更新") : uiText("放弃临时修改")}</Button>
    </Space>} />
  return { saveScenes, blocked, heading, status, feedback }
}
