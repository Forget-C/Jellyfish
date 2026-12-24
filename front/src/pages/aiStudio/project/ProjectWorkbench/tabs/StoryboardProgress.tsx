import { useState } from 'react'
import { Button, Select, Space, Tag } from 'antd'
import { WorkbenchChatToolCalls } from '../../../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchConversation } from '../../../../../components/workbench/WorkbenchConversation'
import type { AdoptedObject, DraftRead, DraftScene, SceneRun, SceneTaskEvidence, SceneShootingNote, SourceExplanation } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { CanvasTextPreview } from '../../../../../components/workbench/CanvasTextPreview'
import { appliedNotes, notesChanged } from '../../../directing/StoryboardNotes'
import { objectKinds } from '../../../directing/StoryboardObjectCards'
import { ReferencePreview } from './StoryboardReferences'
import { StoryboardFailureSections } from '../../../directing/StoryboardFailureSections'

const runningStages: Record<string, string> = {
  extracting_storyboard: "设计分镜",
  assembling_storyboard: "规划制作片段",
  repairing_structure: "修正镜头结构",
  replanning_storyboard: "调整拍摄方案",
  repairing_storyboard: "局部修复",
  writing_video_prompts: "撰写片段提示词",
  reviewing_storyboard: "最终检查",
  rechecking_storyboard: "复查修复结果",
}

export function useSceneProgress(draft: DraftRead, selected: DraftScene[], sceneId: string | undefined, choose: (id: string) => void) {
  const uiText = useUiText()
  const runs = new Map(draft.runs?.map(item => [item.scene_id, item]))
  const rows = selected.map(scene => {
    const run = runs.get(scene.id)
    const expired = draft.expired_reference_ids?.includes(scene.id)
    const stale = draft.stale_scene_ids?.includes(scene.id)
    const review = run?.review_status === 'pending' || run?.review_status === 'blocked'
    const failed = run?.status === 'failed' || run?.status === 'cancelled'
    const waiting = !run && scene.predecessor_id && !scene.continuity_text
    const issue = draft.video_model_issues?.[scene.id]
    const missing = issue === 'missing'
    const done = !missing && !run?.question && run?.status === 'succeeded' && !review && !expired && !stale
    const status = missing ? uiText("模型已删除") : run?.cancel_requested ? uiText("取消中") : expired ? uiText("参考已失效")
      : stale && draft.blocked_scenes?.[scene.id] && scene.predecessor_id ? uiText("待核对承接") : stale ? uiText("需重新生成")
      : run?.question ? uiText("待答复") : run?.review_status === 'blocked' ? uiText("待修正") : review ? uiText("待核对")
        : failed ? (run.status === 'failed' ? uiText("生成失败") : uiText("已取消"))
          : done ? uiText("已完成") : run?.status === 'queued' ? uiText("排队中")
            : run ? uiText(runningStages[run.stage ?? ''] ?? "生成中") : draft.blocked_scenes?.[scene.id] ? uiText("配置受阻")
            : draft.waiting_scene_ids?.includes(scene.id) && runs.get(scene.predecessor_id!)?.review_status !== 'passed'
              ? uiText("已授权等待") : waiting ? uiText("待承接") : uiText("待生成")
    const todo = !!(missing || expired || stale || run?.question || review || failed ||
      (waiting && draft.waiting_scene_ids?.includes(scene.id) && runs.get(scene.predecessor_id!)?.review_status === 'passed'))
    const count = run?.shots?.length || run?.history.failure?.shot_count
    const shots = count ? uiText("{{count}} 镜", { count }) : '—'
    return { scene, number: draft.scenes.indexOf(scene) + 1, run, status, shots, done, todo, failed, issue }
  })
  const byScene = new Map(rows.map(row => [row.scene.id, row]))
  const current = byScene.get(sceneId ?? '') ?? rows[0]
  let source = current
  while (source && !source.run && source.scene.predecessor_id && !source.scene.continuity_text) {
    const prior = byScene.get(source.scene.predecessor_id)
    if (!prior || prior.number >= source.number || prior.done) break
    source = prior
  }
  const todos = rows.filter(row => row.todo)
  const blocker = source && source !== current && (source.todo || draft.blocked_scenes?.[source.scene.id]) ? source : undefined
  const nextTodo = todos.find(row => row.number > current.number) ?? todos[0]
  const completed = rows.filter(row => row.done).length
  const summary = <>
    <span role="status">{uiText("已完成")} <strong>{completed}/{rows.length}</strong></span>
    <Button disabled={!nextTodo} onClick={() => choose(nextTodo.scene.id)}>
      {uiText("待办（{{count}}）", { count: todos.length })}
    </Button>
  </>
  const navigation = <nav className="storyboard-progress-list" aria-label={uiText("场次进度")}>
    {rows.map(row => <Button key={row.scene.id} type="text" aria-pressed={row === current}
      onClick={() => choose(row.scene.id)}>
      <span><span>{row.number}</span> <strong title={row.scene.title}>{row.scene.title}</strong></span>
      <span><Tag color={row.done ? 'success' : row.failed ? 'error' : row.todo ? 'warning' : undefined}>{row.status}</Tag>{row.shots}{row.issue === 'unavailable' && <Tag color="warning">{uiText("模型不可用")}</Tag>}</span>
    </Button>)}
    <Select className="storyboard-scene-picker"
      getPopupContainer={(node: HTMLElement) => node.closest<HTMLElement>('.resource-editor-drawer') ?? node.ownerDocument.body} aria-label={uiText("查看场次")} value={current?.scene.id}
      onChange={choose} options={rows.map(row => ({ value: row.scene.id, label: [row.number, row.status, row.shots, row.scene.title].join(' · ') }))} />
  </nav>
  return { current, blocker, summary, navigation, completed, nextTodo, todoCount: todos.length }
}

