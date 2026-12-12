import { useState } from 'react'
import { ApiError, StudioChaptersService, type GenerationRequest } from '../../../../../services/generated'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'

/** 超时或页面被关闭时保留原始请求，核实不能扩大到后来才就绪的场次。 */
export function useStoryboardSubmission(projectId: string, chapterId: string, draftId: string) {
  const key = 'storyboard-submit:' + JSON.stringify([projectId, chapterId, draftId])
  const [unknown, setUnknown] = useState<GenerationRequest | undefined>(() => {
    try { return JSON.parse(sessionStorage.getItem(key) || 'null') ?? undefined } catch { return undefined }
  })
  const clear = () => {
    setUnknown(undefined)
    try { sessionStorage.removeItem(key) } catch { /* 存储不可用时只在本页保留。 */ }
  }
  const send = async (requestBody: GenerationRequest) => {
    try { sessionStorage.setItem(key, JSON.stringify(requestBody)) } catch { /* 不阻断发起。 */ }
    try {
      const response = await StudioChaptersService.generateChapterStoryboard({
        projectId, chapterId, draftId, xStoryboardWindow, requestBody,
      })
      if (response.data) clear()
      else setUnknown(requestBody)
      return response
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) clear()
      else setUnknown(requestBody)
      throw error
    }
  }
  return { unknown, send }
}
