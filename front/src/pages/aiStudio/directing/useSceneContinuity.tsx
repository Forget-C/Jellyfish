import { Button, Modal, Select } from 'antd'
import { type ReactNode, useState } from 'react'
import type { DraftScene } from '../../../services/generated'
import { useUiText } from '../../../uiText'

/** 两步共享同一个关系编辑面板，保存时机由各自的草稿页面决定。 */
export function useSceneContinuity(scenes: DraftScene[], disabled: boolean,
  apply: (scenes: DraftScene[]) => Promise<boolean> | void, original = scenes,
  detail?: (scene: DraftScene, previous: DraftScene, close: () => void) => ReactNode,
  beforeClose?: (close: () => void) => void) {
  const uiText = useUiText()
  const [editing, setEditing] = useState<{ id: string; previous: string }>()
  const index = scenes.findIndex(item => item.id === editing?.id)
  const scene = scenes[index]
  const label = uiText("场次承接")
  const title = (item: DraftScene, i: number) => String(i + 1).padStart(2, '0') + ' · ' + item.title
  const open = (item: DraftScene) => setEditing({ id: item.id, previous: item.predecessor_id ?? '' })
  const close = () => {
    setEditing(undefined)
    requestAnimationFrame(() => document.getElementById('continuity-node-' + scene.id)?.focus())
  }
  const cancel = () => beforeClose ? beforeClose(close) : close()
  const previousScene = scenes.find(item => item.id === scene?.predecessor_id)
  const save = async () => {
    if (!editing || disabled) return
    const previous = editing.previous || null
    if (previous !== (scene.predecessor_id ?? null)) {
      const old = original.find(item => item.id === scene.id)
      const note = old?.predecessor_id === previous ? old.continuity_text : null
      if (await apply(scenes.map(item => item.id === scene.id
        ? { ...item, predecessor_id: previous, continuity_text: note, continuity_source: 'manual', continuity_reason: null } : item)) === false) return
    }
    close()
  }
  const next = scenes.flatMap((item, i) => item.predecessor_id === scene?.id && scene ? [title(item, i)] : [])
  return {
    open, title,
    node: (item: DraftScene, i: number) => <Button className="storyboard-continuity-node" type="text"
      id={'continuity-node-' + item.id} aria-label={label + ' · ' + (i + 1)} onKeyDown={event => {
        if (editing && event.key === 'Escape') { event.stopPropagation(); cancel() }
      }} onClick={() => open(item)}>{i + 1}</Button>,
    menu: (item: DraftScene) => ({ key: 'continuity', label, onClick: () => open(item) }),
    panel: scene && editing && <div onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); cancel() }
    }}><Modal open zIndex={2000} title={label + ' · ' + title(scene, index)}
      onCancel={cancel} onOk={save} okText={uiText("确认承接关系")} okButtonProps={{ disabled }}
      footer={index === 0 ? null : undefined} focusTriggerAfterClose={false}>
      {index > 0 && <>
        <Select style={{ width: '100%' }} disabled={disabled} value={editing.previous}
          aria-label={uiText("{{scene}}承接场次", { scene: scene.title })}
          options={[{ value: '', label: uiText("无承接") },
            ...scenes.slice(0, index).map((item, i) => ({ value: item.id, label: title(item, i) }))]}
          onChange={previous => setEditing({ ...editing, previous })} />
        {scene.continuity_source === 'smart' && scene.continuity_reason && <p>{uiText("智能识别")} · {scene.continuity_reason}</p>}
        {scene.continuity_source === 'manual' && <p>{uiText("手动设置")}</p>}
        {previousScene && editing.previous === previousScene.id && detail?.(scene, previousScene, close)}
        {scene.continuity_text && <p>{uiText("承接说明")} · {scene.continuity_text}</p>}
      </>}
      <h4>{uiText("后续场次")}</h4>
      {next.length ? next.map(item => <p key={item}>{item}</p>) : uiText("无")}
    </Modal></div>,
  }
}
