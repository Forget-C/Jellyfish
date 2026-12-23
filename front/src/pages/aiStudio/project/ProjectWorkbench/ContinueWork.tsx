import { useIdentityStore } from '../../../../store/useCurrentUser'
import { Button } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUiText } from '../../../../uiText'
import { chapterLocation } from '../../directing/chapterNavigation'
import { recentCanvas, storageKey } from './recentCanvas'

export function ContinueWork({ projectId, hasChapters }: { projectId: string; hasChapters: boolean }) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const ready = useIdentityStore(state => state.status === 'ready')
  const browsing = params.has('canvases')
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof recentCanvas>>>()
  useEffect(() => {
    if (browsing || !ready) return
    let active = true
    const refresh = () => void recentCanvas(projectId).then(value => { if (active) setRecent(value) })
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key === storageKey(projectId)) refresh()
    }
    refresh()
    window.addEventListener('storage', changed)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('storage', changed)
      window.removeEventListener('focus', refresh)
    }
  }, [projectId, browsing, ready])
  const label = recent ? uiText("继续工作 · {{name}} · {{status}}", {
    name: recent.name, status: recent.draft ? uiText("创建中") : uiText("已交付"),
  }) : hasChapters ? uiText("查看章节") : uiText("创建第一章")
  const open = async () => {
    const target = await recentCanvas(projectId)
    navigate(target?.href ?? chapterLocation(projectId) + (hasChapters ? '' : '&create=1'))
  }
  return <Button type="primary" title={label} aria-label={label} onClick={() => void open()}>
    <span className="project-continue-work">{label}</span>
  </Button>
}
