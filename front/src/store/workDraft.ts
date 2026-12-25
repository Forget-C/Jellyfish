import { useIdentityStore } from './useCurrentUser'
import type { CurrentUser } from '../services/generated'

type DraftArea = 'person' | 'chapter' | 'simplification' | 'canvas' | 'card-clipboard' | 'storyboard'

function ownerPrefix(area: DraftArea, user: CurrentUser) {
  return `jellyfish:${area}:v1:owner:${encodeURIComponent(user.tenant_id)}:${encodeURIComponent(user.user_id)}:`
}

/** 项目、操作类型和实际对象共同定位一份工作稿，不含管理员或编辑资格。 */
export function workDraftPrefix(area: DraftArea, user: CurrentUser, projectId: string, instance?: string | null) {
  // 新实例不承接已删除对象的暂存、关闭状态或窗口锁。升级前对象保留原键。
  return ownerPrefix(area, user) + (instance ? 'instance:' + instance + ':' : '') + encodeURIComponent(projectId) + ':'
}

function storageFor(key: string) {
  const { user } = useIdentityStore.getState()
  if (user && (key.startsWith(ownerPrefix('person', user)) || key.startsWith(ownerPrefix('chapter', user)) || key.startsWith(ownerPrefix('canvas', user)))) return localStorage
  if (user && (key.startsWith(ownerPrefix('simplification', user)) || key.startsWith(ownerPrefix('card-clipboard', user)) || key.startsWith(ownerPrefix('storyboard', user)))) return sessionStorage
  throw new DOMException('Unknown draft owner', 'SecurityError')
}

export function workDraftKeys(prefix: string) {
  return Object.keys(storageFor(prefix)).filter(key => key.startsWith(prefix) && key.length > prefix.length)
}

/** 内容重复保存完整定位键，拒绝错放、跨范围或格式不兼容的暂存。 */
export function readWorkDraft(key: string) {
  const value = storageFor(key).getItem(key)
  if (value === null) return null
  const draft = JSON.parse(value)
  if (draft?.draftVersion !== 1 || draft.draftKey !== key) throw new SyntaxError('Invalid draft scope')
  return draft
}

/** 原子替换，空间不足或序列化失败时上一份记录仍在。 */
export function writeWorkDraft(key: string, content: object) {
  storageFor(key).setItem(key, JSON.stringify({ ...content, draftVersion: 1, draftKey: key }))
}

export function removeWorkDraft(key: string) {
  if (readWorkDraft(key)) storageFor(key).removeItem(key)
}
