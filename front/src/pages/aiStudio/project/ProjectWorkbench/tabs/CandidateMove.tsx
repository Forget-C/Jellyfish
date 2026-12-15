import { SwapOutlined } from '@ant-design/icons'
import { Button, Input, Popover } from 'antd'
import { useRef, useState, type ElementType } from 'react'
import type { CrossSceneItem, DraftRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { compareName, type objectGroups } from './useCrossSceneNavigation'

type Group = ReturnType<typeof objectGroups>[number]
type Props = {
  item: CrossSceneItem
  adding?: boolean
  group?: Group
  groups: Group[]
  icon: ElementType
  name: (item: CrossSceneItem) => string
  scenes: DraftRead['scenes']
  disabled: boolean
  locate: (id: string) => void
  move: (target: Group) => void
  separate?: () => void
}

export function CandidateMove({ item, adding, group, groups, icon: Icon, name, scenes, disabled, locate, move, separate }: Props) {
  const uiText = useUiText()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const label = uiText("移动「{{name}}」到分组", { name: item.candidate.name })
  const query = compareName(search)
  const targets = open ? groups.filter(target => target !== group && target.kind === item.candidate.kind &&
    (target.confirmed || (target.members.length === 1 && !target.members[0].read_only)))
    .flatMap(target => {
      const names = [target.name, ...target.members.map(row => row.candidate.name)].map(compareName)
      if (!names.some(value => value.includes(query))) return []
      const first = target.members[0]
      // 手动添加先选归属，详情再按所选形象检查同场冲突。
      const conflict = !adding && target.members.find(row => row.scene_id === item.scene_id && row.candidate.id !== item.candidate.id)
      const exact = names.includes(query || compareName(item.candidate.name))
      const suggested = item.candidate.suggested_story_id === (first.story_id || first.candidate.id)
      const rank = conflict ? 3 : !target.confirmed ? 2 : exact || suggested ? 0 : 1
      return [{ target, conflict, rank, index: scenes.findIndex(scene => scene.id === first.scene_id) + 1 }]
    }).sort((a, b) => a.rank - b.rank || a.index - b.index) : []
  const panel = <section aria-label={label} className="storyboard-move-panel"
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }}>
    <strong>{label}</strong>
    <Input autoFocus value={search} placeholder={uiText("搜索分组或本场称呼")}
      aria-label={uiText("搜索分组或本场称呼")} onChange={event => setSearch(event.target.value)} />
    <div className="storyboard-move-list">
      {!targets.length && <small>{uiText(query ? "没有匹配的对象" : "没有可用分组")}</small>}
      {targets.map(({ target, conflict, index }) => <div key={target.key}>
        <Button type="text" disabled={disabled || !!conflict} onClick={() => {
          setOpen(false)
          move(target)
        }}>
          <Icon aria-hidden />
          <span><strong>{target.name}</strong>
            <small>{uiText("首见第 {{index}} 场", { index })} · {uiText("{{count}} 场", { count: target.count })}</small>
          </span>
        </Button>
        {conflict && <small>{uiText("本场已有成员")}
          <Button size="small" type="link" onClick={() => {
            setOpen(false)
            locate(conflict.candidate.id)
          }}>{uiText("定位{{name}}", { name: name(conflict) })}</Button>
        </small>}
        <details>
          <summary>{uiText("场次明细")}</summary>
          {target.members.map(row => <div key={row.candidate.id}>{name(row)}</div>)}
        </details>
      </div>)}
    </div>
    {separate && <Button size="small" disabled={disabled} onClick={() => {
      setOpen(false)
      separate()
    }}>{uiText("独立为新分组")}</Button>}
    <Button size="small" disabled={!search} onClick={() => setSearch('')}>{uiText("清除搜索")}</Button>
  </section>
  return <Popover placement="right" trigger="click" open={open} destroyOnHidden
    onOpenChange={value => { setSearch(''); setOpen(value) }} content={panel}>
    <Button ref={trigger} type="text" className="storyboard-move-trigger" icon={<SwapOutlined aria-hidden />} title={uiText("移动到分组")}
      aria-label={uiText("移动到分组")} aria-description={name(item)} disabled={disabled} />
  </Popover>
}
