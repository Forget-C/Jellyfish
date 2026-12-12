type ChapterBrowse = { query?: string; top?: number; sourceTop?: number; page?: number }

/** 浏览记忆按项目和章节隔离，不保存原文或未保存修改。 */
export function readChapterBrowse(projectId: string, chapterId = ''): ChapterBrowse {
  try {
    const value = JSON.parse(sessionStorage.getItem(`chapter-browse:${JSON.stringify([projectId, chapterId])}`) || '{}')
    return { page: Number.isInteger(value?.page) && value.page > 0 ? value.page : undefined,
      query: typeof value?.query === 'string' ? value.query : undefined,
      sourceTop: Number.isFinite(value?.sourceTop) && value.sourceTop >= 0 ? value.sourceTop : undefined,
      top: Number.isFinite(value?.top) && value.top >= 0 ? value.top : undefined }
  } catch { return {} }
}

export function saveChapterBrowse(projectId: string, chapterId: string, value: ChapterBrowse) {
  try { sessionStorage.setItem(`chapter-browse:${JSON.stringify([projectId, chapterId])}`, JSON.stringify({ ...readChapterBrowse(projectId, chapterId), ...value })) } catch { /* 存储受限时仍可浏览。 */ }
}

export function chapterLocation(projectId: string, chapterId?: string): string {
  const query = new URLSearchParams({ tab: 'chapters' })
  if (chapterId) query.set('canvases', chapterId)
  return `/projects/${encodeURIComponent(projectId)}?${query}`
}

export function chapterCanvasLocation(projectId: string, chapterId: string, canvasId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/canvases/${encodeURIComponent(canvasId)}`
}
