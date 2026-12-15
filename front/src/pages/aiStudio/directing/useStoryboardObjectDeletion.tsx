import { Button, message } from 'antd'
import { useEffect, useId, useRef } from 'react'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type CrossSceneItem, type DraftRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { xStoryboardWindow } from './storyboardWindow'
import { candidateChanged } from './useCandidateEdits'
import { useStoryboardImpact } from './useStoryboardImpact'

/** 单场和全场都按原成员与来源批次核对，更新候选随正式对象一并删除。 */
export function useStoryboardObjectDeletion(projectId: string, chapterId: string, draft: DraftRead, onUpdate: (data: DraftRead) => void) {
  const uiText = useUiText()
  const confirmImpact = useStoryboardImpact(draft)
  const toast = useId()
  const revision = useRef<number>()
  useEffect(() => () => { message.destroy(toast) }, [toast])
  useEffect(() => {
    if (revision.current && draft.revision > revision.current) message.destroy(toast)
  }, [draft.revision, toast])
  return async (item: CrossSceneItem, modified = false) => {
    const scene = item.scene_id
    const key = item.candidate.id
    const previous = draft.contexts?.[scene]?.objects?.find(obj => obj.id === key)
    const staged = candidateChanged(draft.candidate_edits?.[scene]?.items[key])
    const loss = previous && !item.adopted ? uiText("本次更新将一并移除，保留其他候选和项目资源。")
      : previous ? uiText("只删除本场对象及其关联，保留项目资源与其他成员。")
      : uiText(staged ? "只删除此候选及其暂存修改，保留其他成员和项目资源。" : "只删除此候选，保留其他成员和项目资源。")
    const warning = modified ? loss + ' ' + uiText("此对象的未保存修改也将丢弃。") : loss
    const name = draft.scenes.find(row => row.id === scene)?.title + ' · ' + (previous?.name || item.candidate.name)
    const quick = !previous && !staged && !modified
    if (!quick && !await confirmImpact(previous ? [scene] : [], undefined, warning, undefined, {
      title: uiText("删除对象 · {{name}}", { name }), okText: uiText("确认删除"),
    })) return
    const location = { projectId, chapterId, draftId: draft.id }
    const submit = async (undo = false) => {
      const version = draft.revision + (undo ? 1 : 0)
      const send = () => StudioChaptersService.saveStoryboardContext({
        ...location, xStoryboardWindow, requestBody: {
          revision: version, expected_impact: previous ? draft.object_impact : undefined, scene_id: scene,
          object_id: key, object_task: item.task_id,
          ...(previous ? { scope: 'remove_object' as const }
            : { scope: 'object' as const, object_action: undo ? 'undo_discard' as const : 'discard' as const, choices: { [key]: null } }),
        },
      })
      return send().catch(async cause => {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        const { data: latest } = await StudioChaptersService.storyboardCrossSceneObjects(location)
        if (latest?.revision !== version + 1) throw cause
        return send()
      })
    }
    const restore = async () => {
      message.destroy(toast)
      try {
        const { data } = await submit(true)
        if (data) onUpdate(data)
      } catch (cause) { void message.error(apiErrorMessage(cause)) }
    }
    return async () => {
      const result = await submit()
      if (quick && result.data) {
        revision.current = result.data.revision
        void message.success({ key: toast, duration: 5, content: <>
          {uiText("已删除「{{name}}」", { name: item.candidate.name })}
          <Button type="link" size="small" aria-label={uiText("撤销")} onClick={() => void restore()}>{uiText("撤销")}</Button>
        </> })
      }
      return result
    }
  }
}
