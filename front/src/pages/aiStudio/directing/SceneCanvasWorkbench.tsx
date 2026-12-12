import { useUiText } from '../../../uiText'
import { withoutRunTarget } from '../generationCanvas/navigation'
import { CheckArchive } from '../generationCanvas/CheckArchive'
import { persistSceneChange } from './sceneCanvasPersistence'
import { SceneCanvasFeedback } from './SceneCanvasFeedback'
import { useCallback, useEffect, useState } from 'react'
import { Alert, Space, Spin } from 'antd'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { ApiError, StudioDirectingService, type CanvasRead, type ImageModelCard, type SceneCanvasesRead, type VideoModelCard } from '../../../services/generated'
import { TaskCenter } from '../components/TaskCenter'
import { GenerationCanvasWorkspace } from '../generationCanvas/GenerationCanvasWorkspace'
import { SceneStoryboardPreparation } from './SceneStoryboardPreparation'
import { SceneStoryboardCheck } from './SceneStoryboardCheck'
import { saveChapterBrowse, workbenchManagementLocation } from './chapterNavigation'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchTheme } from '../../../components/workbench/WorkbenchTheme'
import { storyboardCanvasLayout } from './storyboardCanvasLayout'
import { StoryboardVisualContinuity } from './StoryboardVisualContinuity'
import { activeVisualContinuity, continuityResults, newContinuityResult, plannedTailStatus, storyboardShotIndex, visualContinuitySources } from './visualContinuityRules'

import { canOpenStoryboardCanvas } from './storyboardCanvasAccess'

type Scope = { projectId: string; chapterId: string; sequenceId: string }

const videoActionLabels: Record<string, string> = {
  queued: '排队中', running: '运行中', failed: '重试生成', succeeded: '再次生成',
}

