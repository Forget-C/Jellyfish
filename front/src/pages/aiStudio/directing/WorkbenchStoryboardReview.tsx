import { useUiText } from '../../../uiText'
import { persistSceneChange } from './sceneCanvasPersistence'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Drawer, Space, Spin } from 'antd'
import { StudioDirectingService as Directing, type SceneCanvasSummary, type StoryboardTaskRead } from '../../../services/generated'
import { useGenerationCanvasEditor } from '../generationCanvas/useGenerationCanvasEditor'
import { SceneStoryboardReview, StoryboardReviewFindings } from './SceneStoryboardReview'
import { WorkbenchStoryboardRetry } from './WorkbenchStoryboardRetry'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { WorkbenchChatStatus } from '../../../components/workbench/WorkbenchChatTurn'
import { StoryboardConversation } from './StoryboardConversation'
import { StoryboardProductionChoice } from './StoryboardProductionChoice'
import { StoryboardContinuitySummary } from './StoryboardContinuitySummary'
import { storyboardTaskStage } from './storyboardTaskStage'
import { StoryboardBasisPreview } from './StoryboardBasisPreview'

/** 管理页处理候选；共同编辑器保留保存、修订、应用回执与撤销校验。 */
export function WorkbenchStoryboardReview({ projectId, chapterId, sequenceId, canvas, historical, onClose, onChange, onSubmissionChange, onEnter, onReviewSource, candidateId, quickEntry = false, interactiveEntry }: {
  candidateId?: string
  quickEntry?: boolean
  interactiveEntry?: boolean
  projectId: string; chapterId: string; sequenceId: string; canvas: SceneCanvasSummary; historical: boolean
  onClose: () => void; onChange: (acceptedTaskId?: string) => void; onEnter: () => void; onReviewSource: () => void
  onSubmissionChange: (submitting: boolean) => void
}) {
  const uiText = useUiText()
  const [loadedTask, setTask] = useState<StoryboardTaskRead>()
  const [error, setError] = useState('')
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [productionTaskId, setProductionTaskId] = useState<string>()
  const entering = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const displayedTask = !candidateId || candidateId === canvas.latest_storyboard?.task_id ? canvas.latest_storyboard : undefined
  const taskId = productionTaskId ?? candidateId ?? displayedTask?.task_id
  useEffect(() => {
    if (!taskId) return
    let active = true
    setError('')
    const request = Directing.directingStoryboardGet({ projectId, chapterId, sequenceId, taskId })
    void request.then(({ data }) => { if (active && data) setTask(data) })
      .catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false; request.cancel() }
  }, [projectId, chapterId, sequenceId, taskId, displayedTask?.status, displayedTask?.stage, refresh])
  const task = loadedTask?.task_id === taskId ? loadedTask : undefined
  const interactive = task?.interactive ?? interactiveEntry
  const canReviewRisks = !!task?.candidate && task.status === 'succeeded' && !historical &&
    (task.review_state === 'conflict' || task.review_state === 'warning')
  const editor = useGenerationCanvasEditor(projectId, task && (!interactive || canReviewRisks) ? canvas.id : null, false, persistSceneChange)
  const applied = task?.status === 'succeeded' && canvas.applied_storyboard_task_id === task.task_id
  const active = task?.status === 'queued' || task?.status === 'running'
  const title = uiText(interactive ? '分镜生成助手' : '处理分镜提取结果')
  const ownership = editor.ownership
  const matched = editor.current?.scene?.chapter_id === chapterId && editor.current.scene.sequence_id === sequenceId
  const finishApplication = () => {
    editor.handoffStoryboardApplication(); onChange()
    if (mounted.current) onEnter()
  }
  const enter = async () => {
    if (!task || entering.current) return
    entering.current = true
    const prepared = await editor.prepareReview()
    if (prepared && await editor.applyReviewedCandidate({ chapterId, sequenceId, taskId: task.task_id },
      { expected_revision: prepared.revision, overwrite_card_ids: [] })) {
      finishApplication()
    }
  }
  useEffect(() => {
    if (quickEntry && matched && task?.status === 'succeeded' && !task.interactive && task.candidate &&
      !task.pending_application && !task.repair_details && !task.structure_issues?.length && !task.retry_of_task_id && ownership.editable && !editor.recovery && !editor.conflict) void enter()
  })
  return <Drawer className="app-detail-drawer management-storyboard-review" open aria-label={title} title={title} width="min(720px, 100vw)" onClose={onClose}
    footer={<div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <Button onClick={onClose}>{uiText(interactive ? '关闭助手' : '暂不处理')}</Button><div ref={setActionHost} />
    </div>}>
    {/* 当前 Drawer 版本不透传可访问名称到 dialog 面板。 */}
    <div ref={node => node?.closest('[role="dialog"]')?.setAttribute('aria-label', title)}>
    <Space direction="vertical" style={{ width: '100%' }}>
      <h3>{canvas.name}</h3>
      {interactive ? <>
        {error && <Alert showIcon type="error" message={error} action={<Button onClick={() => setRefresh(value => value + 1)}>{uiText("重试读取任务")}</Button>} />}
        {taskId ? <StoryboardConversation key={taskId} taskId={taskId} active={!task || active}
          progress={task?.status === 'queued' ? uiText('分镜排队中') : storyboardTaskStage(task?.stage ?? displayedTask?.stage)}
          applied={applied} onEnter={onEnter} historicalFailure={historical || !displayedTask}
          resultDetails={applied && <StoryboardContinuitySummary projectId={projectId} canvasId={canvas.id} taskId={taskId} />} />
          : !error && <WorkbenchChatStatus title={uiText("分镜正在生成，关闭助手后会继续。")} />}
        {task?.frozen_basis && <details><summary>{uiText('本次分镜依据')}</summary>
          <StoryboardBasisPreview basis={task.frozen_basis} readOnly emptyText={uiText('本次未采用对象参考')} />
        </details>}
        {typeof task?.production_base_revision === 'number' && applied && !historical &&
          <StoryboardProductionChoice key={task.task_id} scope={{ projectId, chapterId, sequenceId, taskId: task.task_id }}
            revision={task.production_base_revision} onAccepted={result => {
              setTask(result); setProductionTaskId(result.task_id); onChange(result.task_id)
            }} />}
        {task && !applied && task.candidate && (task.review_state === 'incomplete' || !!task.production_conflicts?.length) &&
          <details><summary>{uiText('查看保留的分镜草案')}</summary>
            <ul>{task.candidate.document.storyboard?.shots.map((shot, index) => {
              const card = task.candidate?.document.cards?.find(item => item.id === shot.card_id)
              return <li key={shot.shot_id}>{uiText('镜头 {{index}}', { index: index + 1 })} ·
                {card && 'visible_result' in card && card.visible_result?.text}</li>
            })}</ul>
          </details>}
        {canReviewRisks && task && !applied && <SceneStoryboardReview key={task.task_id} inline risksOnly actionHost={actionHost}
          scope={{ projectId, chapterId, sequenceId, taskId: task.task_id }}
          editable={!!matched && ownership.editable && !editor.recovery && !editor.conflict}
          prepare={editor.prepareReview} reload={editor.reload} applying={editor.saving} saveError={editor.error}
          report={task.review} candidate={task.candidate} onAlreadyApplied={() => { setRefresh(value => value + 1); onChange() }}
          onRepaired={setTask}
          apply={async choice => {
            const saved = await editor.applyReviewedCandidate({ chapterId, sequenceId, taskId: task.task_id }, choice)
            if (saved) { editor.handoffStoryboardApplication(); setRefresh(value => value + 1); onChange() }
            return saved
          }} />}
        {!canReviewRisks && task && !active && !applied && task.review &&
          <StoryboardReviewFindings report={task.review} candidate={task.candidate} />}
      </> : <>
      <p>{uiText("修正与风险确认只影响候选，应用后才更新画布。")}</p>
      {(error || editor.error) && <Alert showIcon type="error" message={error || editor.error} action={error && <Button onClick={() => setRefresh(value => value + 1)}>{uiText("重试读取任务")}</Button>} />}
      {!task && !error && <Spin aria-label={uiText("正在读取分镜问题")} />}
      {!ownership.editable && <Alert type="warning" showIcon message={ownership.message || uiText("请先结束其他页面的编辑，再取得编辑权。")}
        action={<Button onClick={ownership.takeEditing}>{uiText("取得编辑权")}</Button>} />}
      {ownership.state === 'choice' && <Space>
        <Button onClick={() => ownership.chooseHandoff('save')}>{uiText("保存后交接")}</Button>
        <Button onClick={() => ownership.chooseHandoff('discard')}>{uiText("放弃后交接")}</Button>
        <Button onClick={ownership.cancelHandoff}>{uiText("取消交接")}</Button>
      </Space>}
      {editor.storageError && <Alert type="warning" showIcon message={editor.storageError} />}
      {editor.conflict && <Alert type="warning" message={uiText("画布已有并发修改，请核对最新内容后重新确认差异。")}
        action={<Button onClick={() => editor.reload()}>{uiText("使用服务器内容并重新核对")}</Button>} />}
      {editor.recovery && <Alert type="warning" message={uiText("发现本地未保存内容，请核实后继续。")} action={<Space>
        <Button disabled={!ownership.editable} onClick={editor.restore}>{uiText("恢复本地内容")}</Button>
        <Button disabled={!ownership.editable} onClick={() => editor.reload()}>{uiText("使用服务器内容")}</Button>
      </Space>} />}
      {(task?.status === 'queued' || task?.status === 'running') && <p role="status">{uiText("提取或审查正在进行，关闭后可继续查看进度。")}</p>}
      {task?.error && task.status !== 'failed' && task.status !== 'cancelled' && <Alert type={task.structure_issues?.length ? 'warning' : 'error'} showIcon
        message={task.structure_issues?.length ? uiText("提取结果需要处理，请核对下方问题并选择处理方式。") : uiText("提取未完成，请核对依据后重试。")}
        description={!task.structure_issues?.length && <details><summary>{uiText("查看失败原因")}</summary>{task.error}</details>} />}
      {task?.status === 'failed' && task.repair_details && <details><summary>{uiText("查看此前候选与修正记录")}</summary>
        <p>{task.repair_details.reason}</p>
        <StoryboardReviewFindings report={task.repair_details.before_review} candidate={task.candidate} />
        {task.repair_details.changes?.map((change, index) => <p key={index}>{change.field_id}：{change.before} → {change.after}</p>)}
      </details>}
      {task?.candidate && task.status === 'succeeded' && task.task_id !== editor.current?.document.storyboard?.task_id &&
        <SceneStoryboardReview key={task.task_id} inline actionHost={actionHost} onAlreadyApplied={finishApplication} scope={{ projectId, chapterId, sequenceId, taskId: task.task_id }}
          editable={!!matched && ownership.editable && !editor.recovery && !editor.conflict}
          prepare={editor.prepareReview} reload={editor.reload} applying={editor.saving} saveError={editor.error}
          report={task.review} candidate={task.candidate} repairDetails={task.repair_details} structureIssues={task.structure_issues}
          reviewedOverwrite={task.reviewed_overwrite_card_ids} onOpenCanvas={canvas.applied_storyboard_task_id ? onEnter : undefined}
          onRepairAccepted={onChange} onRepairSubmissionChange={onSubmissionChange}
          onRepaired={result => { setTask(result); onChange() }}
          apply={async choice => {
            const applied = await editor.applyReviewedCandidate({ chapterId, sequenceId, taskId: task.task_id }, choice)
            if (applied) {
              finishApplication()
            }
            return applied
          }} />}
      {editor.current?.document.storyboard && !editor.recovery && <Button onClick={() => {
        editor.handoffStoryboardApplication(); onEnter()
      }}>{uiText("进入当前画布")}</Button>}
      </>}
      {displayedTask && task && <WorkbenchStoryboardRetry inline assistantMode={!!interactive} actionHost={actionHost} {...{ projectId, chapterId, sequenceId, canvas, historical, onReviewSource }}
        onAccepted={onChange} onSubmissionChange={onSubmissionChange} />}
    </Space>
    </div>
  </Drawer>
}
