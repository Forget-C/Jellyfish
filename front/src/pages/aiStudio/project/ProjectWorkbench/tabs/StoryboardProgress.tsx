import { Button, Image, Select, Tag } from 'antd'
import { WorkbenchChatToolCalls } from '../../../../../components/workbench/WorkbenchChatTurn'
import { WorkbenchConversation } from '../../../../../components/workbench/WorkbenchConversation'
import type { DraftRead, DraftScene, SceneRun } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { StoryboardFailureSections } from '../../../directing/StoryboardFailureSections'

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
    const done = !missing && run?.status === 'succeeded' && !review && !expired && !stale
    const status = missing ? uiText("模型已删除") : run?.cancel_requested ? uiText("取消中") : expired ? uiText("参考已失效")
      : stale && draft.blocked_scenes?.[scene.id] && scene.predecessor_id ? uiText("待核对承接") : stale ? uiText("需重新生成")
      : run?.question ? uiText("待答复") : run?.review_status === 'blocked' ? uiText("待修正") : review ? uiText("待核对")
        : failed ? (run.status === 'failed' ? uiText("生成失败") : uiText("已取消"))
          : done ? uiText("已完成") : run?.status === 'queued' ? uiText("排队中")
            : run ? uiText("生成中") : draft.blocked_scenes?.[scene.id] ? uiText("配置受阻")
            : draft.waiting_scene_ids?.includes(scene.id) && runs.get(scene.predecessor_id!)?.review_status !== 'passed'
              ? uiText("已授权等待") : waiting ? uiText("待承接") : uiText("待生成")
    const todo = !!(missing || expired || run?.question || review || failed ||
      (waiting && draft.waiting_scene_ids?.includes(scene.id) && runs.get(scene.predecessor_id!)?.review_status === 'passed'))
    const count = run?.shots?.length || run?.history.failure?.shot_count
    const shots = count ? uiText("{{count}} 镜", { count }) : '—'
    return { scene, number: draft.scenes.indexOf(scene) + 1, run, status, shots, done, todo, failed, issue }
  })
  const todos = rows.filter(row => row.todo)
  const current = rows.find(row => row.scene.id === sceneId)
    ?? rows[0]
  const nextTodo = todos[(todos.indexOf(current) + 1) % todos.length]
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
    <Select className="storyboard-scene-picker" aria-label={uiText("查看场次")} value={current?.scene.id}
      onChange={choose} options={rows.map(row => ({ value: row.scene.id, label: [row.number, row.status, row.shots, row.scene.title].join(' · ') }))} />
  </nav>
  return { current, summary, navigation, completed, nextTodo, todoCount: todos.length }
}

export function SceneEvidence({ run, previous }: { run: SceneRun; previous?: DraftScene }) {
  const uiText = useUiText()
  const context = run.context
  const { messages, tool_calls: calls, failure } = run.history
  return <>
    <details>
      <summary>{uiText("生成依据")}</summary>
      <dl>
        <dt>{uiText("场次原文")}</dt><dd>{run.source_text}</dd>
        <dt>{uiText("拍摄解释")}</dt><dd>{context?.note || uiText("未指定")}</dd>
        <dt>{uiText("文本模型")}</dt><dd>{run.text_model}</dd>
        <dt>{uiText("视频模型")}</dt><dd>{context?.model_name || uiText("仅生成分镜设计")}</dd>
        <dt>{uiText("承接")}</dt><dd>{run.continuity ? <>{previous?.title} · {run.continuity.text}</> : uiText("独立生成")}</dd>
        <dt>{uiText("对象参考")}</dt>
        {!context?.objects?.length && <dd>{uiText("未指定")}</dd>}
        {context?.objects?.map(item => <dd key={item.id}>
          <strong>{item.name}</strong> · {item.excerpt || uiText("未关联原文")}<p>{item.description}</p>
          {item.image_file_id && <Image width={88} alt={uiText("{{name}}的参考图", { name: item.name })}
            src={buildFileDownloadUrl(item.image_file_id)} />}
        </dd>)}
      </dl>
    </details>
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
