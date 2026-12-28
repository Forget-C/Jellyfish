import { useEffect, useRef } from 'react'

/** 条件挂载的弹窗关闭即卸载，无法等待 Modal 退场回调。由仍在页面的入口恢复焦点。 */
export function useDialogTrigger(open: boolean) {
  const trigger = useRef<HTMLButtonElement>(null)
  const previous = useRef(open)
  useEffect(() => {
    if (previous.current && !open) trigger.current?.focus()
    previous.current = open
  }, [open])
  return trigger
}
