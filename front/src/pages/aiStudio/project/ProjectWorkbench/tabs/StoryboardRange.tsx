import { Button, Checkbox, Select } from 'antd'
import { useState } from 'react'
import type { DraftScene } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

/** 浏览不改变勾选，移动端也能展开完整范围。 */
export function StoryboardRange({ scenes, current, busy, choose, select }: {
  scenes: DraftScene[]; current: DraftScene; busy: boolean
  choose: (id: string) => void; select: (checked: boolean, scene?: string) => void
}) {
  const uiText = useUiText()
  const [expanded, setExpanded] = useState(false)
  const count = scenes.filter(scene => scene.selected !== false).length
  return <nav className="storyboard-range" aria-label={uiText("场次范围")}>
    <div className="storyboard-range-mobile">
      <Select aria-label={uiText("当前场次")} value={current.id} onChange={choose}
        options={scenes.map(scene => ({ value: scene.id, label: scene.title }))} />
      <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{uiText("生成范围")}</Button>
    </div>
    <div className="storyboard-range-items" data-expanded={expanded}>
      <div><Checkbox disabled={busy} checked={count === scenes.length} indeterminate={!!count && count < scenes.length}
        onChange={event => select(event.target.checked)}>{uiText("全选")}</Checkbox>
        <span>{uiText("已选")} {count}/{scenes.length}</span></div>
      {scenes.map((scene, index) => <div key={scene.id}>
        <Checkbox disabled={busy} checked={scene.selected !== false} aria-label={scene.title}
          onChange={event => select(event.target.checked, scene.id)} />
        <Button type="text" aria-current={current === scene} aria-label={uiText("查看场次 · {{title}}", { title: scene.title })}
          onClick={() => choose(scene.id)}><span>{index + 1}</span><strong>{scene.title}</strong></Button>
      </div>)}
    </div>
  </nav>
}
