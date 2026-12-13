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
  const [editing, setEditing] = useState<{ id: string; previous: string; menu: boolean }>()
  const index = scenes.findIndex(item => item.id === editing?.id)
  const scene = scenes[index]
  const label = uiText("场次承接")
  const title = (item: DraftScene, i: number) => String(i + 1).padStart(2, '0') + ' · ' + item.title
  const open = (item: DraftScene, menu = false) => setEditing({ menu, id: item.id, previous: item.predecessor_id ?? '' })
  const [hover, setHover] = useState<string>()
  const [focus, setFocus] = useState<string>()
  const active = scenes.find(item => item.id === (editing?.id ?? hover ?? focus))
  const positions = new Map(scenes.map((item, i) => [item.id, i]))
  const links = scenes.flatMap((item, end) => {
    const start = positions.get(item.predecessor_id ?? '')
    return active && start !== undefined && end > start + 1 &&
      (item === active || item.predecessor_id === active.id) ? [{ start, end }] : []
  })
  const locate = (target: DraftScene, menu = false) => {
    setHover(undefined)
    setEditing(undefined)
    requestAnimationFrame(() => {
      const node = document.getElementById((menu ? 'continuity-menu-' : 'continuity-node-') + target.id)
      node?.focus()
      node?.scrollIntoView({ block: 'nearest' })
    })
  }
  const close = () => locate(scene, editing?.menu)
  const jump = (target: DraftScene) => beforeClose ? beforeClose(() => locate(target)) : locate(target)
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
  const next = scenes.flatMap((item, i) => item.predecessor_id === scene?.id && scene ? [<Button key={item.id}
    type="link" style={{ maxWidth: '100%' }} onClick={() => jump(item)}><span style={{ overflow: 'hidden',
      textOverflow: 'ellipsis' }}>{title(item, i)}</span></Button>] : [])
  return {
    open, title,
    node: (item: DraftScene, i: number) => {
      const prev = positions.get(item.predecessor_id ?? '')
      const related = active && (item === active || item.id === active.predecessor_id || item.predecessor_id === active.id)
      return <span className="storyboard-continuity" data-related={related}
        data-in={prev === i - 1} data-out={scenes[i + 1]?.predecessor_id === item.id}>
        {links.map(({ start, end }) => i >= start && i <= end &&
          <i key={end} aria-hidden data-start={i === start} data-end={i === end} />)}
        <Button className="storyboard-continuity-node" type="text"
          onPointerEnter={event => { if (event.pointerType === 'mouse') setHover(item.id) }}
          onPointerLeave={() => setHover(undefined)}
          onFocus={() => setFocus(item.id)} onBlur={() => setFocus(undefined)}
          id={'continuity-node-' + item.id} aria-label={label + ' · ' + (i + 1)} onKeyDown={event => {
            if (editing && event.key === 'Escape') { event.stopPropagation(); cancel() }
          }} onClick={() => open(item)}>{i + 1}
          {prev !== undefined && prev < i - 1 &&
            <small>{uiText("接 {{number}}", { number: String(prev + 1).padStart(2, '0') })}</small>}
        </Button>
      </span>
    },
    menu: (item: DraftScene) => ({ key: 'continuity', label, onClick: () => open(item, true) }),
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
        {previousScene && editing.previous === previousScene.id &&
          <Button type="link" onClick={() => jump(previousScene)}>{uiText("定位前场")}</Button>}
        {scene.continuity_source === 'smart' && scene.continuity_reason && <p>{uiText("智能识别")} · {scene.continuity_reason}</p>}
        {scene.continuity_source === 'manual' && <p>{uiText("手动设置")}</p>}
        {previousScene && editing.previous === previousScene.id && detail?.(scene, previousScene, close)}
        {scene.continuity_text && <p>{uiText("承接说明")} · {scene.continuity_text}</p>}
      </>}
      <h4>{uiText("后续场次")}</h4>
      {next.length ? next : uiText("无")}
    </Modal></div>,
  }
}
