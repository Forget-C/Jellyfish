import { uiText } from '../../../../../uiText'
import { useContext, useEffect, useState } from 'react'
import { StudioChaptersService, type GenerationRequest } from '../../../../../services/generated'
import { useIdentityStore } from '../../../../../store/useCurrentUser'
import { ProjectReadOnly } from '../../../../../store/usePageAccess'
import { readWorkDraft, removeWorkDraft, workDraftPrefix, writeWorkDraft } from '../../../../../store/workDraft'
import { storyboardWriteRejected, xStoryboardWindow } from '../../../directing/storyboardWindow'

/** 超时或页面被关闭时保留原始请求，核实不能扩大到后来才就绪的场次。 */
export function useStoryboardSubmission(projectId: string, chapterId: string, draftId: string) {
  const user = useIdentityStore(state => state.user)
  const readOnly = useContext(ProjectReadOnly)
  const key = user ? workDraftPrefix('storyboard', user, projectId) + JSON.stringify([chapterId, draftId]) : ''
  const [pending, setPending] = useState<{ key: string; body: GenerationRequest }>()
  useEffect(() => {
    if (!key) return
    try {
      const body = readWorkDraft(key)?.body
      if (body?.request_id && Number.isInteger(body.revision)) setPending({ key, body })
    } catch { /* 暂存不可用时仍可从正式方案核对进度。 */ }
  }, [key])
  const clear = (request: GenerationRequest) => {
    setPending(current => current?.key === key && current.body.request_id === request.request_id ? undefined : current)
    try {
      if (readWorkDraft(key)?.body?.request_id === request.request_id) removeWorkDraft(key)
    } catch { /* 存储不可用时只在本页保留。 */ }
  }
  const send = async (requestBody: GenerationRequest, xStoryboardModel?: string) => {
    if (!key || readOnly) throw new Error(uiText('项目只读，可复制自己的输入。'))
    try { writeWorkDraft(key, { body: requestBody }) } catch { /* 不阻断发起。 */ }
    try {
      const response = await StudioChaptersService.generateChapterStoryboard({
        projectId, chapterId, draftId, xStoryboardWindow, xStoryboardModel, requestBody,
      })
      if (response.data) clear(requestBody)
      else setPending({ key, body: requestBody })
      return response
    } catch (error) {
      if (storyboardWriteRejected(error) && ![401, 403, 404].includes(error.status)) clear(requestBody)
      else setPending({ key, body: requestBody })
      throw error
    }
  }
  return { unknown: pending?.key === key ? pending.body : undefined, send }
}
