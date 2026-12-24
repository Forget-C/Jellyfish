import { useLayoutEffect, useRef, useState } from 'react'
import type { DraftRead } from '../../../../../services/generated'

type View = {
  step: 'division' | 'configure' | 'progress'
  cross?: boolean
  context?: string
  scene?: string
}

function readView(key: string): View | undefined {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? undefined } catch { return undefined }
}

export function currentProgress(draft: DraftRead): View {
  if (draft.stage === 'division' || draft.analysis_task_id) return { step: 'division' }
  if (!draft.canvas_id) {
    const pending = draft.scenes.find(({ id }) => draft.expired_reference_ids?.includes(id) ||
      draft.object_task_ids?.[id] && !['empty', 'reviewed'].includes(draft.object_review_states?.[id] ?? ''))
    return { step: 'configure', scene: pending?.id }
  }
  const pending = draft.runs?.find(run => run.question || run.error || run.review_status === 'pending' || run.review_status === 'blocked')
  return { step: 'progress', scene: pending?.scene_id ?? draft.scenes.find(item => draft.stale_scene_ids?.includes(item.id))?.id }
}

/** 明确指定的目标必须仍属于这份草稿，只有普通浏览记录过期时才自动回到当前进度。 */
function resolveView(draft: DraftRead, params: URLSearchParams, saved?: View): View | undefined {
  if (draft.delivering) return { step: 'progress', scene: saved?.scene }
  const task = params.get('task')
  const question = params.get('question')
  const scene = params.get('scene')
  const context = params.get('context')
  const step = params.get('step')
  const exists = (id: string) => draft.scenes.some(item => item.id === id)
  if (scene && !exists(scene) || context && (!exists(context) || scene && context !== scene)) return
  if (task || question) {
    if (task && !question && !scene && !context && draft.analysis_task_id === task) return { step: 'division' }
    const objectScene = task && Object.keys(draft.object_task_ids ?? {}).find(id => draft.object_task_ids?.[id] === task)
    if (objectScene && !question && (!scene || scene === objectScene) && (!context || context === objectScene)) {
      return { step: 'configure', context: objectScene }
    }
    const run = draft.runs?.find(item => (!task || item.task_id === task) && (!question || item.question?.id === question || item.question?.independent?.some(card => card.id === question))
      && (!scene || scene === item.scene_id))
    if (!context && run) return { step: 'progress', scene: run.scene_id }
    if (task && !context && !question) {
      const prior = Object.values(draft.comparison_evidence ?? {}).find(item => item.task_id === task)
      if (prior && (!scene || scene === prior.scene_id)) return { step: 'progress', scene: prior.scene_id }
    }
    return
  }
  if (context) return draft.stage === 'configure'
    ? { step: step === 'progress' && draft.canvas_id ? 'progress' : 'configure', context } : undefined
  if (!step && !scene && saved && (!saved.scene || exists(saved.scene)) && (!saved.context || exists(saved.context))) {
    if (saved.step === 'configure' && draft.stage === 'configure') return { step: 'configure', scene: saved.context ?? saved.scene }
    if (saved.step === 'division'
      || saved.step === 'progress' && draft.canvas_id && draft.stage === 'configure') return saved
  }
  if (step === 'division' || draft.stage === 'division') return { step: 'division', scene: scene ?? undefined }
  if (step === 'configure' && params.has('cross')) return { step, cross: true, scene: scene ?? undefined }
  if (step === 'configure' || scene && !draft.canvas_id) return { step: 'configure', scene: scene ?? undefined }
  if (scene) return { step: 'progress', scene }
  if (step === 'progress' && draft.canvas_id && saved?.step === 'progress') return saved
  return currentProgress(draft)
}

export function useStoryboardLocation(project: string, chapter: string, draft: DraftRead | undefined, params: URLSearchParams) {
  const key = 'storyboard-view:' + JSON.stringify([project, chapter, draft?.id])
  // 仅地址变化时选取首次落点，后续任务轮询不会改变正在查看的场次。
  const initial = () => ({ key, params, saved: draft && resolveView(draft, params, params.has('step') ? undefined : readView(key)) })
  const [location, setLocation] = useState(initial)
  const changed = location.key !== key || location.params !== params
  const entry = changed ? initial() : location
  if (changed) setLocation(entry)
  const { saved } = entry
  const view = draft && !draft.delivered ? resolveView(draft, params, saved) : undefined
  const step = view?.step
  const scene = view?.scene
  const context = view?.context
  const cross = view?.cross
  const question = params.get('question')
  const taskId = draft?.runs?.find(run => run.scene_id === scene)?.task_id
  const reopen = step === 'progress' && !params.has('scene') && !params.has('task') && !question
  const wasDetail = useRef(false)
  const persisted = !!draft?.revision
  useLayoutEffect(() => {
    if (!step || !persisted) return
    try { localStorage.setItem(key, JSON.stringify({ step, scene, context, cross })) } catch { /* 本地存储不可用时按业务状态恢复。 */ }
  }, [key, persisted, step, scene, context, cross])
  useLayoutEffect(() => {
    if (!step) return
    if (cross) return
    if (step === 'configure' && !context) {
      if (scene && !wasDetail.current) document.getElementById('storyboard-scene-' + scene)?.focus({ preventScroll: true })
      return
    }
    const panel = document.querySelector<HTMLElement>('#storyboard-config .app-workspace-scroll')
    if (!panel) return
    const scrollKey = JSON.stringify([key, step, context, cross, scene, taskId])
    const target = question ? document.getElementById('storyboard-question-' + question)
      : scene && (document.getElementById('storyboard-run-' + scene) ?? document.getElementById('storyboard-scene-' + scene))
    if (target && !wasDetail.current && !reopen) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    } else {
      try { panel.scrollTop = Number(localStorage.getItem(scrollKey)) || 0 } catch { /* 无本地位置。 */ }
    }
    const remember = () => {
      try { localStorage.setItem(scrollKey, String(panel.scrollTop)) } catch { /* 不影响编辑。 */ }
    }
    panel.addEventListener('scroll', remember)
    return () => panel.removeEventListener('scroll', remember)
  }, [key, step, context, scene, cross, question, taskId, reopen])
  useLayoutEffect(() => {
    // 从详情返回时保留原阅读位置；主动换场时才滚动到选中项。
    const returning = wasDetail.current
    wasDetail.current = !!context || !!cross
    const list = document.querySelector<HTMLElement>('#storyboard-config .storyboard-range-items, #storyboard-config .storyboard-progress-list')
    if (!list) return
    const listKey = key + ':list'
    try { list.scrollTop = Number(localStorage.getItem(listKey)) || 0 } catch { /* 可继续切场。 */ }
    if (!returning) list.querySelector<HTMLElement>('[aria-current="true"], [aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
    const remember = () => {
      try { localStorage.setItem(listKey, String(list.scrollTop)) } catch { /* 不影响操作。 */ }
    }
    list.addEventListener('scroll', remember)
    return () => list.removeEventListener('scroll', remember)
  }, [key, step, context, scene, cross])
  return view
}
