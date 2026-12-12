import { StudioChaptersService } from '../../../../services/generated'
import { chapterLocation } from '../../directing/chapterNavigation'

type Opened = { chapterId: string; id: string; kind: 'draft' | 'canvas' }
export const storageKey = (projectId: string) => 'project-recent-canvases:' + projectId

function historyFor(projectId: string): Opened[] {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey(projectId)) || '[]')
    return Array.isArray(list) ? list.filter(item => typeof item?.chapterId === 'string' && typeof item.id === 'string' &&
      (item.kind === 'canvas' || item.kind === 'draft')) : []
  } catch { return [] }
}

export function rememberCanvas(projectId: string, opened: Opened) {
  try {
    const previous = historyFor(projectId).filter(item => item.id !== opened.id || item.kind !== opened.kind)
    localStorage.setItem(storageKey(projectId), JSON.stringify([opened, ...previous]))
  } catch { /* 本地存储不可用时仍可浏览章节。 */ }
}

export async function recentCanvas(projectId: string) {
  for (const { chapterId, id, kind } of historyFor(projectId)) {
    try {
      const scope = { projectId, chapterId }
      let focus = id
      if (kind === 'draft') {
        const { data } = await StudioChaptersService.storyboardDraft({ ...scope, draftId: id })
        if (!data) continue
        if (!data.delivered) return { name: data.name, draft: true,
          href: chapterLocation(projectId) + '&' + new URLSearchParams({ canvases: chapterId, draft: id }) }
        if (!data.canvas_id) continue
        focus = data.canvas_id
      }
      const { data } = await StudioChaptersService.chapterCanvasList({ ...scope, focus })
      const canvas = data?.items.find(item => item.id === focus)
      if (canvas) return { name: canvas.name, draft: false,
        href: `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/canvases/${encodeURIComponent(focus)}` }
    } catch { /* 失效或无权访问时继续核对更早的记录。 */ }
  }
}
