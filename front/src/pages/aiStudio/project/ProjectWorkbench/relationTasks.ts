import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FilmService } from '../../../../services/generated'
import type { TaskEventRead, TaskStatus, TaskStatusRead } from '../../../../services/generated'

import { connectEventStream } from '../../../../services/eventStream'

export const CONSISTENCY_CHECK_RELATION_TYPE = 'consistency_check'
export const SCRIPT_OPTIMIZATION_RELATION_TYPE = 'script_optimization'
export const SCRIPT_SIMPLIFICATION_RELATION_TYPE = 'script_simplification'
export const CHARACTER_PORTRAIT_ANALYSIS_RELATION_TYPE = 'character_portrait_analysis'
export const PROP_INFO_ANALYSIS_RELATION_TYPE = 'prop_info_analysis'
export const SCENE_INFO_ANALYSIS_RELATION_TYPE = 'scene_info_analysis'
export const COSTUME_INFO_ANALYSIS_RELATION_TYPE = 'costume_info_analysis'

export type RelationTaskState = {
  taskId: string
  stage?: string
  status: TaskStatus
  progress: number
  cancelRequested: boolean
  startedAtTs?: number | null
  finishedAtTs?: number | null
  elapsedMs?: number | null
}


type AsyncTaskCreateLike = {
  task_id: string
  status: TaskStatus
}

type TaskCancelLike = {
  task_id?: string | null
  status?: TaskStatus | null
  cancel_requested?: boolean | null
}

type UseRelationTaskPollingOptions = {
  enabled?: boolean
  relationType: string
  relationEntityId?: string | null
  pollIntervalMs?: number
  streamEvents?: boolean
  onTaskSettled?: (taskId: string, finalTask?: RelationTaskState | null) => Promise<void> | void
}


export const RELATION_TASK_POLL_INTERVAL_MS = 2000

const ACTIVE_TASK_STATUSES: TaskStatus[] = ['queued', 'running']

export function isActiveTaskStatus(status?: TaskStatus | null): boolean {
  return !!status && ACTIVE_TASK_STATUSES.includes(status)
}

export function createRelationTaskState(
  data: AsyncTaskCreateLike,
  options?: { cancelRequested?: boolean },
): RelationTaskState {
  return {
    taskId: data.task_id,
    status: data.status,
    progress: data.status === 'succeeded' ? 100 : 0,
    cancelRequested: options?.cancelRequested ?? false,
  }
}

export function toRelationTaskStateFromStatusRead(
  data: Pick<
    TaskStatusRead,
    | 'task_id'
    | 'status'
    | 'stage'
    | 'progress'
    | 'cancel_requested'
    | 'started_at_ts'
    | 'finished_at_ts'
    | 'elapsed_ms'
  >,
): RelationTaskState {
  return {
    taskId: data.task_id,
    status: data.status,
    stage: data.stage,
    progress: data.progress ?? 0,
    cancelRequested: !!data.cancel_requested,
    startedAtTs: data.started_at_ts,
    finishedAtTs: data.finished_at_ts,
    elapsedMs: data.elapsed_ms,
  }
}

export function applyCancelToRelationTaskState(
  currentTask: RelationTaskState,
  data?: TaskCancelLike | null,
): RelationTaskState {
  return {
    taskId: data?.task_id || currentTask.taskId,
    status: (data?.status ?? currentTask.status) as TaskStatus,
    progress: currentTask.progress,
    cancelRequested: data?.cancel_requested ?? true,
    startedAtTs: currentTask.startedAtTs,
    finishedAtTs: currentTask.finishedAtTs,
    elapsedMs: currentTask.elapsedMs,
  }
}

export async function loadActiveRelationTask(
  relationType: string,
  relationEntityId: string,
): Promise<RelationTaskState | null> {
  const response = await FilmService.listTasksApiV1FilmTasksGet({
    targetType: relationType,
    targetId: relationEntityId,
    statuses: ['queued', 'running'],
    limit: 1,
  })
  const task = response.data?.items[0]
  return task ? toRelationTaskStateFromStatusRead(task) : null
}

async function loadTaskState(taskId: string): Promise<RelationTaskState | null> {
  const statusRes = await FilmService.getTaskStatusApiV1FilmTasksTaskIdStatusGet({ taskId })
  const data = statusRes.data
  if (!data) return null
  const taskState = toRelationTaskStateFromStatusRead(data)
  return taskState
}

