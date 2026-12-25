import { useRef, useState, type RefObject } from 'react'

/** Keep the adjacent preview as a fallback before an unavailable file leaves the grid. */
export function useFileReturn(root: RefObject<HTMLDivElement>, reload: () => void) {
  const trigger = useRef<HTMLElement | null>(null)
  const linkedFile = useRef<string>()
  const scroll = useRef(0)
  const [unavailable, setUnavailable] = useState(false)
  const panel = () => root.current?.closest('.app-workspace-scroll')
  function remember(fileId?: string) {
    linkedFile.current = fileId
    setUnavailable(false)
    trigger.current = document.activeElement as HTMLElement
    scroll.current = panel()?.scrollTop ?? 0
  }
  function removed() {
    if (unavailable) return
    setUnavailable(true)
    const buttons = Array.from(root.current?.querySelectorAll<HTMLElement>('.file-preview-trigger, .project-resource-cover') ?? [])
    const index = buttons.findIndex(button => button === trigger.current)
    trigger.current = buttons[index + 1] ?? buttons[index - 1] ?? null
    reload()
  }
  function restore() {
    const container = panel()
    if (container) container.scrollTop = scroll.current
    if (linkedFile.current && !unavailable) {
      trigger.current = root.current?.querySelector<HTMLElement>(
        `[data-file-id="${CSS.escape(linkedFile.current)}"] .file-preview-trigger`,
      ) ?? null
    }
    trigger.current?.focus({ preventScroll: true })
    if (unavailable || linkedFile.current) trigger.current?.scrollIntoView({ block: 'nearest' })
  }
  return { unavailable, remember, removed, restore }
}
