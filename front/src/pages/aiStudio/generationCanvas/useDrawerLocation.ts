import { useEffect, useRef, useState } from 'react'
import { useWorkbenchDetailsSlot } from '../../../components/workbench/WorkbenchDetails'

export type LocateFromDrawer = (id: string, reveal?: boolean, remember?: (restore: () => void) => void) => void

/** 暂时隐藏详情，保留筛选、分页和展开项。切换到另一详情后放弃这次返回。 */
export function useDrawerLocation(onLocate: LocateFromDrawer, close: () => void) {
  const active = useWorkbenchDetailsSlot()?.active
  const [origin, setOrigin] = useState<{ trigger: HTMLElement; slot?: string }>()
  const restore = useRef<() => void>()
  useEffect(() => {
    if (origin && active !== origin.slot) { setOrigin(undefined); close() }
  }, [active, origin, close])
  const locate = (id: string) => {
    setOrigin({ trigger: document.activeElement as HTMLElement, slot: active })
    onLocate(id, true, callback => { restore.current = callback })
  }
  const resume = () => {
    restore.current?.()
    restore.current = undefined
    setOrigin(undefined)
    requestAnimationFrame(() => origin?.trigger.focus({ preventScroll: true }))
  }
  return { suspended: !!origin, locate, resume, discard: () => setOrigin(undefined) }
}