/** 打开经过场次归属核对的共同画布，返回时带上当前画布和任务。 */
function SceneCanvasHost({ projectId, chapterId, sequenceId, canvasId }: Scope & { canvasId: string }) {
  const uiText = useUiText()
  const [query, setQuery] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const selectedTaskId = query.get('storyboardTask')
  const [scene, setScene] = useState<SceneCanvasesRead>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true); setLoadError('')
    const request = StudioDirectingService.directingSceneCanvases({ projectId, chapterId, sequenceId })
    void request.then(response => {
      if (!active) return
      if (!response.data) throw new Error(uiText("无法读取本场画布"))
      setScene(response.data)
    }).catch(cause => {
      if (!active) return
      setLoadError(apiErrorMessage(cause))
      if (cause instanceof ApiError && cause.status === 404) setScene(undefined)
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false; request.cancel() }
  }, [uiText, projectId, chapterId, sequenceId, canvasId, refresh])
  useEffect(() => {
    const reload = () => setRefresh(value => value + 1)
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [])
  const rememberOpened = useCallback((canvas: CanvasRead) => {
    if (canvas.scene?.chapter_id === chapterId && canvas.scene.sequence_id === sequenceId) {
      saveChapterBrowse(projectId, chapterId, { managementCanvas: canvas.id })
    }
  }, [projectId, chapterId, sequenceId])
  const retry = <Button disabled={loading} onClick={() => setRefresh(value => value + 1)}>{uiText("重试读取场次")}</Button>
  const management = (step: 'division' | 'storyboard' = 'storyboard', taskId = selectedTaskId) => navigate(workbenchManagementLocation(
    projectId, chapterId, sequenceId, step, step === 'storyboard' ? { canvas: canvasId, storyboardTask: taskId } : undefined),
  { state: location.state })
  const summary = scene?.canvases.find(canvas => canvas.id === canvasId)
  if (summary && !canOpenStoryboardCanvas(summary)) return <Navigate replace state={location.state}
    to={workbenchManagementLocation(projectId, chapterId, sequenceId, 'storyboard',
      { canvas: canvasId, storyboardTask: selectedTaskId ?? summary.latest_storyboard?.task_id })} />
  if (summary && scene) {
    return <GenerationCanvasWorkspace sceneSave={persistSceneChange} renderFeedback={current => <SceneCanvasFeedback current={current} />} key={canvasId} projectId={projectId} canvasId={canvasId}
      onCloseRunHistory={() => setQuery(withoutRunTarget, { replace: true, state: location.state })}
      targetRun={query.get('run')} targetNode={query.get('node')} targetCheck={query.get('check')} targetReport={query.get('report')}
      layoutPolicy={storyboardCanvasLayout}
      hostError={loadError} hostErrorAction={loadError ? retry : undefined}
      onCanvasRead={rememberOpened}
      back={{ label: uiText("返回工作台管理"), onClick: () => management() }}
      renderModelCardMenu={context => <StoryboardVisualContinuity {...context} />}
      modelCardSources={visualContinuitySources}
      renderModelCardAction={({ card, document, runs, runStatus, disabled, checking, precheck }) => {
        if (card.type !== 'model.video') return null
        const shot = document.storyboard?.shots.find(item => item.model_card_ids.includes(card.id))
        if (!shot) return null
        const shotCard = document.cards?.find(item => item.id === shot.card_id)
        const name = shotCard && 'name' in shotCard && shotCard.name || '镜头'
        const label = shot.model_card_ids.length > 1 ? uiText("{{name}} · 片段 {{value2}}", { name, value2: shot.model_card_ids.indexOf(card.id) + 1 }) : name
        const laterShot = storyboardShotIndex(document, card.id) > 0
        const adopted = activeVisualContinuity(document, card.id)
        const updated = adopted && newContinuityResult(continuityResults(document, card.id, runs), adopted.origin, runs)
        const tail = plannedTailStatus(document, card.id, runs)
        const edit = 'video_intent' in card && card.video_intent === 'edit'
        const actionLabel = edit && runStatus !== 'queued' && runStatus !== 'running'
          ? '配置视频编辑' : videoActionLabels[runStatus ?? ''] || '生成视频'
        return <><span title={label}>{label}</span>
          {tail && <span>{tail.label}</span>}
          {updated ? <span role="status" title={uiText("来源镜头有新结果。当前仍使用原选帧。")}>{uiText("来源镜头有新结果")}</span>
            : !tail && (adopted ? <span>{uiText("已采用前镜画面")}</span> : laterShot &&
              <span title={uiText("未采用前镜画面，直接生成可能出现画面不连续")}>{uiText("未采用前镜画面")}</span>)}
          <Button size="small" variant="primary" disabled={disabled} loading={checking} onClick={event => precheck(event.currentTarget)}>
            {uiText(actionLabel)}
          </Button></>
      }}
      renderSceneActions={({ current, document, editable, requestLeave, saving, prepareReview, applyReview, reloadReview }) => {
        if (!current || !document?.fixed_source) return null
        const basis = document.cards?.find(card => card.id === document.fixed_source?.card_id)
        const modelIds = new Set(document.storyboard?.shots.flatMap(shot => shot.model_card_ids))
        const models = document.cards?.filter((card): card is ImageModelCard | VideoModelCard =>
          modelIds.has(card.id) && (card.type === 'model.image' || card.type === 'model.video'))
        const model = models?.find(card => card.model_id) ?? models?.[0]
        return <><CheckArchive projectId={projectId} canvasId={current.id} revision={current.revision}
          targetReportId={current.document.cards?.some(card => card.id === query.get('check') && card.type === 'review.check') ? undefined : query.get('report') || undefined} />
          <SceneStoryboardPreparation key={current.id} scope={{ projectId, chapterId, sequenceId }}
          navigationKey={location.key} selectedTaskId={selectedTaskId} editable={editable && !!scene.sequence.is_current}
          onReviewRetry={taskId => void requestLeave().then(allowed => { if (allowed) management('storyboard', taskId) })}
          target={{ id: current.id, appliedTaskId: current.document.storyboard?.task_id ?? undefined,
            sourceChanged: !!current.source_changed ||
              !!basis && 'text' in basis && basis.text !== scene.sequence.source_text ||
              !!basis && 'selection_start' in basis && (basis.selection_start !== scene.sequence.span?.start ||
                basis.selection_end !== scene.sequence.span?.end),
            sourceReady: !!scene.sequence.is_current && !scene.sequence.source_changed,
            productionModelId: model?.model_id ?? undefined,
            pendingModality: model?.type === 'model.video' ? 'video' : 'image',
            confirmSource: () => void requestLeave().then(allowed => { if (allowed) management('division') }),
          }} onResult={result => {
            if (result.canvas_id === current.id) navigate(workbenchManagementLocation(projectId, chapterId, sequenceId, 'storyboard', { canvas: current.id, storyboardTask: result.task_id }),
              { replace: true, state: location.state })
          }} />
          {!!current.document.storyboard?.shots.length && <SceneStoryboardCheck current={current}
            scope={{ projectId, chapterId, sequenceId }} editable={editable && !!scene.sequence.is_current} saving={saving}
            prepare={prepareReview} apply={applyReview} reload={reloadReview} />}
        </>
      }} />
  }
  return <WorkbenchTheme adaptive>
    <WorkspaceLayout className="workbench-ui storyboard-canvas-fallback" aria-label={uiText("工作台画布")}>
      <PageToolbar title={uiText("工作台画布")}>
        <Space wrap><Button onClick={() => management()}>{uiText("返回工作台管理")}</Button><TaskCenter workbench /></Space>
      </PageToolbar>
      <WorkspaceScrollPanel>
        {loadError ? <Alert type="error" showIcon message={loadError} action={retry} /> : loading
          ? <Spin aria-label={uiText("正在读取本场画布")} />
          : <Alert type="error" showIcon message={uiText("此画布不属于当前场次或已不可用")} />}
      </WorkspaceScrollPanel>
    </WorkspaceLayout>
  </WorkbenchTheme>
}

export function SceneCanvasWorkbench() {
  const { projectId, chapterId, sequenceId } = useParams()
  const [query] = useSearchParams()
  const { state } = useLocation()
  if (!projectId || !chapterId || !sequenceId) return null
  const canvasId = query.get('canvas')
  if (canvasId === null) return <Navigate replace state={state}
    to={workbenchManagementLocation(projectId, chapterId, sequenceId, query.has('objectTask') ? 'objects' : 'storyboard',
      { canvas: query.get('selected'), storyboardTask: query.get('storyboardTask'), objectTask: query.get('objectTask') })} />
  return <SceneCanvasHost key={JSON.stringify([projectId, chapterId, sequenceId, canvasId])} {...{ projectId, chapterId, sequenceId, canvasId }} />
}
