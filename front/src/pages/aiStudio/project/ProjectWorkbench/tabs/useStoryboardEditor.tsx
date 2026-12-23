import { Alert, Button } from 'antd'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ApiError, StudioChaptersService, type DeliveryRequest, type DraftRead, type EditorAccess, type EditorCommand } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ProjectReadOnly } from '../../../../../store/usePageAccess'
import { loadCurrentUser, useIdentityStore } from '../../../../../store/useCurrentUser'
import { useUiText } from '../../../../../uiText'
import { storyboardWriteRejected, xStoryboardWindow } from '../../../directing/storyboardWindow'

/** 只有打开空闲草稿或明确接管可以取得编辑权，轮询只核实原窗口的身份。 */
export function useStoryboardEditor(projectId: string, chapterId: string, draftId: string | null,
  draft: DraftRead | undefined, update: (value: DraftRead) => void) {
  const uiText = useUiText()
  const projectReadOnly = useContext(ProjectReadOnly)
  const [access, setAccess] = useState<EditorAccess>()
  const user = useIdentityStore(state => state.user)
  const key = user ? 'storyboard-delivery:' + JSON.stringify([user.tenant_id, user.user_id, projectId, chapterId, draftId]) : ''
  const legacy = user?.tenant_id === 'default' && user.user_id === 'admin' && user.is_tenant_admin
    ? 'storyboard-delivery:' + JSON.stringify([projectId, chapterId, draftId]) : ''
  const [posting, setPosting] = useState<string>()
  const [unknown, setUnknown] = useState<{ key: string; body: DeliveryRequest }>()
  const checking = unknown?.key === key ? unknown.body : undefined
  useEffect(() => {
    try {
      if (!key || draft?.id !== draftId || !draft.canvas_id) return
      const stored = sessionStorage.getItem(key)
      const raw = stored ?? (legacy && sessionStorage.getItem(legacy))
      if (!raw) return
      const item = JSON.parse(raw)
      if (item.draftKey !== undefined && item.draftKey !== key) return
      const body: DeliveryRequest = item.draftKey ? item.body : item
      if (body.canvas_id !== draft.canvas_id || !Number.isInteger(body.revision)
        || !Array.isArray(body.task_ids) || !body.task_ids.every(id => typeof id === 'string')) return
      // 旧命令只能查询回执，写入并回读带归属的新记录后才可移除原件。
      setUnknown({ key, body })
      if (!stored && legacy) {
        const scoped = JSON.stringify({ draftKey: key, body })
        sessionStorage.setItem(key, scoped)
        if (sessionStorage.getItem(key) === scoped && sessionStorage.getItem(legacy) === raw) sessionStorage.removeItem(legacy)
      }
    } catch { /* 存储不可用时仍可从服务端恢复已受理的请求。 */ }
  }, [key, legacy, draftId, draft?.id, draft?.canvas_id])
  const clear = useCallback(() => {
    try { sessionStorage.removeItem(key) } catch { /* 仍可在当前窗口核实。 */ }
    setUnknown(value => value?.key === key ? undefined : value)
  }, [key])
  const [review, setReview] = useState(0)
  const [lost, setLost] = useState(false)
  const [error, setError] = useState('')
  const active = draftId && draftId !== 'new' && !draft?.delivered
  const accepted = !!draft?.delivering
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const deliver = async (requestBody: DeliveryRequest) => {
    if (projectReadOnly || !key || !access?.editable || !draftId || !draft || checking || posting === key || accepted) return
    setPosting(key)
    try { sessionStorage.setItem(key, JSON.stringify({ draftKey: key, body: requestBody })) } catch { /* 不阻断提交。 */ }
    try {
      const { data } = await StudioChaptersService.deliverChapterStoryboard({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody,
      })
      clear()
      if (latestDraft.current?.id === draftId) update(data ? { ...draft, delivered: true, canvas_id: data.canvas_id }
        : { ...draft, delivering: true, delivery_failed: false })
    } catch (cause) {
      if (storyboardWriteRejected(cause) && ![401, 403, 404].includes(cause.status)) {
        clear()
        if (cause.status === 409 && latestDraft.current?.id === draftId) {
          const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
          if (data && latestDraft.current?.id === draftId) {
            update(data)
            if (data.expired_reference_ids?.length) return
          }
        }
        throw cause
      }
      setUnknown({ key, body: requestBody })
    } finally { setPosting(value => value === key ? undefined : value) }
  }
  const pendingCheck = useRef(false)
  pendingCheck.current = !!checking || posting === key
  const take = useRef<() => void>()
  useEffect(() => {
    setAccess(undefined)
    setLost(false)
    setError('')
    if (projectReadOnly || !active || !draftId || !key) return
    const scope = { projectId, chapterId, draftId }
    const request = (requestBody: EditorCommand) => StudioChaptersService.storyboardEditor({
      ...scope, xStoryboardWindow, requestBody,
    })
    let disposed = false
    let current: EditorAccess | undefined
    let transferred = false
    let reviewRequired = false
    let timer: ReturnType<typeof setTimeout>
    let pending = false
    const sync = async (action: EditorCommand['action']) => {
      if (disposed || pending) return
      pending = true
      clearTimeout(timer)
      try {
        if (checking) {
          const { data } = await StudioChaptersService.checkChapterDelivery({ ...scope, xStoryboardWindow, requestBody: checking })
          if (!disposed && data) {
            clear()
            update(data)
          }
          return
        }
        if (latestDraft.current?.delivering) {
          const { data } = await StudioChaptersService.storyboardDraft(scope)
          if (!disposed && data && (!data.delivering || data.verifying_delivery !== latestDraft.current.verifying_delivery)) update(data)
          return
        }
        if (action === 'take') {
          const actor = await loadCurrentUser(true)
          if (disposed || !actor || actor.tenant_id !== user?.tenant_id || actor.user_id !== user?.user_id) return
        }
        const { data } = await request({ action, epoch: current?.epoch })
        if (disposed || !data) return
        if (current?.editable && !data.editable) transferred = true
        // 接管后的草稿读取可能失败。下一轮须先补读，再开放编辑。
        if (action === 'take' || (action === 'open' && data.revision !== latestDraft.current?.revision)) reviewRequired = true
        current = data
        if (!data.editable) {
          setAccess(previous => previous?.epoch === data.epoch && previous.editable === data.editable ? previous : data)
          setLost(transferred)
        }
        if (reviewRequired || !data.editable) {
          const { data: latest } = await StudioChaptersService.storyboardDraft(scope)
          if (disposed || !latest) return
          if (latest.delivered || latest.delivering || latest.delivery_failed !== latestDraft.current?.delivery_failed || reviewRequired || (!transferred && (
            latestDraft.current?.revision !== latest.revision ||
            JSON.stringify(latestDraft.current?.candidate_edits) !== JSON.stringify(latest.candidate_edits) ||
            latestDraft.current?.temporary_edits?.version !== latest.temporary_edits?.version))) {
            update(latest)
          }
        }
        reviewRequired = false
        if (data.editable) {
          if (transferred) setReview(value => value + 1)
          transferred = false
          setAccess(previous => previous?.epoch === data.epoch && previous.editable === data.editable ? previous : data)
          setLost(false)
        }
        setError('')
      } catch (cause) {
        if (disposed) return
        if (checking && cause instanceof ApiError && [404, 409, 422].includes(cause.status)) clear()
        if (!checking) setError(apiErrorMessage(cause))
      } finally {
        pending = false
        if (!disposed) timer = setTimeout(() => void sync(current ? 'check' : 'open'), checking || latestDraft.current?.delivering ? 500 : 2000)
      }
    }
    take.current = () => void sync('take')
    void sync('open')
    return () => {
      disposed = true
      clearTimeout(timer)
      if (useIdentityStore.getState().status === 'ready' && current?.editable && !latestDraft.current?.delivering && !pendingCheck.current) void request({ action: 'release', epoch: current.epoch }).catch(() => {})
    }
  }, [projectReadOnly, active, projectId, chapterId, draftId, accepted, checking, update, clear, key, user?.tenant_id, user?.user_id])

  const verifying = !!checking || !!draft?.verifying_delivery
  const delivering = posting === key || accepted || verifying
  const [showProgress, setShowProgress] = useState(false)
  useEffect(() => {
    setShowProgress(false)
    if (!delivering) return
    const timer = setTimeout(() => setShowProgress(true), 900)
    return () => clearTimeout(timer)
  }, [draft?.id, delivering])
  const readOnly = projectReadOnly || !!active && (!key || !access?.editable || delivering)
  const canTake = !projectReadOnly && active && !delivering && access && !access.editable
  const failed = !delivering && draft?.delivery_failed && !draft.expired_reference_ids?.length
  const status = verifying ? uiText("正在确认画布创建结果") : delivering && showProgress ? uiText("正在创建画布…")
    : canTake ? uiText("只读") : failed ? uiText("创建失败") : error ? uiText("连接异常") : undefined
  const notice = active && (canTake || failed || error) && <>
    {error && <Alert type="warning" message={error} />}
    {failed && <Alert type="error" showIcon message={uiText("创建画布失败，分镜成果已保留。")} />}
    {canTake && <Alert showIcon type="info"
      message={lost ? uiText("编辑权已转移，当前窗口只读，未保存的输入仍在此处。") : uiText("另一窗口正在编辑，当前窗口只读。")} />}
  </>
  const takeover = canTake && <Button type="link" onClick={() => take.current?.()}>{uiText("接管编辑")}</Button>
  return { readOnly, review, browsing: !!canTake, status, notice, takeover, deliver, verifying }
}
