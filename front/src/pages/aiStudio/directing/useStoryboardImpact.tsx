import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { Modal } from 'antd'
import type { DraftRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'

/** 自动保存与人工核对共用同一份承接和等待授权范围。 */
export function storyboardImpact(draft: DraftRead, changed: string[], toggled = new Set<string>()) {
  const affected = new Set(changed)
  const direct: string[] = []
  const dependent: string[] = []
  const retained: string[] = []
  const revoked: string[] = []
  let running = false
  const selected = new Set(draft.scenes.filter(scene => scene.selected).map(scene => scene.id))
  for (const scene of draft.scenes) {
    const linked = scene.predecessor_id && affected.has(scene.predecessor_id) &&
      (selected.has(scene.predecessor_id) || !scene.continuity_text)
    if (linked) affected.add(scene.id)
    const selectionLinked = scene.predecessor_id && toggled.has(scene.predecessor_id)
    if (selectionLinked) toggled.add(scene.id)
    // 选择变化沿承接链撤销等待授权，即使后场尚无保留成果也要核对。
    const revoke = draft.waiting_scene_ids?.includes(scene.id) && (affected.has(scene.id) || toggled.has(scene.id))
    if (revoke) revoked.push(scene.title)
    if (!draft.retained_scene_ids?.includes(scene.id) && !revoke) continue
    const group = changed.includes(scene.id) || (revoke && !linked && !selectionLinked) ? direct : linked || revoke ? dependent : retained
    if (group !== retained && draft.runs?.some(run => run.scene_id === scene.id && ['running', 'queued'].includes(run.status))) running = true
    group.push(scene.title)
  }
  return { direct, dependent, retained, revoked, running, requiresReview: !!(direct.length || dependent.length) }
}

export const StoryboardReadOnly = createContext(false)

type ImpactOptions = {
  toggled?: Set<string>
  loss?: string
  proposed?: DraftRead['scenes']
  title?: string
  okText?: string
  details?: React.ReactNode
}

/** 只读直接拒绝。新核对、卸载、草稿或修订切换、读写状态变化均取消旧确认并返回 false。 */
export function useStoryboardImpact(draft: DraftRead) {
  const uiText = useUiText()
  const readOnly = useContext(StoryboardReadOnly)
  const cancel = useRef<() => void>()
  useLayoutEffect(() => () => cancel.current?.(), [readOnly, draft.id, draft.revision])
  return (changed: string[], { toggled = new Set<string>(), loss = '', proposed, ...labels }: ImpactOptions = {}) => {
    if (readOnly) return false
    const cleared = draft.scenes.filter(scene => scene.continuity_text && proposed &&
      !proposed.some(item => item.id === scene.id && item.predecessor_id === scene.predecessor_id))
    const { direct, dependent, retained, revoked, running, requiresReview } = storyboardImpact(draft, changed, toggled)
    if (!requiresReview && !loss && !cleared.length) return true
    return new Promise<boolean>(resolve => {
      // 只有当前弹窗能结束等待，迟到的确认不能授权新修订。
      const finish = (accepted: boolean) => {
        if (cancel.current !== dismiss) return
        cancel.current = undefined
        resolve(accepted)
      }
      const dismiss = () => {
        finish(false)
        modal.destroy()
      }
      cancel.current?.()
      cancel.current = dismiss
      const modal = Modal.confirm({
        zIndex: 2200, title: labels.title ?? uiText("核对改稿影响"), okText: labels.okText ?? uiText("确认改稿"), cancelText: uiText("取消"),
        onOk: () => finish(true), onCancel: () => finish(false),
        content: <>
          {!!cleared.length && <p>{uiText("将清除「{{scenes}}」的承接说明。", { scenes: cleared.map(item => item.title).join('、') })}</p>}
          {loss && <p>{loss}</p>}
          {labels.details}
          {(!!direct.length || !!dependent.length) && <>
            <p>{uiText("直接影响")} · {direct.join('、') || uiText("无")}</p>
            <p>{uiText("依赖后场")} · {dependent.join('、') || uiText("无")}</p>
            {!!revoked.length && <p>{uiText("撤销等待授权")} · {revoked.join('、')}</p>}
            <p>{uiText("保留成果")} · {retained.join('、') || uiText("无")}</p>
            {running && <p>{uiText("进行中的任务仍按原依据执行，结果仅留作历史，不会启动后场。")}</p>}
            <p>{uiText("变更场次的旧成果仅供对照。确认后不会自动重跑。")}</p>
          </>}
        </>,
      })
    })
  }
}