type Locate = (id: string, label: string) => React.ReactNode

function EvidenceCards({ items, basis, locate }: { locate?: Locate; items: AdoptedObject[]; basis?: SceneTaskEvidence }) {
  const uiText = useUiText()
  if (!items.length) return <p>{uiText("未指定")}</p>
  return <div className="storyboard-references">
    <div className="storyboard-reference-grid">
      {items.map(item => <article key={item.id}>
        <ReferencePreview item={item} />
        <div>
          <strong>{item.name}</strong> · {uiText(objectKinds[item.kind])}
          {locate?.('view-object-' + item.id, uiText("定位对象 · {{name}}", { name: item.name }))}
          {item.manual_scene_id && <Tag>{uiText("手动添加")}</Tag>}
          <CanvasTextPreview text={item.excerpt || uiText("未关联原文")} label={uiText("原文依据")} lines={2} />
          <small>{basis?.description_ids?.includes(item.id) ? uiText("分镜设计采用的描述") : uiText("本场描述")}</small>
          <CanvasTextPreview text={item.description || uiText("未填写描述")} label={uiText("本场描述")} lines={2} />
          {basis && item.description && !basis.description_ids?.includes(item.id) &&
            <small>{uiText("历史记录未标明描述是否发送")}</small>}
          {basis && item.image_file_id && <small>{basis.prepared_reference_ids?.includes(item.id)
            ? uiText("已告知模型有参考图，未发送图片") : uiText("制作参考图")}</small>}
        </div>
      </article>)}
    </div>
  </div>
}

function EvidenceExplanations({ notes }: { notes?: SourceExplanation[] | null }) {
  const uiText = useUiText()
  return <>
    <h4>{uiText("原文补充解释")}</h4>
    {!notes?.length && <p>{notes ? uiText("未指定") : uiText("历史未记录")}</p>}
    {notes?.map(note => <div key={note.id}>
      <small>{note.excerpt || uiText("全章")}</small>
      <CanvasTextPreview lines={2} label={uiText("原文补充解释")} text={note.text} />
    </div>)}
  </>
}

