import { useUiText } from '../../../uiText'
import { withoutRunTarget } from '../generationCanvas/navigation'
import { CheckArchive } from '../generationCanvas/CheckArchive'
import { persistSceneChange } from './sceneCanvasPersistence'
import { SceneCanvasFeedback } from './SceneCanvasFeedback'
import { useEffect, useState } from 'react'
import { Alert, Space, Spin } from 'antd'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { ApiError, StudioDirectingService, type SceneCanvasesRead, type StoryboardTaskRead } from '../../../services/generated'
import { TaskCenter } from '../components/TaskCenter'
import { GenerationCanvasWorkspace } from '../generationCanvas/GenerationCanvasWorkspace'
import { SceneStoryboardReview } from './SceneStoryboardReview'
import { SceneStoryboardCheck } from './SceneStoryboardCheck'
import { chapterLocation } from './chapterNavigation'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchTheme } from '../../../components/workbench/WorkbenchTheme'
import { storyboardCanvasLayout } from './storyboardCanvasLayout'
import { StoryboardVisualContinuity } from './StoryboardVisualContinuity'
import { activeVisualContinuity, continuityResults, newContinuityResult, plannedTailStatus, productionShot, storyboardShotIndex, visualContinuitySources } from './visualContinuityRules'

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
  const [scene, setScene] = useState<SceneCanvasesRead>()
  const [candidate, setCandidate] = useState<StoryboardTaskRead>()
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
  const retry = <Button disabled={loading} onClick={() => setRefresh(value => value + 1)}>{uiText("重试读取场次")}</Button>
  const back = chapterLocation(projectId, chapterId)
  const summary = scene?.canvases.find(canvas => canvas.id === canvasId)
  const pending = summary?.storyboard_review_required && summary.applied_storyboard_task_id && summary.candidate_storyboard_task_id
  useEffect(() => {
    if (!pending) { setCandidate(undefined); return }
    const request = StudioDirectingService.directingStoryboardCandidate({ projectId, chapterId, sequenceId, canvasId, taskId: pending })
    let active = true
    void request.then(({ data }) => { if (active && data?.pending_application) setCandidate(data) })
      .catch(error => { if (active) setLoadError(apiErrorMessage(error)) })
    return () => { active = false; request.cancel() }
  }, [projectId, chapterId, sequenceId, canvasId, pending])
  if (summary && !canOpenStoryboardCanvas(summary)) return <Navigate replace state={location.state}
    to={back} />
  if (summary && scene) {
    return <GenerationCanvasWorkspace sceneSave={persistSceneChange} renderFeedback={current => <SceneCanvasFeedback current={current} />} key={canvasId} projectId={projectId} canvasId={canvasId}
      onCloseRunHistory={() => setQuery(withoutRunTarget, { replace: true, state: location.state })}
      targetRun={query.get('run')} targetNode={query.get('node')} targetCheck={query.get('check')} targetReport={query.get('report')}
      layoutPolicy={storyboardCanvasLayout}
      hostError={loadError} hostErrorAction={loadError ? retry : undefined}
      back={{ label: uiText("返回章节画布"), onClick: () => navigate(back) }}
      renderModelCardMenu={context => <StoryboardVisualContinuity {...context} />}
      modelCardSources={visualContinuitySources}
      renderModelCardAction={({ card, document, runs, runStatus, disabled, checking, precheck }) => {
        if (card.type !== 'model.video') return null
        const shotCard = productionShot(document, card.id)
        const adopted = activeVisualContinuity(document, card.id)
        if (!shotCard && !adopted) return null
        const segments = shotCard?.productions?.filter(item => item.role === 'segment') ?? []
        const index = segments.findIndex(item => item.model_card_id === card.id)
        const name = shotCard?.name || '镜头'
        const label = segments.length > 1 && index >= 0 ? uiText("{{name}} · 片段 {{value2}}", { name, value2: index + 1 }) : name
        const laterShot = storyboardShotIndex(document, card.id) > 0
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
      renderSceneActions={({ current, document, editable, saving, prepareReview, applyReview, reloadReview }) => {
        if (!current || !document?.fixed_source) return null
        return <><CheckArchive notes={document.material_notes} projectId={projectId} canvasId={current.id} revision={current.revision}
          targetReportId={current.document.cards?.some(card => card.id === query.get('check') && card.type === 'review.check') ? undefined : query.get('report') || undefined} />
          {candidate?.candidate && candidate.canvas_id === canvasId && candidate.task_id !== current.document.storyboard?.task_id &&
            <SceneStoryboardReview key={candidate.task_id} scope={{ projectId, chapterId, sequenceId, taskId: candidate.task_id }}
              editable={editable && !!scene.sequence.is_current} applying={saving} report={candidate.review}
              prepare={prepareReview} reload={reloadReview} candidate={candidate.candidate} onRepaired={setCandidate}
              reviewedOverwrite={candidate.reviewed_overwrite_card_ids} reviewedProductions={candidate.reviewed_overwrite_productions}
              apply={choice => applyReview({ chapterId, sequenceId, taskId: candidate.task_id }, choice)} />}
          {!!current.document.storyboard?.shots.length && <SceneStoryboardCheck current={current}
            scope={{ projectId, chapterId, sequenceId }} editable={editable && !!scene.sequence.is_current} saving={saving}
            prepare={prepareReview} apply={applyReview} reload={reloadReview} />}
        </>
      }} />
  }
  return <WorkbenchTheme adaptive>
    <WorkspaceLayout className="workbench-ui storyboard-canvas-fallback" aria-label={uiText("工作台画布")}>
      <PageToolbar title={uiText("工作台画布")}>
        <Space wrap><Button onClick={() => navigate(back)}>{uiText("返回章节画布")}</Button><TaskCenter workbench /></Space>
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
    to={chapterLocation(projectId, chapterId)} />
  return <SceneCanvasHost key={JSON.stringify([projectId, chapterId, sequenceId, canvasId])} {...{ projectId, chapterId, sequenceId, canvasId }} />
}
