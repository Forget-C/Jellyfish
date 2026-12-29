import { type MutableRefObject, createContext, useContext, useLayoutEffect, useRef } from 'react'

export type DesignFocus = { part: string; target: string; promptId?: string }
export const DesignLocation = createContext<{
  location?: DesignFocus
  prepareDelivery?: (sceneId: string) => void
  prepareStoryboard?: (part: 'draft' | 'add-shot' | 'split-shot' | 'merge-shots', target: string) => void
  last: MutableRefObject<DesignFocus | undefined>
} | undefined>(undefined)

/** 只响应一次明确的定位操作，切换仍走编辑器原来的草稿保护。 */
export function useDesignFocus(part: string, choose: (target: string, promptId?: string) => void, busy: boolean, target: string) {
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
    choose(location.target, location.promptId)
    section.current?.focus()
    section.current?.scrollIntoView({ block: 'start' })
  }, [location, part, choose, busy])
  return section
}

// 同一镜头的不同拍法可有同名位置，定位须完整匹配当前正文。
export function promptInputId(shot: string, approach: string, position: string, purpose: string) {
  return ['plan-prompt', shot, approach, position, purpose].map(encodeURIComponent).join(':')
}