function EvidenceNotes({ notes, supplement, locate }: { locate?: Locate; notes?: SceneShootingNote[]; supplement?: string }) {
  const uiText = useUiText()
  return <>
    {!notes && <p>{uiText("历史未记录")}</p>}
    {notes?.length === 0 && <p>{uiText("未指定")}</p>}
    {notes?.map(note => <div key={note.id}>
      {locate?.('edit-note-' + note.id, uiText("定位解释 · {{name}}", { name: note.text }))}
      <small>{note.scene_ids ? uiText("指定场次") : note.scope ? uiText("选段") : uiText("全章")} · {note.choice === 'delegate' ? uiText("交由生成设计") : uiText("采用解释")}</small>
      {note.scope && note.excerpt && <CanvasTextPreview lines={2} text={note.excerpt} label={uiText("选段")} />}
      <CanvasTextPreview lines={2} text={note.text} label={uiText("拍摄解释")} />
      {note.implementation && <CanvasTextPreview lines={2} text={note.implementation} label={uiText("方案实现")} />}
    </div>)}
    <small>{uiText("本场补充")}</small>
    <CanvasTextPreview lines={2} label={uiText("本场补充")} text={supplement === undefined ? uiText("历史未记录") : supplement || uiText("未指定")} />
  </>
}

export function SceneEvidence({ basis, draft, scene, disabled, configure }: {
  basis: SceneTaskEvidence; draft: DraftRead; scene: DraftScene; disabled: boolean; configure: (id: string) => void
}) {
  const uiText = useUiText()
  const context = basis.context
  const current = draft.contexts?.[scene.id]
  const shared = basis.shooting_notes?.filter(note => note.id !== scene.id)
  const supplement = basis.shooting_notes?.find(note => note.id === scene.id)?.text ?? context?.note
  const explanations = draft.current_explanations?.filter(item => item.start === null || item.start === undefined ||
    (item.start < scene.span.end && scene.span.start < item.end!))
  const changedExplanations = basis.source_explanations && explanations &&
    JSON.stringify(basis.source_explanations) !== JSON.stringify(explanations)
  const changedNotes = (shared && notesChanged(shared, draft.shooting_notes ?? [], scene, draft)) ||
    (supplement !== undefined && supplement !== (current?.note ?? ''))
  const changedObjects = context && JSON.stringify(context.objects ?? []) !== JSON.stringify(current?.objects ?? [])
  const changedModel = context && (context.model_id ?? null) !== (current?.model_id ?? null)
  const text = Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')
  const locate: Locate = (id, label) => <Button type="link" disabled={disabled}
    aria-label={label} onClick={() => configure(id)}>{uiText("定位")}</Button>
  const change = (id: string, label: string) => <Button type="link" disabled={disabled}
    aria-label={uiText("修改配置 · {{module}}", { module: label })} onClick={() => configure(id + '-' + scene.id)}>
    {uiText("修改配置")}
  </Button>
  return <details>
    <summary>{uiText("生成依据")}</summary>
    <section className="storyboard-task-evidence" aria-label={uiText("任务受理依据")}>
      <h4>{uiText("文本模型")}</h4>
      <p>{basis.text_model || uiText("历史未记录")}</p>
      <small>{uiText("分镜设计依据包含原文、适用解释与已确认对象。参考图片仅用于制作。")}</small>
      <h4>{uiText("场次原文")}</h4>
      <CanvasTextPreview lines={3} label={uiText("场次原文")} text={basis.source_text || uiText("历史未记录")} />
      <EvidenceExplanations notes={basis.source_explanations} />
      <h4>{uiText("承接")}</h4>
      {basis.continuity && change('continuity', uiText("场次承接"))}
      <p>{basis.continuity ? (basis.predecessor_title || uiText("历史未记录")) + ' · ' + basis.continuity.text : uiText("独立生成")}</p>
      <Space><h4>{uiText("拍摄解释")}</h4>{change('notes', uiText("拍摄解释"))}</Space>
      {change('supplement', uiText("本场补充"))}
      <EvidenceNotes locate={locate} notes={shared} supplement={supplement} />
      <Space><h4>{uiText("对象参考")}</h4>{change('references', uiText("对象参考"))}</Space>
      {context ? <EvidenceCards items={context.objects ?? []} basis={basis} locate={locate} /> : <p>{uiText("历史未记录")}</p>}
      <Space><h4>{uiText("目标视频模型")}</h4>{change('model', uiText("目标视频模型"))}</Space>
      {basis.prepared_reference_ids && <small>{uiText("已提供视频时长与参考能力供分镜规划")}</small>}
      <p>{!context || context.model_id && !context.model_name ? uiText("历史未记录") : context.model_name || uiText("仅生成分镜设计")}</p>
    </section>
    {(changedExplanations || changedNotes || changedObjects || changedModel || text !== basis.source_text) && <details>
      <summary>{uiText("查看配置差异")}</summary>
      <section className="storyboard-task-evidence" aria-label={uiText("当前配置差异")}>
        <h4>{uiText("当前配置")}</h4>
        {text !== basis.source_text && <CanvasTextPreview lines={3} label={uiText("场次原文")} text={text} />}
        {changedExplanations && <EvidenceExplanations notes={explanations} />}
        {changedNotes && <h4>{uiText("拍摄解释")}</h4>}
        {changedNotes && <EvidenceNotes notes={appliedNotes(draft.shooting_notes ?? [], scene, draft)} supplement={current?.note ?? ''} />}
        {changedObjects && <h4>{uiText("对象参考")}</h4>}
        {changedObjects && <EvidenceCards items={current?.objects ?? []} />}
        {changedModel && <h4>{uiText("目标视频模型")}</h4>}
        {changedModel && <p>{current?.model_name || uiText("仅生成分镜设计")}</p>}
      </section>
    </details>}
  </details>
}

