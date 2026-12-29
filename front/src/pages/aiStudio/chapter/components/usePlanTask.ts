import { useLayoutEffect, useRef } from 'react'
import { FilmService, type TaskResultRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 离开方案仅停止本页查询，保留原任务和回执。 */
export function usePlanTask(onProgress?: (status: 'queued' | 'running') => void) {
  const t = useUiText()
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  return async (taskId: string, initial?: TaskResultRead | null) => {
    let data = initial
    while (active.current) {
      data ??= (await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })).data
      if (!active.current) return
      if (!data) throw new Error(t('读取任务失败'))
      if (data.status !== 'queued' && data.status !== 'running') return data
      onProgress?.(data.status)
      data = undefined
      await new Promise(resolve => window.setTimeout(resolve, 900))
    }
  }
}
