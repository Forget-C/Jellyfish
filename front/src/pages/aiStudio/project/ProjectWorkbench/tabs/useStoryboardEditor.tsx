import { Alert, Button } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { StudioChaptersService, type DraftRead, type EditorAccess, type EditorCommand } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'

/** 只有打开空闲草稿或明确接管可以取得编辑权，轮询只核实原窗口的身份。 */
export function useStoryboardEditor(projectId: string, chapterId: string, draftId: string | null,
  draft: DraftRead | undefined, update: (value: DraftRead) => void) {
  const uiText = useUiText()
  const [access, setAccess] = useState<EditorAccess>()
  const [posting, setPosting] = useState(false)
  const [lost, setLost] = useState(false)
  const [error, setError] = useState('')
  const active = draftId && draftId !== 'new' && !draft?.delivered
  const accepted = !!draft?.delivering
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const take = useRef<() => void>()
  useEffect(() => {
    setAccess(undefined)
    setLost(false)
    setError('')
    if (!active || !draftId) return
    const scope = { projectId, chapterId, draftId }
    const request = (requestBody: EditorCommand) => StudioChaptersService.storyboardEditor({
      ...scope, xStoryboardWindow, requestBody,
    })
    let disposed = false
    let current: EditorAccess | undefined
    let transferred = false
    let timer: ReturnType<typeof setTimeout>
    let pending = false
    const sync = async (action: EditorCommand['action']) => {
      if (disposed || pending) return
      pending = true
      clearTimeout(timer)
      try {
        if (latestDraft.current?.delivering) {
          const { data } = await StudioChaptersService.storyboardDraft(scope)
          if (!disposed && data && !data.delivering) update(data)
          return
        }
        const { data } = await request({ action, epoch: current?.epoch })
        if (disposed || !data) return
        if (current?.editable && !data.editable) transferred = true
        current = data
        if (!data.editable) {
          setAccess(previous => previous?.epoch === data.epoch && previous.editable === data.editable ? previous : data)
          setLost(transferred)
        }
        if (action === 'take' || !data.editable || (action === 'open' && data.revision !== latestDraft.current?.revision)) {
          const { data: latest } = await StudioChaptersService.storyboardDraft(scope)
          if (disposed || !latest) return
          if (latest.delivered || latest.delivering || action === 'take' || (!transferred && (
            latestDraft.current?.revision !== latest.revision ||
            latestDraft.current?.temporary_edits?.version !== latest.temporary_edits?.version))) {
            update(latest)
          }
        }
        if (action === 'take') transferred = false
        if (data.editable) {
          setAccess(previous => previous?.epoch === data.epoch && previous.editable === data.editable ? previous : data)
          setLost(false)
        }
        setError('')
      } catch (cause) {
        if (!disposed) setError(apiErrorMessage(cause))
      } finally {
        pending = false
        if (!disposed) timer = setTimeout(() => void sync(current ? 'check' : 'open'), latestDraft.current?.delivering ? 500 : 2000)
      }
    }
    take.current = () => void sync('take')
    void sync('open')
    return () => {
      disposed = true
      clearTimeout(timer)
      if (current?.editable && !latestDraft.current?.delivering) void request({ action: 'release', epoch: current.epoch }).catch(() => {})
    }
  }, [active, projectId, chapterId, draftId, accepted, update])

  const delivering = posting || accepted
  const [showProgress, setShowProgress] = useState(false)
  useEffect(() => {
    setShowProgress(false)
    if (!delivering) return
    const timer = setTimeout(() => setShowProgress(true), 900)
    return () => clearTimeout(timer)
  }, [draft?.id, delivering])
  const readOnly = !!active && (!access?.editable || delivering)
  const notice = active && <>
    {error && <Alert type="warning" message={error} />}
    {delivering && showProgress && <Alert type="info" showIcon message={uiText("正在创建画布…")} />}
    {!delivering && access && !access.editable && <Alert showIcon type="info"
      message={lost ? uiText("编辑权已转移，当前窗口只读，未保存的输入仍在此处。") : uiText("另一窗口正在编辑，当前窗口只读。")}
      action={<Button onClick={() => take.current?.()}>{uiText("接管编辑")}</Button>} />}
  </>
  return { readOnly, notice, setPosting }
}
