import { StudioChaptersService, type ProjectUpdates } from '../../../../services/generated'

/** 发生网络中断时先查原请求，避免把未知结果当作失败再写一次。 */
export async function publishUpdates(chapterId: string, projectId: string, requestBody: ProjectUpdates) {
  const scope = { chapterId, projectId }
  const response = await StudioChaptersService.publishChapterUpdates({ ...scope, requestBody })
    .catch(() => StudioChaptersService.chapterUpdateReceipt({ ...scope, requestId: requestBody.request_id }))
  if (!response.data) throw new Error()
  return response.data
}
