import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useIdentityStore } from '../../../../store/useCurrentUser'
import { readWorkDraft, removeWorkDraft, workDraftPrefix, writeWorkDraft } from '../../../../store/workDraft'
import type { ChapterRead } from '../../../../services/generated'

export function planDraftKey(chapter: ChapterRead, planId: string) {
  const { user } = useIdentityStore.getState()
  return user && workDraftPrefix('chapter', user, chapter.project_id, chapter.draft_instance_id)
    + 'plan:' + encodeURIComponent(chapter.id) + ':' + encodeURIComponent(planId) + ':'
}

export type Sharing = { common?: boolean; extra?: string[]; reason?: string }
export type DirectionEntry = { sharing?: Sharing; target: string; text: string; candidate?: { taskId: string; revision: number; basis: string; options: string[] } }

export type DirectionInput = DirectionEntry & { others?: DirectionEntry[] }

/** 各编辑区独立结清。只替换自己读过或刚写的记录，避免旧回执清掉别处续写。 */
export function usePlanDraft<T>(key: string | null, valid: (input: T) => boolean) {
  const [loaded] = useState(() => {
    try {
      const saved = key && readWorkDraft(key)
      if (!saved) return {}
      if (typeof saved.token !== 'string' || !valid(saved.input)) return { failed: true }
      return { token: saved.token as string, input: saved.input as T }
    } catch { return { failed: true } }
  })
  const token = useRef(loaded.token)
  const previous = useRef(JSON.stringify(loaded.input))
  const [failed, setFailed] = useState(!!loaded.failed)
  useLayoutEffect(() => {
    const check = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return
      if (token.current) setFailed(true)
    }
    window.addEventListener('storage', check)
    return () => window.removeEventListener('storage', check)
  }, [key])
  const persist = useCallback((input?: T) => {
    try {
      if (!key || readWorkDraft(key)?.token !== token.current) {
        setFailed(true)
        return
      }
      const serialized = JSON.stringify(input)
      if (serialized === previous.current) {
        setFailed(false)
        return
      }
      if (input) {
        const next = crypto.randomUUID()
        writeWorkDraft(key, { token: next, input })
        token.current = next
      } else if (token.current) {
        removeWorkDraft(key)
        token.current = undefined
      }
      previous.current = serialized
      setFailed(false)
    } catch { setFailed(true) }
  }, [key])
  return { restored: loaded.input, failed, persist }
}

export function useLossWarning(risk: boolean) {
  useLayoutEffect(() => {
    if (!risk) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [risk])
}
