import { useIdentityStore } from '../../../store/useCurrentUser'
import { readWorkDraft, removeWorkDraft, workDraftPrefix, writeWorkDraft } from '../../../store/workDraft'

/** 只在已加载对应画布的页面内使用。锁、草稿和审批资格彼此独立。 */
export function canvasDraftKey(projectId: string, canvasId: string, part: string) {
  const { user } = useIdentityStore.getState()
  if (!user) throw new DOMException('Unknown canvas owner', 'SecurityError')
  return workDraftPrefix('canvas', user, projectId) + encodeURIComponent(canvasId) + ':' + part
}

export function readLegacyCanvasItem(key: string) {
  const { user } = useIdentityStore.getState()
  if (user?.tenant_id !== 'default' || user.user_id !== 'admin' || !user.is_tenant_admin) return null
  return localStorage.getItem(key)
}

/** 旧项必须先经过调用方的格式与对象校验。写失败、回读不符或另一个窗口更新时保留旧项。 */
export function adoptCanvasItem(key: string, legacy: string, raw: string, value: object) {
  const current = readWorkDraft(key)
  if (!current) writeWorkDraft(key, value)
  const stored = readWorkDraft(key)
  if (JSON.stringify(stored) === JSON.stringify({ ...value, draftVersion: 1, draftKey: key }) &&
      readLegacyCanvasItem(legacy) === raw) localStorage.removeItem(legacy)
}

export function readCanvasItem<T>(key: string, legacy: string, valid: (value: T) => boolean): T | undefined {
  const current = readWorkDraft(key)
  if (current) return valid(current.value) ? current.value : undefined
  const raw = readLegacyCanvasItem(legacy)
  if (!raw) return
  const value = JSON.parse(raw)
  if (!valid(value)) return
  try { adoptCanvasItem(key, legacy, raw, { value }) } catch { /* 旧项仍可再次取回。 */ }
  return value
}

export function storeCanvasItem(key: string, value?: unknown) {
  if (value === undefined) removeWorkDraft(key)
  else writeWorkDraft(key, { value })
}
