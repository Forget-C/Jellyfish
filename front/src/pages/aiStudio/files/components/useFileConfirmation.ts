import { useRef } from 'react'
import { ApiError, StudioFilesService } from '../../../../services/generated'

// 同一次确认只使用一个请求号。网络中断后先查回执，仍未登记时才允许用户重试。
export function useFileConfirmation(fileId: string, action: 'join' | 'remove') {
  const pending = useRef<{ fileId: string; projectId: string; requestId: string } | null>(null)
  return async (projectId: string) => {
    const last = pending.current
    const retry = last?.fileId === fileId && last.projectId === projectId
    const intent = retry ? last : { fileId, projectId, requestId: crypto.randomUUID() }
    pending.current = intent
    async function verify() {
      const { data } = await StudioFilesService.fileProjectResult({ ...intent, action })
      if (!data) throw new Error()
      pending.current = null
      return data
    }
    if (retry) {
      try {
        return await verify()
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
    }
    try {
      if (action === 'join') await StudioFilesService.joinFileProject(intent)
      else await StudioFilesService.removeFileProject(intent)
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409, 410, 422].includes(error.status)) {
        pending.current = null
        throw error
      }
    }
    return verify().catch(() => null)
  }
}
