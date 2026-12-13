import { Modal } from 'antd'
import type { DraftRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'

export function useStoryboardImpact(draft: DraftRead) {
  const uiText = useUiText()
  return (changed: string[], toggled = new Set<string>(), loss = '', proposed?: DraftRead['scenes'],
    labels?: { title: string; okText: string }) => {
    const cleared = draft.scenes.filter(scene => scene.continuity_text && proposed &&
      !proposed.some(item => item.id === scene.id && item.predecessor_id === scene.predecessor_id))
    const affected = new Set(changed)
    const direct: string[] = []
    const dependent: string[] = []
    const retained: string[] = []
    for (const scene of draft.scenes) {
      const linked = scene.predecessor_id && affected.has(scene.predecessor_id)
      if (linked) affected.add(scene.id)
      const selectionLinked = scene.predecessor_id && toggled.has(scene.predecessor_id)
      if (selectionLinked) toggled.add(scene.id)
      const revoke = toggled.has(scene.id) && draft.waiting_scene_ids?.includes(scene.id)
      if (!draft.retained_scene_ids?.includes(scene.id) && !draft.waiting_scene_ids?.includes(scene.id)) continue
      const group = changed.includes(scene.id) || (revoke && !selectionLinked) ? direct : linked || revoke ? dependent : retained
      group.push(scene.title)
    }
    if (!direct.length && !dependent.length && !loss && !cleared.length) return true
    return new Promise<boolean>(resolve => Modal.confirm({
      zIndex: 2200, title: labels?.title ?? uiText("核对改稿影响"), okText: labels?.okText ?? uiText("确认改稿"), cancelText: uiText("取消"),
      onOk: () => resolve(true), onCancel: () => resolve(false),
      content: <>
        {!!cleared.length && <p>{uiText("将清除「{{scenes}}」的承接说明。", { scenes: cleared.map(item => item.title).join('、') })}</p>}
        {loss && <p>{loss}</p>}
        {(!!direct.length || !!dependent.length) && <>
          <p>{uiText("直接影响")} · {direct.join('、') || uiText("无")}</p>
          <p>{uiText("依赖后场")} · {dependent.join('、') || uiText("无")}</p>
          <p>{uiText("保留成果")} · {retained.join('、') || uiText("无")}</p>
          <p>{uiText("变更场次的旧成果仅供对照，等待授权会撤销。确认后不会自动重跑。")}</p>
        </>}
      </>,
    }))
  }
}
