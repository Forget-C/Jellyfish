import { uiText } from '../../../uiText'
import { useEffect, useRef, useState } from 'react'
import { type NavigateFunction } from 'react-router-dom'
import { StudioChaptersService, type TaskSourceRead } from '../../../services/generated'
import { chapterCanvasLocation, chapterLocation } from '../directing/chapterNavigation'
import { generationCanvasLocation } from '../generationCanvas/navigation'
import { StudioEntitiesApi } from '../../../services/studioEntities'
import type { TaskUiItem } from './taskUiStore'

type ResolvedTaskMeta = {
  sourceLabel?: string | null
  sourceType?: string
  navigateTo?: string | null
}

/** 将服务端已验证的轻量来源映射为页面入口，不再逐条请求业务详情。 */
function sourceMeta(source: TaskSourceRead | null | undefined, task: TaskUiItem): ResolvedTaskMeta {
  if (!source) return {}
  const { kind, id, project_id: projectId, chapter_id: chapterId } = source
  let navigateTo: string | null = null
  if (kind === 'shooting_direction' && projectId && chapterId) {
    const query = new URLSearchParams({ tab: 'chapters', canvases: chapterId, prepare: id, directionTask: task.taskId })
    navigateTo = '/projects/' + encodeURIComponent(projectId) + '?' + query
  }
  else if (kind.startsWith('storyboard_') && projectId && chapterId) {
    const query = new URLSearchParams({ tab: 'chapters', canvases: chapterId, draft: id, task: task.taskId })
    if (source.scene_id) query.set('scene', source.scene_id)
    if (source.question_id) query.set('question', source.question_id)
    if (kind === 'storyboard_draft') query.set('step', 'progress')
    navigateTo = '/projects/' + encodeURIComponent(projectId) + '?' + query
  }
  else if (kind === 'chapter_draft' && projectId) {
    navigateTo = chapterLocation(projectId) + '&' + new URLSearchParams({ newDraft: id, sourceTask: task.taskId })
  }
  else if (kind === 'chapter' && projectId) {
    const query = new URLSearchParams({ edit: id })
    if (task.relationType === 'chapter_draft_analysis' || task.relationType && CHAPTER_RELATION_TYPES.has(task.relationType)) query.set('sourceTask', task.taskId)
    navigateTo = chapterLocation(projectId) + '&' + query
  }
  else if (kind === 'sequence' && projectId && chapterId) navigateTo = chapterLocation(projectId, chapterId)
  else if (kind === 'appearance_candidate' && projectId) navigateTo = `/projects/${encodeURIComponent(projectId)}?tab=actors&candidateTask=${encodeURIComponent(task.taskId)}`
  else if (kind === 'project') navigateTo = `/projects/${id}`
  else if (kind === 'character' && projectId) navigateTo = `/projects/${projectId}/roles/${id}/edit`
  else if (kind === 'generation_canvas' && source.canvas_id) {
    const query = new URLSearchParams({ canvas: source.canvas_id })
    if (source.run_id) query.set('run', source.run_id)
    if (source.node_id) query.set('node', source.node_id)
    if (source.check_card_id) query.set('check', source.check_card_id)
    if (source.check_report_id) query.set('report', source.check_report_id)
    query.delete('canvas')
    navigateTo = projectId && chapterId && source.sequence_id
      ? `/projects/${projectId}/chapters/${chapterId}/sequences/${source.sequence_id}/canvas-workbench?canvas=${source.canvas_id}&${query}`
      : projectId && chapterId
        ? `${chapterCanvasLocation(projectId, chapterId, source.canvas_id)}${query.size ? '?' + query : ''}`
        : !projectId ? generationCanvasLocation(source.canvas_id, query) : null
  }
  else if (kind === 'deleted_canvas') navigateTo = null
  else if (kind === 'experiment_session') navigateTo = `/lab?session=${encodeURIComponent(id)}`
  else navigateTo = ASSET_EDIT_PATH_BUILDERS[`${kind}_image`]?.(id) ?? null
  return { sourceLabel: source.title, navigateTo }
}

const CHAPTER_RELATION_TYPES = new Set([
  'chapter_analysis',
  'consistency_check',
  'script_optimization',
  'script_simplification',
])

const ASSET_EDIT_PATH_BUILDERS: Record<string, (id: string) => string> = {
  actor_image: (id) => `/assets/actors/${id}/edit`,
  scene_image: (id) => `/assets/scenes/${id}/edit`,
  prop_image: (id) => `/assets/props/${id}/edit`,
  costume_image: (id) => `/assets/costumes/${id}/edit`,
}

const ASSET_ENTITY_TYPES: Record<string, 'actor' | 'scene' | 'prop' | 'costume'> = {
  actor_image: 'actor',
  scene_image: 'scene',
  prop_image: 'prop',
  costume_image: 'costume',
}

function metaKeyForTask(task: TaskUiItem): string | null {
  if (task.navigateRelationType && task.navigateRelationEntityId) {
    return `${task.navigateRelationType}:${task.navigateRelationEntityId}`
  }
  if (task.relationType && task.relationEntityId) {
    return `${task.relationType}:${task.relationEntityId}`
  }
  return null
}

