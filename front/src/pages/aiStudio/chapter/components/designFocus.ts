import { createContext, useContext, useLayoutEffect, useRef } from 'react'

export type DesignFocus = { part: string; target: string }
export const DesignLocation = createContext<DesignFocus | undefined>(undefined)

/** 只响应一次明确的定位操作，切换仍走编辑器原来的草稿保护。 */
export function useDesignFocus(part: string, choose: (target: string) => void, busy: boolean) {
  const location = useContext(DesignLocation)
  const handled = useRef<DesignFocus>()
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (location?.part !== part || location === handled.current) return
    handled.current = location
    if (!busy) choose(location.target)
    section.current?.focus()
    section.current?.scrollIntoView({ block: 'start' })
  }, [location, part, choose, busy])
  return section
}
