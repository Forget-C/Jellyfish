import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import type { CandidateQuery } from '../../../../../services/generated'

type Reading = { top: number; row?: string; label?: string; selected?: string }
const readings = new Map<string, Reading>()

/** Keep search text out of shared links. History stores filters, never identity payloads. */
export function useStoryNavigation(projectId: string, ready: boolean, selected?: string) {
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const key = projectId + ':' + location.key
  const reading = useNavigationType() === 'POP' ? readings.get(key) : undefined
  const identity = params.get('identity') ?? (location.state?.story?.action === 'new' ? reading?.selected ?? null : null)
  const grid = useRef<HTMLDivElement>(null)
  const restored = useRef(false)
  const state = location.state?.story
  const query: CandidateQuery = state?.projectId === projectId ? state.query : {}

  useLayoutEffect(() => {
    const root = grid.current
    const panel = root?.closest<HTMLElement>('.project-workbench-content')
    if (!ready || !root || !panel) return
    const target = reading?.row
      ? Array.from(root.querySelectorAll<HTMLElement>('[data-identity]')).find(el => el.dataset.identity === reading.row)
      : reading?.label
        ? Array.from(root.querySelectorAll<HTMLElement>('[aria-label]')).find(el => el.ariaLabel === reading.label)
        : identity ? root.querySelector<HTMLElement>('fieldset label input') : null
    if (!restored.current) {
      restored.current = true
      panel.scrollTop = reading?.top ?? 0
      target?.focus({ preventScroll: true })
    }
    return () => {
      const active = document.activeElement as HTMLElement | null
      const focus = active && root.contains(active) ? active : null
      if (readings.size >= 64) readings.delete(readings.keys().next().value)
      readings.set(key, { top: panel.scrollTop, selected, row: focus?.dataset.identity, label: focus?.ariaLabel ?? undefined })
    }
  }, [ready, identity, key, reading, selected])

  function visit(next: CandidateQuery, id?: string, action?: 'new' | 'removed') {
    const search = new URLSearchParams(location.search)
    // List transitions also change the URL so WorkspaceDrafts blocks Back between searches.
    search.delete('list')
    search.delete('identity')
    if (id) search.set('identity', id)
    else search.set('list', location.key)
    navigate({ search: search.toString() }, { state: { story: { projectId, query: next, action } } })
  }
  return { grid, query, visit, identity, previous: reading?.selected, action: state?.projectId === projectId ? state.action : undefined }
}