export function useRelationTaskPolling({
  enabled = true,
  relationType,
  relationEntityId,
  pollIntervalMs = RELATION_TASK_POLL_INTERVAL_MS,
  streamEvents = false,
  onTaskSettled,
}: UseRelationTaskPollingOptions) {
  const [task, setTask] = useState<RelationTaskState | null>(null)
  const [settledTask, setSettledTask] = useState<RelationTaskState | null>(null)
  // Receipts can resolve after the editor has switched to another target.
  const scope = useMemo(() => ({ enabled, relationType, relationEntityId, open: false, revision: 0, settled: new Set<string>() }),
    [enabled, relationType, relationEntityId])
  const taskRef = useRef<RelationTaskState | null>(null)
  const onTaskSettledRef = useRef(onTaskSettled)

  useEffect(() => {
    onTaskSettledRef.current = onTaskSettled
  }, [onTaskSettled])

  const setTrackedTask = useCallback((next: RelationTaskState | null, expectedTaskId?: string) => {
    if (!scope.open || (expectedTaskId && taskRef.current?.taskId !== expectedTaskId)) return
    const id = next?.taskId ?? expectedTaskId
    if (id && scope.settled.has(id)) return
    scope.revision++
    const active = next && isActiveTaskStatus(next.status) ? next : null
    taskRef.current = active
    setTask(active)
    setSettledTask(active ? null : next)
    if (!active && id) {
      scope.settled.add(id)
      void Promise.resolve(onTaskSettledRef.current?.(id, next)).catch(() => undefined)
    }
  }, [scope])

  useEffect(() => {
    scope.open = scope.enabled
    taskRef.current = null
    setTask(null)
    setSettledTask(null)
    const revision = ++scope.revision
    if (scope.enabled && scope.relationEntityId) {
      void loadActiveRelationTask(scope.relationType, scope.relationEntityId).then(next => {
        if (scope.revision === revision) setTrackedTask(next)
      }).catch(() => undefined)
    }
    return () => { scope.open = false }
  }, [scope, setTrackedTask])

  const activeTaskId = task?.taskId

  useEffect(() => {
    if (!enabled || !activeTaskId) return
    if (streamEvents) {
      const stream = connectEventStream<TaskEventRead>({
        request: cursor => FilmService.taskEvents({ taskId: activeTaskId, cursor }),
        onEvent: event => {
          if (event.task_id === activeTaskId && event.type === 'task.status') {
            setTrackedTask(toRelationTaskStateFromStatusRead(event.payload as TaskStatusRead), activeTaskId)
          }
        },
      })
      return () => stream.close()
    }
    let cancelled = false
    const poll = async () => {
      try {
        const next = await loadTaskState(activeTaskId)
        if (!cancelled) setTrackedTask(next, activeTaskId)
      } finally {
        if (!cancelled && taskRef.current?.taskId === activeTaskId) schedule()
      }
    }
    const schedule = () => { timer = window.setTimeout(() => void poll().catch(() => undefined), pollIntervalMs) }
    let timer: number
    schedule()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [activeTaskId, enabled, streamEvents, pollIntervalMs, setTrackedTask])

  return { task, settledTask, setTrackedTask }
}

export function useCancelableRelationTask(options: UseRelationTaskPollingOptions) {
  const { task, settledTask, setTrackedTask } = useRelationTaskPolling(options)

  const trackTaskData = useCallback(
    (data: AsyncTaskCreateLike | null | undefined, taskOptions?: { cancelRequested?: boolean }) => {
      if (!data) return null
      const nextTask = createRelationTaskState(data, taskOptions)
      setTrackedTask(nextTask)
      return nextTask
    },
    [setTrackedTask],
  )

  const applyCancelData = useCallback(
    (data?: TaskCancelLike | null) => {
      if (!task) return null
      const nextTask = applyCancelToRelationTaskState(task, data)
      setTrackedTask(nextTask, task.taskId)
      return nextTask
    },
    [setTrackedTask, task],
  )

  return {
    task,
    settledTask,
    setTrackedTask,
    trackTaskData,
    applyCancelData,
  }
}
