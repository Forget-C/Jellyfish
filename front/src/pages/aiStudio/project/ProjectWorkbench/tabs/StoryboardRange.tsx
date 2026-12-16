import { useStoryboardToolsBlocked } from '../../../directing/StoryboardToolAdmission'
import type { useSceneContinuity } from '../../../directing/useSceneContinuity'
import { useCandidateLoss } from '../../../directing/useCandidateEdits'
import { Button, Checkbox, Dropdown, Modal, Radio, Select, Space, Tooltip } from 'antd'
import { CrossSceneIcon } from './CrossSceneObjects'
import { MoreOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { StoryboardMenu } from '../../../directing/StoryboardSecondary'
import type { DraftRead, DraftScene } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export function ObjectPreparationScope({ draft, scenes }: { draft: DraftRead; scenes: DraftScene[] }) {
  const uiText = useUiText()
  const missing = draft.scenes.filter(item => draft.object_clue_scope?.includes(item.id))
  return <div style={{ overflowWrap: 'anywhere', maxHeight: '16dvh', overflowY: 'auto' }}>
    {!!missing.length && <div>{uiText("补分析跨场线索：{{names}}", { names: missing.map(item => item.title).join('、') })}</div>}
    <small>{uiText("{{names}} · 仅核对制作价值、形象差异、未决归属、遗漏和方案新增内容。", {
      names: scenes.map(item => item.title).join('、'),
    })}</small>
  </div>
}

/** 浏览不改变勾选，移动端也能展开完整范围。 */
export function StoryboardRange({ saveScenes, projectId, chapterId, draft, current, busy, continuity, choose, select, extract, changeModel, warning, summary, cross, children }: {
  saveScenes: (scenes: DraftScene[]) => Promise<boolean>
  changeModel: (scene: DraftScene) => void
  continuity: ReturnType<typeof useSceneContinuity>
  warning: (scene: DraftScene) => ReactNode
  projectId: string; chapterId: string
  cross: () => void
  summary: ReactNode
  children: ReactNode
  draft: DraftRead; current: DraftScene; busy: boolean; extract: (ids: string[]) => void
  choose: (id: string) => void; select: (checked: boolean, scene?: string) => void
}) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const key = 'storyboard-range:' + draft.id
  const [expanded, setExpanded] = useState(() => {
    try { return localStorage.getItem(key) === 'open' } catch { return false }
  })
  const [strategy, setStrategy] = useState<{ id: string; value: DraftScene['shooting_strategy'] }>()
  const target = draft.scenes.find(scene => scene.id === strategy?.id)
  const currentRow = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    currentRow.current?.scrollIntoView({ block: 'nearest' })
  }, [current.id, expanded])
  const toggle = () => {
    setExpanded(!expanded)
    try { localStorage.setItem(key, expanded ? '' : 'open') } catch { /* 仍可在当前视图切换。 */ }
  }
  const loss = useCandidateLoss(draft)
  const retry = (scene: DraftScene) => {
    const { message } = loss([scene.id], true)
    if (!message) return extract([scene.id])
    Modal.confirm({ title: uiText("更新对象"), content: message, okText: uiText("确认提取"),
      cancelText: uiText("取消"), onOk: () => extract([scene.id]) })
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
    <div className="storyboard-range-access">
      <Select aria-label={uiText("当前场次")} value={current.id} onChange={choose}
        options={scenes.map((scene, index) => ({ value: scene.id, label: index + 1 + ' · ' + scene.title }))} />
      <Button aria-label={uiText("当前场次承接")} onClick={() => {
        setExpanded(true)
        continuity.open(current)
      }}>{uiText("承接")}</Button>
      <Button aria-expanded={expanded} onClick={toggle}>{uiText("生成范围")}</Button>
      <Button id="storyboard-cross-trigger" aria-label={uiText("全场对象管理")} icon={<CrossSceneIcon projectId={projectId} chapterId={chapterId} draft={draft} />} onClick={cross}>
        {uiText("全场对象管理")}
      </Button>
    </div>
    <div className="storyboard-range-items" data-expanded={expanded}>
      {scenes.map((scene, index) => {
        const status = extractionStatus(draft, scene)
        const context = draft.contexts?.[scene.id]
        const issue = draft.video_model_issues?.[scene.id] ? ' · ' + uiText("模型不可用") : ''
        const model = context?.model_name || uiText("仅分镜设计")
        const source = context?.individual_model ? uiText("单独设置") : context?.batch_model ? uiText("批量设置") : uiText("初始预选")
        const { start, end } = scene.span
        const position = uiText("{{count}} 字 · 第 {{first}}–{{end}} 字", { count: end - start, first: start + 1, end })
        const previous = scenes.find(item => item.id === scene.predecessor_id)
        const info = [scene.title, position, model, source + issue, uiText("{{count}} 个对象", { count: context?.objects?.length ?? 0 }),
          previous ? uiText("承接") + ' ' + previous.title : uiText("无承接")].join(' · ')
        return <div key={scene.id} ref={current === scene ? currentRow : undefined}
          data-active={current === scene} role="group" aria-label={uiText("场次 {{n}}", { n: index + 1 })}>
        <Checkbox disabled={busy} checked={scene.selected !== false} aria-label={scene.title}
          onChange={event => select(event.target.checked, scene.id)} />
        {continuity.node(scene, index)}
        <Tooltip title={info} styles={{ root: { pointerEvents: 'none' } }} trigger={['hover', 'focus']}>
          <Button className="storyboard-range-view" type="text" aria-current={current === scene}
            aria-label={uiText("查看场次 · {{title}}", { title: scene.title })} onClick={() => choose(scene.id)}>
            <strong>{scene.title}</strong><small>{uiText(status || "未提取")}</small>
            <small>{position}</small>
          </Button>
        </Tooltip>
        <div className="storyboard-range-flags">
          {warning(scene)}
          <Button className="storyboard-model-choice" type="link" disabled={busy} onClick={() => changeModel(scene)}
            data-individual={!!context?.individual_model} icon={<VideoCameraOutlined />}
            aria-label={uiText("改选") + ' · ' + scene.title + ' · ' + model + ' · ' + source + issue} title={model} />
          <Dropdown trigger={['click']} menu={{ items: [continuity.menu(scene), {
            key: 'strategy', label: uiText("拍摄策略"), disabled: busy,
            onClick: () => setStrategy({ id: scene.id, value: scene.shooting_strategy ?? 'redesign' }),
          }] }}>
            <Button id={'continuity-menu-' + scene.id} type="text" aria-label={uiText("场次 {{n}} 操作", { n: index + 1 })} icon={<MoreOutlined />} />
          </Dropdown>
        </div>
        {(status === '提取失败' || status === '对象提取已取消') && scene.selected !== false && <Button disabled={toolsBlocked || busy} type="link"
          aria-label={uiText("重试提取 · {{scene}}", { scene: scene.title })} onClick={() => retry(scene)}>{uiText("重试")}</Button>}
      </div>})}
    </div>
    {continuity.panel}
    {target && strategy && <Modal open title={uiText("拍摄策略") + ' · ' + target.title}
      okText={uiText("保存策略")} cancelText={uiText("取消")} confirmLoading={busy}
      onCancel={() => setStrategy(undefined)} onOk={async () => {
        if (await saveScenes(scenes.map(scene => scene.id === target.id
          ? { ...scene, shooting_strategy: strategy.value } : scene))) setStrategy(undefined)
      }}>
      <Radio.Group value={strategy.value} onChange={event => setStrategy({ ...strategy, value: event.target.value })}>
        <Radio value="redesign">{uiText("重新设计")}</Radio>
        <Radio value="original" disabled={!draft.original_shots?.[target.id]?.length}>{uiText("沿用原稿")}</Radio>
      </Radio.Group>
      {strategy.value === 'original' ? <>
        <p>{uiText("按原镜号与顺序保留动作、对白、拍法、时长及衔接，仅补缺项。")}</p>
        <ol>{draft.original_shots?.[target.id]?.map((shot, index) =>
          <li key={index} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{shot}</li>)}</ol>
      </> : <p>{uiText("按本场叙事重新安排镜数和切点。")}</p>}
    </Modal>}
  </nav>
}

