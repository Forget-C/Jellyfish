import { createContext, useEffect, useState } from 'react'
import { ApiError, StudioChaptersService, StudioProjectsService } from '../services/generated'
import { loadCurrentUser, useIdentityStore } from './useCurrentUser'

type ProjectState = 'allowed' | 'readonly' | 'hidden'
export const PageAccessUnavailable = createContext(false)
export const ProjectReadOnly = createContext(false)

/** 重新进入窗口时核对原主体和当前项目。只读仍可查看自己的输入，不解除窗口锁。 */
export function usePageAccess(projectId?: string, checkOnEntry = false) {
  const identified = useIdentityStore(state => !!state.user)
  const [project, setProject] = useState<{ id: string; access: ProjectState }>()
  const [unavailable, setUnavailable] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    let checking = false
    const recheck = async (event?: Event) => {
      if (checking || (event?.type === 'visibilitychange' && document.hidden)) return
      if (!useIdentityStore.getState().user) return
      checking = true
      try {
        const actor = await loadCurrentUser(!!event || !!attempt)
        if (!active) return
        if (!actor) {
          setUnavailable(true)
          return
        }
        if (projectId) {
          let access: ProjectState = 'allowed'
          try {
            await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
            // 项目 OPERATE 包含所有写动作。这里只决定编辑提示，写入仍由业务接口核验。
            try {
              await StudioChaptersService.checkChapterCreation({ projectId })
            } catch (error) {
              if (!(error instanceof ApiError && error.status === 403)) throw error
              access = 'readonly'
            }
          } catch (error) {
            if (!(error instanceof ApiError && [401, 403, 404].includes(error.status))) throw error
            access = 'hidden'
          }
          if (active && useIdentityStore.getState().user === actor) setProject({ id: projectId, access })
        }
        if (active) setUnavailable(false)
      } catch {
        if (active) setUnavailable(true)
      } finally { checking = false }
    }
    // 独立场次画布直入时不能依赖下一次聚焦来发现只读权限。
    if (attempt || (identified && projectId && checkOnEntry)) void recheck()
    window.addEventListener('jellyfish-access-denied', recheck)
    window.addEventListener('focus', recheck)
    window.addEventListener('online', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      active = false
      window.removeEventListener('jellyfish-access-denied', recheck)
      window.removeEventListener('focus', recheck)
      window.removeEventListener('online', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [projectId, attempt, identified, checkOnEntry])
  return { hidden: project?.id === projectId && project?.access === 'hidden',
    readOnly: project?.id === projectId ? project?.access === 'readonly' : checkOnEntry && !!projectId,
    unavailable, retry: () => setAttempt(value => value + 1) }
}
