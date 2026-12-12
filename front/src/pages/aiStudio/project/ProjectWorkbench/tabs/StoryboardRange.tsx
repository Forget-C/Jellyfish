import { Button, Checkbox, Modal, Select, Space } from 'antd'
import { type ReactNode, useState } from 'react'
import type { DraftRead, DraftScene } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

/** 浏览不改变勾选，移动端也能展开完整范围。 */
export function StoryboardRange({ draft, current, busy, choose, select, extract, changeModel, summary, children }: {
  changeModel: (scene: DraftScene) => void
  summary: ReactNode
  children: ReactNode
  draft: DraftRead; current: DraftScene; busy: boolean; extract: (ids: string[]) => void
  choose: (id: string) => void; select: (checked: boolean, scene?: string) => void
}) {
  const uiText = useUiText()
  const key = 'storyboard-range:' + draft.id
  const [expanded, setExpanded] = useState(() => {
    try { return localStorage.getItem(key) === 'open' } catch { return false }
  })
  const toggle = () => {
    setExpanded(!expanded)
    try { localStorage.setItem(key, expanded ? '' : 'open') } catch { /* 仍可在当前视图切换。 */ }
  }
  const scenes = draft.scenes
  const count = scenes.filter(scene => scene.selected !== false).length
  return <nav className="storyboard-range" aria-label={uiText("场次范围")}>
    {summary}
    <Space wrap>
      <Checkbox disabled={busy} checked={count === scenes.length} indeterminate={!!count && count < scenes.length}
        onChange={event => select(event.target.checked)}>{uiText("全选")}</Checkbox>
      {children}
    </Space>
    <div className="storyboard-range-mobile">
      <Select aria-label={uiText("当前场次")} value={current.id} onChange={choose}
        options={scenes.map(scene => ({ value: scene.id, label: scene.title }))} />
      <Button aria-expanded={expanded} onClick={toggle}>{uiText("生成范围")}</Button>
    </div>
    <div className="storyboard-range-items" data-expanded={expanded}>
      {scenes.map((scene, index) => {
        const status = extractionStatus(draft, scene)
        const context = draft.contexts?.[scene.id]
        const issue = draft.video_model_issues?.[scene.id] ? ' · ' + uiText("模型不可用") : ''
        const model = context?.model_name || uiText("仅分镜设计")
        const source = context?.individual_model ? uiText("单独设置") : context?.batch_model ? uiText("批量设置") : uiText("初始预选")
        return <div key={scene.id}>
        <Checkbox disabled={busy} checked={scene.selected !== false} aria-label={scene.title}
          onChange={event => select(event.target.checked, scene.id)} />
        <Button type="text" aria-current={current === scene} aria-label={uiText("查看场次 · {{title}}", { title: scene.title })}
          onClick={() => choose(scene.id)}><span>{index + 1}</span><strong>{scene.title}</strong></Button>
        <Button className="storyboard-model-choice" type="link" disabled={busy} onClick={() => changeModel(scene)}
          aria-label={uiText("改选") + ' · ' + scene.title + ' · ' + model + ' · ' + source + issue} title={model}>
          <strong>{model}</strong><small>{source}{issue}</small>
        </Button>
        {status && <small>{uiText(status)}</small>}
        {status === '提取失败' && scene.selected !== false && <Button disabled={busy} type="link"
          aria-label={uiText("重试提取 · {{scene}}", { scene: scene.title })} onClick={() => extract([scene.id])}>{uiText("重试")}</Button>}
      </div>})}
    </div>
  </nav>
}

function extractionStatus(draft: DraftRead, scene: DraftScene) {
  const status = draft.object_task_statuses?.[scene.id]
  if (!status) return ''
  if (status === 'queued' || status === 'running') return '提取中'
  if (status !== 'succeeded') return '提取失败'
  if (draft.object_task_ids?.[scene.id] !== draft.contexts?.[scene.id]?.reviewed_task) return '待采用'
  return draft.contexts?.[scene.id]?.objects?.length ? '已采用' : '已跳过'
}

/** 默认只勾选从未提取的场次，已确认和待采用的结果均须明确选择重提。 */
export function ObjectBatchButton({ draft, busy, extract, error }: {
  draft: DraftRead; busy: boolean; error: string; extract: (ids: string[]) => Promise<boolean | undefined>
}) {
  const uiText = useUiText()
  const [ids, setIds] = useState<string[]>()
  const selected = draft.scenes.filter(item => item.selected !== false)
  const count = ids?.length || 0
  return <>
    <Button disabled={busy || !selected.length}
      onClick={() => setIds(selected.filter(item => !extractionStatus(draft, item)).map(item => item.id))}>
      {uiText("批量提取对象")}
    </Button>
    <Modal open={!!ids} title={uiText("批量提取对象")} okText={uiText("提取所选（{{count}} 场）", { count })}
      okButtonProps={{ disabled: !count || busy }} cancelText={uiText("取消")} onCancel={() => setIds(undefined)}
      onOk={async () => { if (ids?.length && await extract(ids)) setIds(undefined) }}>
      {error && <p role="alert">{error}</p>}
      <p>{uiText("仅生成候选，确认采用前保留现有对象与分镜。")}</p>
      <Space direction="vertical">{selected.map(item => {
        const status = extractionStatus(draft, item)
        return <Checkbox key={item.id} checked={ids?.includes(item.id)} disabled={busy || status === '提取中'}
          aria-label={uiText(status ? "重新提取 · {{scene}}" : "提取 · {{scene}}", { scene: item.title })}
          onChange={event => setIds(event.target.checked ? [...(ids ?? []), item.id] : ids?.filter(id => id !== item.id))}>
          {item.title}{status && ' · ' + uiText(status)}
        </Checkbox>
      })}</Space>
    </Modal>
  </>
}