function extractionStatus(draft: DraftRead, scene: DraftScene) {
  const status = draft.object_task_statuses?.[scene.id]
  const context = draft.contexts?.[scene.id]
  if (status === 'queued' || status === 'running') return '提取中'
  if (context?.skipped_objects && (draft.object_task_ids?.[scene.id] ?? null) === context.reviewed_task) return '已跳过'
  if (!status) return context?.objects?.length ? '已确认' : ''
  if (status === 'cancelled') return '对象提取已取消'
  if (status !== 'succeeded') return '提取失败'
  if (draft.object_review_states?.[scene.id] === 'pending') return '待确认'
  return context?.objects?.length ? '已确认' : '无对象'
}

/** 已选场次只在左栏修改。提取策略按当前进度计算可提交的场次。 */
export function StoryboardBatchActions({ draft, busy, extract, error, changeModel }: {
  changeModel: () => void
  draft: DraftRead; busy: boolean; error: string; extract: (ids: string[]) => Promise<boolean | undefined>
}) {
  const uiText = useUiText()
  const toolsBlocked = useStoryboardToolsBlocked()
  const [mode, setMode] = useState<'unfinished' | 'all'>()
  const [includeSkipped, setIncludeSkipped] = useState(false)
  const submitting = useRef(false)
  const selected = draft.scenes.filter(item => item.selected !== false)
  const groups: Record<string, string[]> = {}
  const skipped: DraftScene[] = []
  const completed: DraftScene[] = []
  const unfinished: DraftScene[] = []
  for (const item of selected) {
    const status = extractionStatus(draft, item) || '未提取'
    const titles = groups[status] ??= []
    titles.push(item.title)
    if (status === '提取中') continue
    const context = draft.contexts?.[item.id]
    if (context?.skipped_objects) skipped.push(item)
    else if (draft.object_review_states?.[item.id] || context?.objects?.length) completed.push(item)
    else unfinished.push(item)
  }
  const repeat = mode === 'all'
  const targets = [...unfinished, ...(repeat ? completed : []), ...(includeSkipped ? skipped : [])]
  const count = targets.length
  const { message } = useCandidateLoss(draft)(targets.map(item => item.id), true)
  const disabled = busy || !selected.length
  const allRunning = !!selected.length && !unfinished.length && !completed.length && !skipped.length
  const open = () => {
    setIncludeSkipped(false)
    setMode(!unfinished.length && completed.length ? 'all' : 'unfinished')
  }
  const confirm = async () => {
    if (!count || busy || submitting.current) return
    submitting.current = true
    try {
      if (await extract(targets.map(item => item.id))) setMode(undefined)
    } finally { submitting.current = false }
  }
  const label = allRunning ? uiText("提取中") : uiText("提取对象")
  return <>
    <Button disabled={toolsBlocked || disabled || allRunning} aria-label={uiText("批量提取对象")} onClick={open}>{label}</Button>
    <Button disabled={disabled} aria-label={uiText("目标视频模型")} onClick={changeModel}>{uiText("视频模型")}</Button>
    <StoryboardMenu menu={{ items: [
      { key: 'objects', label, disabled: toolsBlocked || allRunning, onClick: open },
      { key: 'model', label: uiText("视频模型"), onClick: changeModel },
    ] }}>
      <Button disabled={disabled}>{uiText("批量操作")}</Button>
    </StoryboardMenu>
    <Modal open={!!mode} title={uiText("批量提取对象")}
      okText={uiText(repeat ? "重新提取（{{count}} 场）" : "提取所选（{{count}} 场）", { count })}
      okButtonProps={{ disabled: toolsBlocked || !count || busy }} cancelText={uiText("取消")} onCancel={() => setMode(undefined)} onOk={confirm}>
      {error && <p role="alert">{error}</p>}
      <ObjectPreparationScope draft={draft} scenes={targets} />
      <p>{uiText("将为 {{count}} 场各创建一个提取任务。", { count })}</p>
      <p>{uiText("仅生成候选，确认前保留现有对象与分镜。")}</p>
      {message && <p role="alert">{message}</p>}
      {!!completed.length && !!unfinished.length && <Radio.Group value={mode} disabled={busy} onChange={event => setMode(event.target.value)}>
        <Space direction="vertical">
          <Radio value="unfinished">{uiText("仅提取未完成场次")}</Radio>
          <Radio value="all">{uiText("重新提取全部可执行场次")}</Radio>
        </Space>
      </Radio.Group>}
      {!!skipped.length && <p>
        <Checkbox disabled={busy} checked={includeSkipped} onChange={event => setIncludeSkipped(event.target.checked)}>
          {uiText("包含已跳过对象参考的 {{count}} 场", { count: skipped.length })}
        </Checkbox>
      </p>}
      {Object.keys(groups).length > 1 && <details>
        <summary>{uiText("查看场次明细")}</summary>
        {Object.entries(groups).map(([status, titles]) => <p key={status}>{uiText(status)} · {titles.join('、')}</p>)}
      </details>}
    </Modal>
  </>
}