async function resolveTaskMeta(task: TaskUiItem): Promise<ResolvedTaskMeta | null> {
  const relationType = task.navigateRelationType ?? task.relationType
  const relationEntityId = task.navigateRelationEntityId ?? task.relationEntityId

  if (relationType && relationEntityId && CHAPTER_RELATION_TYPES.has(relationType)) {
    const res = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({
      chapterId: relationEntityId,
    })
    const chapter = res.data
    if (!chapter) return null
    return {
      sourceType: '章节', sourceLabel: chapter.title || relationEntityId,
      navigateTo: chapterLocation(chapter.project_id) + '&edit=' + encodeURIComponent(chapter.id),
    }
  }

  if (relationType && relationEntityId && ['actor', 'scene', 'prop', 'costume', 'character'].includes(relationType)) {
    const entityType = relationType as 'actor' | 'scene' | 'prop' | 'costume' | 'character'
    try {
      const res = await StudioEntitiesApi.get(entityType, relationEntityId)
      const data = res.data as Record<string, unknown> | null
      const name = typeof data?.name === 'string' ? data.name.trim() : ''
      const projectId = typeof data?.project_id === 'string' ? data.project_id.trim() : ''
      const labelPrefix =
        entityType === 'actor'
          ? '演员'
          : entityType === 'scene'
            ? '场景'
            : entityType === 'prop'
              ? '道具'
              : entityType === 'costume'
                ? '服装'
                : '角色'
      const navigateTo =
        entityType === 'character'
          ? projectId
            ? `/projects/${projectId}/roles/${relationEntityId}/edit`
            : null
          : entityType === 'actor'
            ? `/assets/actors/${relationEntityId}/edit`
            : entityType === 'scene'
              ? `/assets/scenes/${relationEntityId}/edit`
              : entityType === 'prop'
                ? `/assets/props/${relationEntityId}/edit`
                : `/assets/costumes/${relationEntityId}/edit`
      return {
        sourceType: labelPrefix, sourceLabel: name || relationEntityId,
        navigateTo,
      }
    } catch {
      const navigateTo =
        entityType === 'character'
          ? null
          : entityType === 'actor'
            ? `/assets/actors/${relationEntityId}/edit`
            : entityType === 'scene'
              ? `/assets/scenes/${relationEntityId}/edit`
              : entityType === 'prop'
                ? `/assets/props/${relationEntityId}/edit`
                : `/assets/costumes/${relationEntityId}/edit`
      return {
        sourceLabel: `${relationType}：${relationEntityId}`,
        navigateTo,
      }
    }
  }

  if (relationEntityId?.includes(':')) {
    const [assetRelationType, assetId] = relationEntityId.split(':', 2)
    const entityType = ASSET_ENTITY_TYPES[assetRelationType]
    const buildPath = ASSET_EDIT_PATH_BUILDERS[assetRelationType]
    if (!entityType || !buildPath || !assetId) return null

    try {
      const res = await StudioEntitiesApi.get(entityType, assetId)
      const data = res.data as Record<string, unknown> | null
      const name = typeof data?.name === 'string' ? data.name.trim() : ''
      const labelPrefix =
        entityType === 'actor'
          ? '演员'
          : entityType === 'scene'
            ? '场景'
            : entityType === 'prop'
              ? '道具'
              : '服装'
      return {
        sourceType: labelPrefix, sourceLabel: name || assetId,
        navigateTo: buildPath(assetId),
      }
    } catch {
      return {
        sourceLabel: `${assetRelationType}：${assetId}`,
        navigateTo: buildPath(assetId),
      }
    }
  }

  return null
}

/** 按来源复用导航信息，单项解析完成不会丢弃同批其他请求的结果。 */
export function useResolvedTaskCenterTasks(
  tasks: TaskUiItem[],
  navigate: NavigateFunction,
): TaskUiItem[] {
  const [metaMap, setMetaMap] = useState<Record<string, ResolvedTaskMeta>>({})
  const loadingKeysRef = useRef<Set<string>>(new Set())

  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {

    tasks.forEach((task) => {
      if (task.sourceResolved) return
      const effectiveRelationType = task.navigateRelationType ?? task.relationType
      const effectiveRelationEntityId = task.navigateRelationEntityId ?? task.relationEntityId
      if ((task.sourceLabel && task.onNavigate) || !effectiveRelationType || !effectiveRelationEntityId) {
        return
      }
      const key = metaKeyForTask(task)
      if (!key || metaMap[key] || loadingKeysRef.current.has(key)) return
      loadingKeysRef.current.add(key)
      void resolveTaskMeta(task)
        .then((meta) => {
          if (!mountedRef.current) return
          setMetaMap((current) => ({
            ...current,
            [key]: meta ?? {},
          }))
        })
        .catch(() => {
          // 来源已删除或暂时不可用时保留任务历史，不产生未处理异常或重复请求循环。
          if (mountedRef.current) setMetaMap((current) => ({ ...current, [key]: {} }))
        })
        .finally(() => {
          loadingKeysRef.current.delete(key)
        })
    })

  }, [metaMap, tasks])

  return tasks.map((task) => {
        if (task.sourceResolved) {
          const meta = sourceMeta(task.source, task)
          return {
            ...task,
            sourceLabel: meta.sourceLabel ?? (task.taskKind === 'shooting_direction' ? uiText('方案已删除或无权访问') : null),
            onNavigate: meta.navigateTo ? () => navigate(meta.navigateTo!) : null,
          }
        }
        const key = metaKeyForTask(task)
        const meta = key ? metaMap[key] : undefined
        return {
          ...task,
          sourceLabel: task.sourceLabel ?? (meta?.sourceType ? uiText("{{type}}：{{name}}", { type: uiText(meta.sourceType), name: meta.sourceLabel }) : meta?.sourceLabel) ?? null,
          onNavigate:
            task.onNavigate ??
            (meta?.navigateTo
              ? () => {
                  navigate(meta.navigateTo!)
                }
              : null),
        }
      })
}
