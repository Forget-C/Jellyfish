import { type MutableRefObject, createContext, useContext, useLayoutEffect, useRef } from 'react'

export type DesignFocus = { part: string; target: string }
export const DesignLocation = createContext<{ location?: DesignFocus; last: MutableRefObject<DesignFocus | undefined> } | undefined>(undefined)

/** 只响应一次明确的定位操作，切换仍走编辑器原来的草稿保护。 */
export function useDesignFocus(part: string, choose: (target: string) => void, busy: boolean, target: string) {
  const context = useContext(DesignLocation)
  const location = context?.location
  const last = context?.last
  useLayoutEffect(() => {
    if (last && (target || last.current?.part === part)) last.current = target ? { part, target } : undefined
  }, [last, part, target])
  const handled = useRef<DesignFocus>()
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (location?.part !== part || location === handled.current || busy) return
    handled.current = location
    choose(location.target)
    section.current?.focus()
    section.current?.scrollIntoView({ block: 'start' })
  }, [location, part, choose, busy])
  return section
}
