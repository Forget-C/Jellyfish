import { SwapOutlined } from '@ant-design/icons'
import { Button, Input, Popover } from 'antd'
import { useRef, useState, type ElementType } from 'react'
import type { CrossSceneItem, DraftRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import type { AppearanceChange } from './StoryboardObjectDetail'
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
  appearances?: DraftRead['appearances']
  appearanceName?: string
  story: (item: CrossSceneItem) => string
  move: (target: Group, choice?: AppearanceChange) => void
  separate?: () => void
}

export function CandidateMove({ item, adding, group, groups, icon: Icon, name, scenes, disabled, locate, move, separate, appearances, appearanceName, story }: Props) {
  const uiText = useUiText()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [choosing, setChoosing] = useState<string>()
  const label = uiText("移动「{{name}}」到分组", { name: item.candidate.name })
  const query = compareName(search)
  const targets = open ? groups.filter(target => target !== group && target.kind === item.candidate.kind &&
    (target.confirmed || (target.members.length === 1 && !target.members[0].read_only)))
    .flatMap(target => {
      const names = [target.name, ...target.members.map(row => row.candidate.name)].map(compareName)
      if (!names.some(value => value.includes(query))) return []
      const first = target.members[0]
      // 手动添加先选归属，详情再按所选形象检查同场冲突。
      const conflict = !adding && !appearanceName && target.members.find(row => row.scene_id === item.scene_id &&
        row.candidate.id !== item.candidate.id && (row.appearance_id || 'default') === 'default')
      const matches = !adding && appearanceName ? Object.entries(appearances?.[story(first)] ?? {})
        .filter(([, profile]) => profile.name === appearanceName) : []
      const exact = names.includes(query || compareName(item.candidate.name))
      const suggested = item.candidate.suggested_story_id === (first.story_id || first.candidate.id)
      const rank = conflict ? 3 : !target.confirmed ? 2 : exact || suggested ? 0 : 1
      return [{ target, conflict, matches, rank, index: scenes.findIndex(scene => scene.id === first.scene_id) + 1 }]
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
      {targets.map(({ target, conflict, matches, index }) => <div key={target.key}>
        <Button type="text" disabled={disabled || !!conflict} onClick={() => {
          if (matches.length) return setChoosing(target.key)
          setOpen(false)
          move(target, !adding && appearanceName ? { appearance_name: appearanceName } : undefined)
        }}>
          <Icon aria-hidden />
          <span><strong>{target.name}</strong>
            <small>{uiText("首见第 {{index}} 场", { index })} · {uiText("{{count}} 场", { count: target.count })}</small>
          </span>
        </Button>
        {choosing === target.key && !!matches.length && <div>
          <strong>{uiText("同名形象")} · {appearanceName}</strong>
          {matches.map(([key, profile]) => {
            const users = target.members.filter(row => (row.appearance_id || 'default') === key)
            const duplicate = users.some(row => row.scene_id === item.scene_id)
            return <div key={key}>
              <small>{users.map(name).join('、')}</small>
              {profile.description && <small>{profile.description}</small>}
              <Button disabled={disabled || duplicate} onClick={() => {
                setOpen(false)
                move(target, { appearance_id: key })
              }}>{uiText("复用形象")}</Button>
              {duplicate && <small>{uiText("本场已有同一身份的相同形象，请选择其他形象")}</small>}
            </div>
          })}
          <Button disabled={disabled} onClick={() => {
            setOpen(false)
            move(target, { appearance_name: appearanceName })
          }}>{uiText("独立保留")}</Button>
        </div>}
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
    onOpenChange={value => { setSearch(''); setChoosing(undefined); setOpen(value) }} content={panel}>
    <Button ref={trigger} type="text" className="storyboard-move-trigger" icon={<SwapOutlined aria-hidden />} title={uiText("移动到分组")}
      aria-label={uiText("移动到分组")} aria-description={name(item)} disabled={disabled} />
  </Popover>
}
