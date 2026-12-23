import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { ApiError, UsersService, type CurrentUser } from '../services/generated'

interface IdentityState {
  user: Readonly<CurrentUser> | null
  status: 'initial' | 'loading' | 'ready' | 'unknown' | 'changed' | 'invalid'
}

export const useIdentityStore = create<IdentityState>(() => ({ user: null, status: 'initial' }))

let pending: Promise<Readonly<CurrentUser> | null> | undefined

/** 仅缓存本页已核实的身份。重试和并发入口共享请求，不使用本机偏好补身份。 */
export function loadCurrentUser(recheck = false): Promise<Readonly<CurrentUser> | null> {
  if (pending) return pending
  const { user, status } = useIdentityStore.getState()
  if (status === 'changed' || status === 'invalid') return Promise.resolve(null)
  if (!recheck && status !== 'initial') return Promise.resolve(user)
  pending = UsersService.getCurrentUser().then(({ data }) => {
    if (!data?.user_id?.trim() || !data.tenant_id?.trim() || !data.display_name?.trim()
      || typeof data.is_tenant_admin !== 'boolean') throw new Error('Invalid identity')
    if (user && (data.tenant_id !== user.tenant_id || data.user_id !== user.user_id)) {
      // 不在旧页面安装新用户。卸载订阅后重新进入工作区，隔离异步响应和模块内缓存。
      useIdentityStore.setState({ user: null, status: 'changed' })
      return null
    }
    useIdentityStore.setState({ user: Object.freeze(data), status: 'ready' })
    return data
  }).catch(error => {
    if (user && error instanceof ApiError && [401, 403].includes(error.status)) {
      useIdentityStore.setState({ user: null, status: 'invalid' })
    } else if (!user) {
      useIdentityStore.setState({ user: null, status: 'unknown' })
    }
    return null
  }).finally(() => { pending = undefined })
  // 接管时保留已核实页面及其锁，取得新身份后再决定是否切换编辑范围。
  if (!user) useIdentityStore.setState({ user: null, status: 'loading' })
  return pending
}

/** 账户菜单与设置使用同一份只读展示信息；业务授权仍由服务端判定。 */
export function useCurrentUser() {
  const { t } = useTranslation('settings')
  const { user, status } = useIdentityStore()
  useEffect(() => { void loadCurrentUser() }, [])
  const failed = status === 'unknown'
  const label = user
    ? `${user.display_name} · ${t(user.is_tenant_admin ? 'admin' : 'member')}`
    : t(failed ? 'unknown' : 'loading')
  return { user, label, failed, retry: () => { void loadCurrentUser(true) } }
}
