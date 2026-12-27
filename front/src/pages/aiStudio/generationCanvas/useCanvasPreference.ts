import { useEffect, useRef, useState } from 'react'
import { readWorkDraft } from '../../../store/workDraft'
import type { CanvasDocument } from '../../../services/generated'
import { canvasDraftKey, storeCanvasItem } from './canvasDraft'

/** 宿主按画布重新挂载。只保留浏览位置，不跨窗口同步或写入正式文档。 */
export function useCanvasPreference<T>(canvas: CanvasDocument, name: string, initial: T, valid: (value: T) => boolean) {
  const key = canvasDraftKey(canvas.project_id || '', canvas.id, 'browse:' + name)
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = readWorkDraft(key)?.value
      if (saved !== undefined && valid(saved)) return saved
    } catch { /* 损坏或不可读的缓存不影响打开画布。 */ }
    return initial
  })
  const original = useRef(value)
  useEffect(() => {
    if (original.current === value) return
    original.current = value
    try { storeCanvasItem(key, value) } catch { /* 存储受限时继续本次浏览。 */ }
  }, [key, original, value])
  return [value, setValue] as const
}
