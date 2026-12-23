import { useIdentityStore } from '../../../../store/useCurrentUser'
import { StudioChaptersService } from '../../../../services/generated'
import { chapterCanvasLocation, chapterLocation } from '../../directing/chapterNavigation'

type Opened = { chapterId: string; id: string; kind: 'draft' | 'canvas' }
export function storageKey(projectId: string) {
  const { user } = useIdentityStore.getState()
  if (!user) return undefined
  return 'project-recent-canvases:' + JSON.stringify([user.tenant_id, user.user_id, projectId])
}

function historyFor(projectId: string): Opened[] {
  try {
    const key = storageKey(projectId)
    if (!key) return []
    const list = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(list) ? list.filter(item => typeof item?.chapterId === 'string' && typeof item.id === 'string' &&
      (item.kind === 'canvas' || item.kind === 'draft')) : []
  } catch { return [] }
}

export function rememberCanvas(projectId: string, opened: Opened) {
  try {
    const key = storageKey(projectId)
    if (!key) return
    const previous = historyFor(projectId).filter(item => item.id !== opened.id || item.kind !== opened.kind)
    localStorage.setItem(key, JSON.stringify([opened, ...previous]))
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
        href: chapterCanvasLocation(projectId, chapterId, focus) }
    } catch { /* 失效或无权访问时继续核对更早的记录。 */ }
  }
}