export function SceneRecord({ run, status, deliverable }: { run: SceneRun; status: string; deliverable: boolean }) {
  const uiText = useUiText()
  const [expanded, setExpanded] = useState(false)
  const shots = run.shots ?? []
  const segments = run.shot_timings?.reduce((sum, item) => sum + item.segment_seconds.length, 0)
  const changes = new Set(run.history.messages.flatMap(message => message.result_details ?? []))
  const next = run.question?.question ?? (run.review_status === 'blocked' ? uiText("请先修正结构错误或重做本场")
    : run.review_status === 'pending' ? uiText("确认本场警告")
    : run.status === 'failed' || run.status === 'cancelled' ? uiText("可以修改配置，或只重试本场。")
    : deliverable ? uiText("核对镜头后可创建画布") : '')
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{uiText("处理记录")}</summary>
    {expanded && <section className="storyboard-task-evidence" aria-label={uiText("本场处理记录")}>
      <strong>{status}</strong>
      {shots.length > 0 && <p>{uiText("已生成 {{count}} 镜", { count: shots.length })}
        {!!segments && ' · ' + uiText("{{count}} 个制作片段", { count: segments })}</p>}
      {Array.from(changes, change => <p key={change}>{change}</p>)}
      {run.backfill?.map(item => <p key={item.missed_id}>{item.name} · {uiText(item.choice === 'repair' ? "已更新镜头引用"
        : item.choice === 'reject' ? "不作为独立对象处理" : item.choice === 'confirm' ? "已确认对象，草案尚未更新" : "补漏待核对")}</p>)}
      <CanvasTextPreview lines={2} label={uiText("原文依据")} text={run.question?.evidence || run.source_text} />
      {next && <><h4>{uiText("下一步")}</h4><p>{next}</p></>}
    </section>}
  </details>
}

export function SceneHistory({ run }: { run: SceneRun }) {
  const uiText = useUiText()
  const { messages, tool_calls: calls, failure } = run.history
  return <>
    <details>
      <summary>{uiText("任务会话")}</summary>
      {messages.length > 0 && <WorkbenchConversation items={messages.map(message => ({
        key: message.id, role: message.role === 'user' ? 'user' : 'ai',
        placement: message.role === 'user' ? 'end' : 'start',
        content: <>{message.text}{message.result_details?.map(detail => <p key={detail}>{detail}</p>)}</>,
      }))} />}
      {calls.length > 0 && <WorkbenchChatToolCalls calls={calls} />}
      {!messages.length && !calls.length && <p>{uiText("暂无会话记录")}</p>}
    </details>
    {failure && <StoryboardFailureSections issues={failure.issues} stopReason={failure.stop_reason}
      retained={failure.draft_retained} diagnostics={failure.diagnostics}
      additionalImpact={uiText("已保留本场配置和其他场次成果。")}
      suggestion={uiText("可以修改配置，或只重试本场。")} />}
  </>
}
