import { Button, Checkbox, Modal, Select, Space } from 'antd'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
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
  const currentRow = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    currentRow.current?.scrollIntoView({ block: 'nearest' })
  }, [current.id, expanded])
  const toggle = () => {
    setExpanded(!expanded)
    try { localStorage.setItem(key, expanded ? '' : 'open') } catch { /* 仍可在当前视图切换。 */ }
  }
  const scenes = draft.scenes
  const count = scenes.filter(scene => scene.selected !== false).length
  return <nav className="storyboard-range" aria-label={uiText("场次范围")}>
    {summary}
    <div className="storyboard-range-tools">
      <Checkbox disabled={busy} checked={count === scenes.length} indeterminate={!!count && count < scenes.length}
        onChange={event => select(event.target.checked)}>{uiText("全选")}</Checkbox>
      {children}
    </div>
    <div className="storyboard-range-mobile">
      <Select aria-label={uiText("当前场次")} value={current.id} onChange={choose}
        options={scenes.map((scene, index) => ({ value: scene.id, label: index + 1 + ' · ' + scene.title }))} />
      <Button aria-expanded={expanded} onClick={toggle}>{uiText("生成范围")}</Button>
    </div>
    <div className="storyboard-range-items" data-expanded={expanded}>
      {scenes.map((scene, index) => {
        const status = extractionStatus(draft, scene)
        const context = draft.contexts?.[scene.id]
        const issue = draft.video_model_issues?.[scene.id] ? ' · ' + uiText("模型不可用") : ''
        const model = context?.model_name || uiText("仅分镜设计")
        const source = context?.individual_model ? uiText("单独设置") : context?.batch_model ? uiText("批量设置") : uiText("初始预选")
        return <div key={scene.id} ref={current === scene ? currentRow : undefined}
          data-active={current === scene} role="group" aria-label={uiText("场次 {{n}}", { n: index + 1 })}>
        <Checkbox disabled={busy} checked={scene.selected !== false} aria-label={scene.title}
          onChange={event => select(event.target.checked, scene.id)} />
        <Button type="text" aria-current={current === scene} aria-label={uiText("查看场次 · {{title}}", { title: scene.title })}
          onClick={() => choose(scene.id)}><span>{index + 1}</span><strong title={scene.title}>{scene.title}</strong></Button>
        <Button className="storyboard-model-choice" type="link" disabled={busy} onClick={() => changeModel(scene)}
          aria-label={uiText("改选") + ' · ' + scene.title + ' · ' + model + ' · ' + source + issue} title={model}>
          <strong>{model}</strong><small>{source}{issue}</small>
        </Button>
        <small>{uiText(status || "未提取")}</small>
        {(status === '提取失败' || status === '对象提取已取消') && scene.selected !== false && <Button disabled={busy} type="link"
          aria-label={uiText("重试提取 · {{scene}}", { scene: scene.title })} onClick={() => extract([scene.id])}>{uiText("重试")}</Button>}
      </div>})}
    </div>
  </nav>
}

function extractionStatus(draft: DraftRead, scene: DraftScene) {
  const status = draft.object_task_statuses?.[scene.id]
  const context = draft.contexts?.[scene.id]
  if (context?.skipped_objects && (draft.object_task_ids?.[scene.id] ?? null) === context.reviewed_task) return '已跳过'
  if (!status) return ''
  if (status === 'queued' || status === 'running') return '提取中'
  if (status === 'cancelled') return '对象提取已取消'
  if (status !== 'succeeded') return '提取失败'
  if (draft.object_review_states?.[scene.id] === 'pending') return '待采用'
  return context?.objects?.length ? '已采用' : '无对象'
}

/** 默认只勾选从未提取的场次，已确认和待采用的结果均须明确选择重提。 */
export function StoryboardBatchActions({ draft, busy, extract, error, changeModel }: {
  changeModel: () => void
  draft: DraftRead; busy: boolean; error: string; extract: (ids: string[]) => Promise<boolean | undefined>
}) {
  const uiText = useUiText()
  const [ids, setIds] = useState<string[]>()
  const selected = draft.scenes.filter(item => item.selected !== false)
  const count = ids?.length || 0
  const disabled = busy || !selected.length
  const open = () => setIds(selected.filter(item => !extractionStatus(draft, item)).map(item => item.id))
  return <>
    <Button disabled={disabled} aria-label={uiText("批量提取对象")} onClick={open}>{uiText("提取对象")}</Button>
    <Button disabled={disabled} aria-label={uiText("目标视频模型")} onClick={changeModel}>{uiText("视频模型")}</Button>
    <StoryboardMenu menu={{ items: [
      { key: 'objects', label: uiText("提取对象"), onClick: open },
      { key: 'model', label: uiText("视频模型"), onClick: changeModel },
    ] }}>
      <Button disabled={disabled}>{uiText("批量操作")}</Button>
    </StoryboardMenu>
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
