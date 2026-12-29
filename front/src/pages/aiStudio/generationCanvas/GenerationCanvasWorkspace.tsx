import { arrangedPositions, positionText } from './ShotPositions'
import { CanvasDesign, OpenShotDesign } from './CanvasDesign'
import { useCurrentUser } from '../../../store/useCurrentUser'
import type { AssistantLayoutEditor, AssistantLayoutOutcome } from './assistantLayoutEditor'
import { useUiText } from '../../../uiText'
import { type WritePrompt, WritePromptContext, type AskCheckRepair, CheckRepairContext, PromptBasisAnalysisContext, PromptDraftContext, PromptEditingContext, PromptEditingActiveContext } from './PromptEditingContext'
import { useMemo, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Alert, Empty, Space } from 'antd'
import { useBlocker, useNavigate } from 'react-router-dom'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCatalog, CanvasDocument, CanvasRead, CanvasAssistantLayout, TextContentCard, ImageContentCard, VideoContentCard, StoryboardApplication } from '../../../services/generated'
import { useGenerationCanvasEditor, type CanvasSettingsChanges, type StoryboardReviewPreparation, type StoryboardScope, type PendingSave } from './useGenerationCanvasEditor'
import { GenerationCanvasGraph, type CanvasModelCardActionContext, type CanvasModelCardMenuContext } from './GenerationCanvasGraph'
import type { GenerationCanvasLayoutPolicy } from './generationLayout'
import { useGenerationCanvasRuntime } from './useGenerationCanvasRuntime'
import { RunPreview, RunPreviewActions } from './RunPreview'
import { isEditCapabilityIssue } from './videoCardOptions'
import { RunHistory, RunUpdates } from './RunHistory'
import { CanvasFiles } from './CanvasFiles'
import { readAssistantHighlight, storeAssistantHighlight, type AssistantHighlight } from './assistantHighlight'
import { CanvasAssistant } from './CanvasAssistant'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { CanvasAppearancePicker } from '../../../components/workbench/CanvasAppearancePicker'
import { WorkbenchTheme } from '../../../components/workbench/WorkbenchTheme'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDetailsProvider } from '../../../components/workbench/WorkbenchDetails'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useGraphBrowse } from './useGraphBrowse'
import { CanvasToolbarMenu } from './CanvasToolbarMenu'
import { WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { ArrowLeftOutlined, ArrowRightOutlined, SaveOutlined, MoreOutlined, UndoOutlined, RedoOutlined } from '@ant-design/icons'
import '../directing/canvasWorkbench.css'
import { TaskCenter } from '../components/TaskCenter'
import './generationCanvas.css'
import type { CanvasSourceItem } from './CanvasSourcePopover'
import { withEditorPrompt } from './inputBindings'
import type { GenerationCard } from './graphRules'
import type { CanvasInspectTarget } from './canvasDiagnosticNavigation'

/** 优先展示不同卡片的正文，完整快照保留配置、连线和其他非文本差异。 */
function RecoveryVersion({ label, value, other }: { label: string; value?: CanvasDocument; other?: CanvasDocument }) {
  const uiText = useUiText()
  const [snapshot, setSnapshot] = useState(false)
  const reference = new Map(other?.cards?.map(card => [card.id, card]))
  return <section aria-label={label}>
    <strong>{label} · {value?.name}</strong>
    {value ? <div className="canvas-recovery-document">
      <Button variant="quiet" size="small" onClick={() => setSnapshot(current => !current)}>
        {snapshot ? uiText("返回正文对比") : uiText("查看完整画布数据")}
      </Button>
      {snapshot ? <pre>{JSON.stringify(value, null, 2)}</pre> : value.cards?.map(card => {
        if (JSON.stringify(card) === JSON.stringify(reference.get(card.id))) return null
        return <div key={card.id}>
          {value.display_titles?.[`card:${card.id}`] || ('name' in card && card.name) || card.id}
          {card.type === 'direction.shot' && ('production_positions' in card || 'alternatives' in card) && arrangedPositions(card).map(item =>
            <div key={item.alternative + ':' + item.position_id}>
              {positionText(uiText, item)} · {item.selection
                ? item.selection.card_id + ' · ' + item.selection.file_id.slice(0, 8)
                : uiText('未选片')}
            </div>)}
          {card.type === 'content.text' && 'text' in card && card.text && <CanvasTextPreview text={card.text} label={uiText("正文")} />}
        </div>
      })}
    </div> : <p>{uiText("未能读取最新内容，保留本地前会再次核对。")}</p>}
  </section>
}

/** 浏览仅限同一画布的真实位置，不使用业务内容撤销记录。 */
function CanvasHistoryControls({ storageKey, requestLeave }: { storageKey: string; requestLeave: () => Promise<boolean> }) {
  const uiText = useUiText()
  const { canBrowse } = useGraphBrowse(storageKey)
  const navigate = useNavigate()
  const browse = async (offset: -1 | 1) => { if (canBrowse(offset) && await requestLeave()) navigate(offset) }
  return <nav className="canvas-browse-history" aria-label={uiText("画布浏览历史")}>
    <WorkbenchIconButton label={uiText("后退")} variant="quiet" icon={<ArrowLeftOutlined />} disabled={!canBrowse(-1)} onClick={() => void browse(-1)} />
    <WorkbenchIconButton label={uiText("前进")} variant="quiet" icon={<ArrowRightOutlined />} disabled={!canBrowse(1)} onClick={() => void browse(1)} />
  </nav>
}

/** 宿主操作使用相同的离开保护和编辑门禁。 */
interface CanvasManagementContext {
  current: CanvasRead | undefined
  saving: boolean
  editable: boolean
  running: boolean
  canEdit: () => boolean
  requestLeave: () => Promise<boolean>
  document?: CanvasDocument
  settingsBlocked: boolean
  settingsPending: boolean
  settingsDraft?: CanvasSettingsChanges
  clearSettingsDraft: () => void
  settingsError: string
  saveSettings: (changes: CanvasSettingsChanges) => Promise<boolean>
}

type CanvasLayoutPolicy = (document: CanvasDocument, beforeApplication?: CanvasDocument) => GenerationCanvasLayoutPolicy | undefined

export type WorkbenchModelMenuContext = CanvasModelCardMenuContext & {
  prepare: () => Promise<CanvasRead | undefined>
  commit: (revision: number, requestId: string, transform: (before: CanvasDocument, catalog: CanvasCatalog) => CanvasDocument) => Promise<boolean>
}

interface GenerationCanvasWorkspaceProps {
  chapterId?: string
  freeDraft?: boolean
  openCanvasDesign?: boolean
  sceneSave?: (projectId: string, canvas: CanvasRead, command: PendingSave) => Promise<CanvasRead>
  renderFeedback?: (current?: CanvasRead) => ReactNode
  layoutPolicy?: CanvasLayoutPolicy
  projectId: string
  canvasId: string | null
  back: { label: string; onClick: () => void }
  renderCanvasManagement?: (context: CanvasManagementContext, focusMenu: () => void, records: ReactNode) => ReactNode
  renderSceneActions?: (context: CanvasManagementContext & { document?: CanvasDocument;
    prepareReview: () => Promise<StoryboardReviewPreparation | undefined>;
    applyReview: (scope: StoryboardScope, choice: StoryboardApplication) => Promise<boolean>;
    reloadReview: () => Promise<boolean>;
  }) => ReactNode
  renderModelCardAction?: (context: CanvasModelCardActionContext) => ReactNode
  renderModelCardMenu?: (context: WorkbenchModelMenuContext) => ReactNode
  modelCardSources?: (card: GenerationCard, document: CanvasDocument) => CanvasSourceItem[]
  onCanvasRead?: (canvas: CanvasRead) => void
  hostError?: string
  hostErrorAction?: ReactNode
  targetCard?: string | null
  targetRun?: string | null
  targetNode?: string | null
  targetCheck?: string | null
  targetReport?: string | null
  onCloseRunHistory?: () => void
}

/** 按项目与画布身份承载编辑、保存和执行。宿主提供导航和画布管理。 */
export function GenerationCanvasWorkspace(props: GenerationCanvasWorkspaceProps) {
  const { user, label, failed, retry } = useCurrentUser()
  const uiText = useUiText()
  if (!user) return <Alert message={label} action={failed && <Button onClick={retry}>{uiText("重试")}</Button>} />
  return <OwnedCanvasWorkspace key={JSON.stringify([user.tenant_id, user.user_id])} {...props} />
}

function OwnedCanvasWorkspace({
  freeDraft, openCanvasDesign, sceneSave, renderFeedback, chapterId, projectId, canvasId, back, renderCanvasManagement, renderSceneActions, renderModelCardAction, renderModelCardMenu, modelCardSources, onCanvasRead, hostError, hostErrorAction,
  targetCard, targetRun, targetNode, targetCheck: checkCardId, targetReport: checkReportId, onCloseRunHistory, layoutPolicy,
}: GenerationCanvasWorkspaceProps) {
  const uiText = useUiText()
  const controlRef = useRef<() => void>(null)
  const [historyPage, setHistoryPage] = useState<{ canvasId: string; cardId?: string }>()
  const [assistantHistoryTarget, setAssistantHistoryTarget] = useState<{ canvasId: string, runId: string }>()
  const assistantRun = assistantHistoryTarget?.canvasId === canvasId ? assistantHistoryTarget?.runId : undefined
  const toolbar = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = toolbar.current
    if (!element) return
    const measure = () => element.parentElement?.style.setProperty('--workbench-toolbar-bottom', `${element.offsetTop + element.offsetHeight}px`)
    const observer = new ResizeObserver(measure)
    observer.observe(element); measure()
    return () => observer.disconnect()
  }, [])
  const [primaryHost, setPrimaryHost] = useState<HTMLDivElement | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [inspectTarget, setInspectTarget] = useState<CanvasInspectTarget>()
  const pendingInspect = useRef<CanvasInspectTarget>()
  const editor = useGenerationCanvasEditor(projectId, canvasId, true, sceneSave, freeDraft, chapterId)
  const [promptEditors, setPromptEditors] = useState<Set<string>>(() => new Set())
  const assistantLayout = useRef<AssistantLayoutEditor>()
  const assistantGroupingBefore = useRef<{ sourceId: string, document: CanvasDocument }>()
  const [assistantMarks, setAssistantMarks] = useState<{ scope: string, value?: AssistantHighlight }>()
  const [cardLocation, setCardLocation] = useState<{ scope: string, cardId: string, serial: number, reveal?: boolean, remember?: (restore: () => void) => void }>()
  const askRepair = useRef<AskCheckRepair>(null)
  const writePrompt = useRef<WritePrompt>(null)
  const basisAnalysis = useRef<(cardId: string, sourceId: string) => void>(null)
  const [selectedCards, setSelectedCards] = useState<string[]>([])
  const activePromptDrafts = useRef(new Map<string, () => GenerationCard>())
  const [promptComparison, setPromptComparison] = useState(new Map<string, GenerationCard>())
  const reportPromptDraft = useCallback((sessionId: string, readDraft?: () => GenerationCard) => {
    if (readDraft) activePromptDrafts.current.set(sessionId, readDraft)
    else activePromptDrafts.current.delete(sessionId)
    // 面板随编辑刷新，实际发送仍在提交时读取可见正文。
    setPromptComparison(new Map([...activePromptDrafts.current.values()].map(read => {
      const card = read()
      return [card.id, card]
    })))
  }, [])
  const reportPromptEditing = useCallback((cardId: string, editing: boolean) => setPromptEditors(previous => {
    if (previous.has(cardId) === editing) return previous
    const next = new Set(previous)
    if (editing) next.add(cardId); else next.delete(cardId)
    return next
  }), [])
  const requestLeave = async () => {
    if (promptEditors.size) return false
    return editor.requestLeave()
  }
  useEffect(() => {
    if (!promptEditors.size) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [promptEditors])
  const leaveEditor = useRef(requestLeave); leaveEditor.current = requestLeave
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.key !== nextLocation.key && (!!promptEditors.size || editor.needsLeaveProtection()))
  useEffect(() => { if (blocker.state === 'blocked') void leaveEditor.current().then(ok => { if (ok) blocker.proceed(); else blocker.reset() }) }, [blocker])
  const { current, document, edit, save, saving, dirty, ownership, configureCatalog: configureEditorCatalog } = editor
  const layoutApplication = editor.storyboardApplication
  const beforeApplication = layoutApplication?.taskId === document?.storyboard?.task_id &&
    layoutApplication?.before.id === document?.id && layoutApplication?.before.project_id === projectId
    ? layoutApplication.before : undefined
  const catalog = useRef<CanvasCatalog>()
  const configureCatalog = useCallback((value: CanvasCatalog) => {
    catalog.current = value
    configureEditorCatalog(value)
  }, [configureEditorCatalog])
  const canPublishRead = !freeDraft || (!dirty && !saving && !editor.needsLeaveProtection() && !promptEditors.size && blocker.state === 'unblocked')
  useEffect(() => { if (current && canPublishRead) onCanvasRead?.(current) }, [current, onCanvasRead, canPublishRead])
  useEffect(() => {
    if (targetCard && current?.id === canvasId) setInspectTarget({ cardId: targetCard, serial: Date.now() })
  }, [targetCard, current?.id, canvasId])
  const liveCheck = !!checkCardId && !!current?.document.cards?.some(card => card.id === checkCardId && card.type === 'review.check')
  useEffect(() => {
    if (current?.id === canvasId && checkCardId && checkReportId && liveCheck) {
      setInspectTarget({ cardId: checkCardId, reportId: checkReportId, serial: Date.now() })
    }
  }, [canvasId, current?.id, checkCardId, checkReportId, liveCheck])
  const uncreated = current?.revision === -1
  const runtime = useGenerationCanvasRuntime(projectId, (!current || uncreated) ? null : canvasId, editor.prepareCommittedEdit, ownership.canEdit, current?.revision, editor.takeover)
  const publication = useMemo(() => JSON.stringify([
    Object.entries(runtime.snapshot.current_outputs).flatMap(([cardId, outputs]) =>
      outputs.filter(output => output.file_id).map(output => [cardId, output.file_id, output.available])),
    runtime.snapshot.runs.flatMap(run => run.nodes.flatMap(node =>
      node.outputs.filter(output => output.file_id).map(output => output.file_id))),
  ]), [runtime.snapshot.current_outputs, runtime.snapshot.runs])
  const staleIssue = runtime.staleIssue
  const staleCard = document?.cards?.find(card => card.id === staleIssue?.target.card_id)
  const staleRunCard = document?.cards?.find(card => card.id === runtime.staleRunCardId)
  useEffect(() => { if (runtime.preview) setPreviewOpen(true) }, [runtime.preview])
  const locatePreviewIssue = (target: Record<string, unknown>) => {
    if (!runtime.preview) return
    pendingInspect.current = { cardId: String(target.card_id || runtime.preview.card_id), diagnostic: target, serial: Date.now() }
    setPreviewOpen(false)
  }
  const change: typeof edit = (next, arrangement) => { runtime.invalidate(previewOpen); edit(next, arrangement) }
  const scope = `${projectId}:${canvasId}`, latestScope = useRef(scope); latestScope.current = scope
  const persistedHighlight = useMemo(() => readAssistantHighlight(scope), [scope])
  const assistantHighlight = assistantMarks?.scope === scope ? assistantMarks.value : persistedHighlight

  const failedEdit = dirty && !!editor.error
  const frameDisabled = !ownership.editable || !!editor.recovery || editor.conflict || editor.initialApplying
  const selectionBlocked = !ownership.editable ? uiText('只读')
    : editor.conflict || editor.recovery ? uiText('请先处理画布恢复或修订冲突')
    : editor.initialApplying ? uiText('正在应用画布设置')
    : promptEditors.size ? uiText('请先保存或取消提示词编辑')
    : saving ? uiText('保存中')
    : dirty || editor.unconfirmed ? uiText('请先保存并确认画布更改') : undefined
  const localVersion = editor.recovery?.document ?? document
  const serverVersion = (editor.conflict ? editor.conflictServer : current)?.document
  const pendingRecovery = editor.recovery?.pending
  const [design, setDesign] = useState<{ scope: string; start: string } | undefined>(
    openCanvasDesign ? { scope, start: 'canvas' } : undefined)
  const [recoveryHidden, setRecoveryHidden] = useState(false)
  useEffect(() => setRecoveryHidden(false), [editor.recovery, editor.conflict, ownership.editable])
  const assistantApprovalRecovery = ownership.editable && !editor.unconfirmed && pendingRecovery?.assistantConfirmationText && pendingRecovery.assistantProposalId &&
    pendingRecovery.assistantDecisionId
    ? { sourceId: pendingRecovery.assistantProposalId, submissionId: pendingRecovery.assistantDecisionId } : undefined
  const retainedCopies = useRef(new Map<string, TextContentCard | ImageContentCard | VideoContentCard>())

  const saveOutput = async (node: { id: string; run_id: string }, position: number) => {
    if (!canvasId || !ownership.canEdit() || editor.recovery || editor.conflict) return false
    const targetScope = scope, key = `${scope}:${node.id}:${position}`
    let card = retainedCopies.current.get(key)
    if (!card) {
      const response = await Canvases.canvasOutputContent({ projectId, canvasId, runId: node.run_id, nodeId: node.id, position })
      if (!response.data) throw new Error('missing content receipt')
      card = response.data; retainedCopies.current.set(key, card)
    }
    if (latestScope.current !== targetScope || !ownership.canEdit()) return false
    const copy = card
    // Functional insertion preserves edits made while the historical DTO loads.
    // Failed saves keep this same card identity for an explicit retry.
    change(previous => ({ ...previous, cards: previous.cards?.some(item => item.id === copy.id) ? previous.cards : [...(previous.cards || []), copy] }))
    const saved = await save()
    if (saved) retainedCopies.current.delete(key)
    return saved
  }

  const management: CanvasManagementContext = {
    current, saving, editable: ownership.editable,
    running: !!runtime.busyCards.size, canEdit: ownership.canEdit, requestLeave,
    document: current?.id === canvasId ? document : undefined,
    settingsBlocked: !!promptEditors.size || !!editor.recovery || editor.conflict || (editor.initialApplying && !editor.pendingSettings),
    settingsPending: editor.pendingSettings,
    settingsDraft: editor.settingsDraft,
    clearSettingsDraft: editor.clearSettingsDraft,
    settingsError: editor.error,
    saveSettings: changes => promptEditors.size ? Promise.resolve(false) : editor.commitSettings(changes),
  }
  const applyAssistantLayout = async (sourceId: string, proposal: CanvasAssistantLayout, claim: () => Promise<boolean>): Promise<AssistantLayoutOutcome> => {
    if (!document || promptEditors.size || !ownership.canEdit()) return 'deferred'
    const prepared = await editor.prepareCommittedEdit()
    if (!prepared || scope !== latestScope.current || !ownership.canEdit() || !assistantLayout.current) return 'deferred'
    if (assistantLayout.current.plan(sourceId, proposal).outcome === 'deferred') return 'deferred'
    if (!await claim()) return 'deferred'
    if (scope !== latestScope.current || !ownership.canEdit() || !assistantLayout.current) return 'deferred'
    const { document: current } = prepared
    const group = proposal.group
    const existing = group && current.groups?.find(item => item.id === group.id)
    if (existing && (existing.name !== group.name || JSON.stringify(existing.card_ids) !== JSON.stringify(group.card_ids))) return 'stale'
    const memberships = new Map(current.groups?.flatMap(item => (item.card_ids || []).map(id => [id, item.id] as const)))
    if (Object.entries(proposal.group_membership).some(([id, expected]) =>
      !current.cards?.some(card => card.id === id) || (memberships.get(id) ?? null) !== (existing?.id ?? expected))) return 'stale'
    const plan = assistantLayout.current.plan(sourceId, proposal)
    if (plan.outcome !== 'ready') {
      // A saved local receipt cannot recreate a group the user subsequently removed or undid.
      return plan.outcome === 'applied' && group && !existing ? 'stale' : plan.outcome
    }
    if (group && !existing) {
      assistantGroupingBefore.current = { sourceId, document: current }
      if (!await editor.commitAssistantLayoutGroup(prepared.revision, group)) return 'deferred'
      runtime.invalidate()
    }
    if (scope !== latestScope.current || !ownership.canEdit() || !plan.apply()) return 'deferred'
    const undoGroup = assistantGroupingBefore.current
    editor.recordAction(plan.arrangement.undo, plan.arrangement.redo, undoGroup?.sourceId === sourceId ? undoGroup.document : undefined)
    assistantGroupingBefore.current = undefined
    return 'applied'
  }
  return <WorkbenchTheme adaptive><WorkbenchDetailsProvider><section className="canvas-workbench generation-workbench" aria-label={uiText("生成画布工作台")} onContextMenu={event => event.preventDefault()}>
    <header ref={toolbar} className="canvas-workbench-toolbar generation-workbench-header">
      <div className="canvas-toolbar-identity">
        <WorkbenchIconButton label={back.label} variant="quiet" icon={<ArrowLeftOutlined />} onClick={async () => { if (await requestLeave()) back.onClick() }} />
        <strong className="canvas-sequence-name">{document?.name || uiText("画布生成")}</strong>
        <span role="status" aria-label={uiText("画布保存状态")}>{saving ? uiText("保存中") : editor.conflict ? uiText("修订冲突") : !ownership.editable && canvasId ? uiText("只读") : dirty ? uiText("待保存") : uncreated ? uiText("尚未创建") : current ? uiText("已保存") : uiText("尚无画布")}</span>
        {current && <WorkbenchIconButton label={uiText("保存画布")} variant={dirty ? 'primary' : 'quiet'} icon={<SaveOutlined />} onClick={() => void save(true)} loading={saving} disabled={!ownership.editable || !!editor.recovery || editor.conflict} />}
        <div className="generation-browse-history-host">{canvasId && <CanvasHistoryControls key={scope} storageKey={`generation-canvas:${scope}`} requestLeave={requestLeave} />}</div>
      </div>
      <div className="generation-toolbar-center" />
      <div className="canvas-toolbar-actions">
        <div ref={setPrimaryHost} className="generation-primary-host" />
        {renderSceneActions?.({ ...management, document, prepareReview: editor.prepareReview,
          applyReview: editor.applyReviewedCandidate, reloadReview: editor.reload,
          editable: management.editable && !editor.recovery && !editor.conflict && !editor.initialApplying })}
        {document && !uncreated && <CanvasFiles controlRef={controlRef} selectedCards={selectedCards} onChange={frameDisabled ? undefined : change} key={'files:' + document.id} canvas={document} catalog={catalog.current} nodes={runtime.latestNodes} runs={runtime.snapshot.runs}
          checkCards={ownership.editable && !editor.recovery && !editor.conflict && !runtime.storageBlocked && !runtime.pending && !runtime.submitting && !promptEditors.size ? runtime.checkCards : undefined}
          cancelNode={ownership.editable && !editor.recovery && !editor.conflict ? runtime.cancel : undefined} cancelling={runtime.cancelling}
          selection={runtime.selection} submitSelection={runtime.submitSelection}
          checking={!!runtime.checking || runtime.submitting}
          outputs={runtime.outputsVerified ? runtime.snapshot.current_outputs : undefined} projectId={projectId}
          chapterId={current?.scene?.chapter_id ?? chapterId} savedRevision={current?.revision} publication={publication}
          selectionBlocked={selectionBlocked} refreshSelections={() => editor.reload()}
          onRun={runId => setAssistantHistoryTarget({ canvasId: document.id, runId })}
          onInspect={cardId => setInspectTarget({ cardId, serial: Date.now() })}
          onLocate={(cardId, reveal, remember) => setCardLocation({ scope, cardId, serial: Date.now(), reveal, remember })} />}
        <CanvasAppearancePicker compact />
        <TaskCenter workbench onCanvasHistory={document && !uncreated ? () => setHistoryPage({ canvasId: document.id }) : undefined} />
        <CanvasToolbarMenu label={uiText("更多操作")} icon={<MoreOutlined />} compact={!!renderCanvasManagement}>
          {focusMenu => {
            const records = document && <Button variant="quiet" data-menu-close
              onClick={() => setDesign({ scope, start: 'canvas' })}>{uiText('专业设计')}</Button>
            return <>
              {renderCanvasManagement ? renderCanvasManagement(management, focusMenu, records) : records}
              {!uncreated && <span role="status" aria-label={uiText("运行连接")}>{runtime.connection === 'denied' ? uiText("无法继续读取运行事件，请重新打开画布") : runtime.connection === 'connected' ? uiText("运行事件已连接") : runtime.connection === 'connecting' ? uiText("正在连接运行事件") : uiText("运行连接恢复中，保留已接收内容")}</span>}
            </>
          }}
        </CanvasToolbarMenu>
        {document && <RunHistory onLocate={(cardId, reveal, remember) => setCardLocation({ scope, cardId, serial: Date.now(), reveal, remember })} request={historyPage?.canvasId === document.id ? historyPage : undefined} onClose={() => { setHistoryPage(undefined); setAssistantHistoryTarget(undefined); onCloseRunHistory?.() }}
          key={'history:' + document.id} canvas={document} catalog={catalog.current} runs={runtime.snapshot.runs}
          currentOutputs={runtime.outputsVerified ? runtime.snapshot.current_outputs : undefined} targetRun={assistantRun ?? targetRun} targetNode={assistantRun ? undefined : targetNode}
          disabled={!ownership.editable || !!editor.recovery || editor.conflict} onSave={saveOutput} onCancel={runtime.cancel} cancelling={runtime.cancelling} />}
      </div>
    </header>
    {document && design?.scope === scope && <CanvasDesign start={design.start} dismiss={() => setDesign(undefined)}
      snapshot={runtime.outputsVerified ? runtime.snapshot : undefined} doc={document} disabled={frameDisabled} onChange={change} />}
    <div className="generation-feedback">
    {document && !uncreated && <RunUpdates key={scope} canvasId={document.id} runs={runtime.snapshot.runs}
      show={() => setHistoryPage({ canvasId: document.id })} />}
    {editor.undoFeedback && <Alert type="info" message={editor.undoFeedback} />}
    {(hostError || (!editor.recovery && (!editor.conflict || recoveryHidden) && editor.error)) && <Alert type="error" showIcon message={hostError || editor.error} action={hostErrorAction} />}
    {renderFeedback?.(current)}
    {editor.storageError && <Alert type="warning" message={editor.storageError} />}
    {canvasId && !ownership.editable && <Alert type="warning" message={ownership.message || (ownership.state === 'unsupported' ? uiText("浏览器不支持编辑所有权保护，当前只读") : uiText("此画布当前只读"))} action={!ownership.readOnly && <Space><Button onClick={ownership.takeEditing}>{uiText("取得编辑权")}</Button>{ownership.state === 'choice' && <><Button onClick={() => ownership.chooseHandoff('save')}>{uiText("保存后交接")}</Button><Button onClick={() => ownership.chooseHandoff('discard')}>{uiText("放弃后交接")}</Button></>}</Space>} />}

      {ownership.editable && runtime.pending && runtime.unconfirmed && <Alert type="warning" message={uiText("尚未查到运行回执。再次提交可能首次开始生成并计费。")}
        action={<Button disabled={!ownership.editable || runtime.submitting} onClick={() => void runtime.submit(true)}>{uiText("确认提交原运行请求")}</Button>} />}
      {runtime.error && <Alert type="error" message={runtime.error} />}
      {staleIssue && <Alert type="warning" message={uiText(staleIssue.message)}
        action={(staleCard || staleRunCard) && <Space wrap>
          {staleCard && typeof staleIssue.target.capability === 'string' && <Button onClick={() => setInspectTarget({ cardId: staleCard.id, diagnostic: staleIssue.target, serial: Date.now() })}>{uiText("定位问题")}</Button>}
          {staleRunCard && <Button disabled={!ownership.editable || !!runtime.checking || !!runtime.pending || runtime.storageBlocked || !!editor.recovery || editor.conflict || runtime.busyCards.has(staleRunCard.id) || !!promptEditors.size} onClick={() => void runtime.precheck(staleRunCard.id)}>{uiText("重新预检")}</Button>}
        </Space>} />}
      {runtime.pending && !(previewOpen && runtime.preview) && <Alert type="warning" message={uiText("运行请求结果待核实；将使用原请求身份取得回执")} action={<Button loading={runtime.submitting} onClick={() => void runtime.submit()}>{uiText("核实运行请求")}</Button>} />}
      {!ownership.editable && runtime.checkedReceipt !== undefined && <Alert type="info"
        message={runtime.checkedReceipt ? uiText("已查到运行回执。") : uiText("尚未查到运行回执。")} />}
      {recoveryHidden && <Button onClick={() => setRecoveryHidden(false)}>{uiText("核对画布内容")}</Button>}
    </div>
      <WorkbenchModal title={uiText("核对画布内容")} open={!recoveryHidden && ((!!editor.recovery && !assistantApprovalRecovery) || editor.conflict)}
        onCancel={() => setRecoveryHidden(true)} footer={null}>
    {editor.recovery && editor.alternate && <Alert type="info" message={uiText("旧稿和当前稿有不同修改。未选中的稿件会保留。")}
      description={<><strong>{editor.recovery.document.name}</strong><p>{editor.recovery.document.cards?.map(card => ('name' in card && card.name) || card.id).join(' · ')}</p></>}
      action={<Button disabled={!ownership.editable || saving} onClick={editor.switchRecovery}>{editor.viewingOld ? uiText("查看当前稿") : uiText("查看旧稿")}</Button>} />}
    {editor.recovery && <Alert type="warning" message={uiText("发现本地未保存内容；恢复前将核实服务器及未明请求")} action={<Space><Button onClick={() => void editor.restore()} disabled={!ownership.editable || saving}>{uiText("恢复本地内容")}</Button><Button onClick={() => editor.reload()} disabled={!ownership.editable || saving}>{uiText("使用服务器内容")}</Button></Space>} />}
    {!ownership.editable && pendingRecovery && <Button loading={saving} onClick={() => void editor.restore()}>{uiText("核实保存请求")}</Button>}
    {!ownership.editable && editor.checkedReceipt !== undefined && <Alert type="info"
      message={editor.checkedReceipt ? uiText("已查到保存回执。") : uiText("尚未查到保存回执。")} />}
    {editor.recovery && editor.error && <Alert type="error" message={editor.error} />}
    {ownership.editable && editor.recovery && editor.unconfirmed && <Alert type="warning" message={uiText("尚未查到保存回执。可再次核实，或确认使用原请求提交。")}
      action={!pendingRecovery?.assistantAutomatic &&
        <Button disabled={!ownership.editable || saving} onClick={() => void editor.restore(true)}>{pendingRecovery?.assistantProposalId || pendingRecovery?.draftAssistantApproval
          ? uiText("确认提交原审批选择") : uiText("确认提交原保存请求")}</Button>} />}
    {editor.conflict && editor.error && <Alert type="error" message={editor.error} />}
    {editor.conflict && <Alert type="warning" message={uiText("修订冲突，本地内容已保留。核对后选择处理方式")} description={uiText("保留本地会覆盖整张服务器画布，使用服务器内容会放弃本地修改。")} action={<Space wrap><Button disabled={!ownership.editable || saving} onClick={() => editor.reload(true)}>{uiText("保留本地并以最新修订保存")}</Button><Button disabled={!ownership.editable || saving} onClick={() => editor.reload()}>{uiText("使用服务器内容")}</Button></Space>} />}
    {!recoveryHidden && (editor.conflict || editor.recovery) && <>
      <RecoveryVersion label={uiText("本地内容")} value={localVersion} other={serverVersion} />
      <RecoveryVersion label={uiText("服务器内容")} value={serverVersion} other={localVersion} />
    </>}
      </WorkbenchModal>
      <WorkbenchModal title={uiText("运行预检")} afterClose={() => {
        // 预检操作容器解除底层 inert 后，再由详情定位真实编辑片段。
        if (pendingInspect.current) { setInspectTarget(pendingInspect.current); pendingInspect.current = undefined }
      }} open={previewOpen && !!runtime.preview && !editor.recovery && !editor.conflict} onCancel={() => setPreviewOpen(false)}
        rootClassName="generation-run-preview-modal" destroyOnHidden footer={runtime.preview && <RunPreviewActions preview={runtime.preview} canvas={document || undefined}
          catalog={catalog.current} onLocate={locatePreviewIssue} submitting={runtime.submitting} pending={!!runtime.pending} disabledReason={!ownership.editable ? "此画布当前只读" : runtime.storageBlocked ? "浏览器存储不可用，请恢复后重试"
            : !runtime.pending && runtime.busyCards.has(runtime.preview.card_id) ? "该卡片仍在运行" : undefined}
          onSubmit={() => void runtime.submit(false, runtime.preview?.duplicate_charge_task_id ?? undefined)} onBack={() => setPreviewOpen(false)} onCorrect={() => {
            pendingInspect.current = { cardId: runtime.preview!.card_id, serial: Date.now() }
            setPreviewOpen(false)
          }} />}>
        {runtime.preview && <RunPreview canvas={document || undefined} catalog={catalog.current} preview={runtime.preview} onLocate={locatePreviewIssue} />}
      </WorkbenchModal>
    {!!promptEditors.size && <Alert type="info" message={uiText("提示词正在编辑，请保存修改或取消编辑后再离开、预检或生成。")} />}
    {!document || !current ? <Empty className="generation-empty" description={uiText("创建或选择一张画布")} /> : <div className="generation-stage">
      <OpenShotDesign.Provider value={id => setDesign({ scope, start: 'shot:' + id })}>
      <CheckRepairContext.Provider value={(cardId, issue) => askRepair.current?.(cardId, issue)}>
      <WritePromptContext.Provider value={(...args) => writePrompt.current?.(...args) ?? false}><PromptBasisAnalysisContext.Provider value={(id, source) => basisAnalysis.current?.(id, source)}><PromptEditingContext.Provider value={reportPromptEditing}><PromptDraftContext.Provider value={reportPromptDraft}><PromptEditingActiveContext.Provider value={!!promptEditors.size}><GenerationCanvasGraph assistantLayout={assistantLayout}
        assistantHighlight={assistantHighlight?.hidden ? undefined : assistantHighlight}
        cardLocation={cardLocation?.scope === scope ? cardLocation : undefined} onAssistantSelection={setSelectedCards} layoutPolicy={layoutPolicy?.(document, beforeApplication)} onCatalogReady={configureCatalog} history={{ canUndo: editor.canUndo, canUndoArrangement: editor.canUndoArrangement, record: editor.recordAction, undo: () => { if (!promptEditors.size && editor.undo() === 'document') runtime.invalidate() }, redo: () => { if (!promptEditors.size && editor.redo() === 'document') runtime.invalidate() } }} contentHistory={<div className="canvas-history-controls" aria-label={uiText("画布操作历史")}>
        {current.delivery_undo_revision && <Button variant="quiet" size="small"
          disabled={frameDisabled || dirty || saving || !!promptEditors.size || editor.unconfirmed}
          onClick={async () => { if (await editor.undoDelivery()) runtime.invalidate() }}>{uiText('撤销本批交付')}</Button>}
        <WorkbenchIconButton label={uiText("撤销操作")} variant="quiet" icon={<UndoOutlined />} disabled={!!promptEditors.size || !ownership.editable || !!editor.recovery || !editor.canUndo} onClick={() => { if (!promptEditors.size && editor.undo() === 'document') runtime.invalidate() }} />
        <WorkbenchIconButton label={uiText("重做操作")} variant="quiet" icon={<RedoOutlined />} disabled={!!promptEditors.size || !ownership.editable || !!editor.recovery || !editor.canRedo} onClick={() => { if (!promptEditors.size && editor.redo() === 'document') runtime.invalidate() }} />
      </div>} primaryHost={primaryHost} refreshForLink={editor.refreshForLink} savedDocument={current.document} savedRevision={current.revision} key={document.id} document={document} onChange={change} inspectTarget={inspectTarget} diagnostics={[...(runtime.preview?.diagnostics || []).filter(issue => !isEditCapabilityIssue(issue)), ...(staleIssue ? [staleIssue] : []), ...(editor.saveDiagnostic ? [editor.saveDiagnostic] : [])]} editingStatus={editor.conflict ? '修订冲突，请关闭详情处理' : saving ? uiText('保存中') : editor.error
        ? <>{editor.error} <Button variant="quiet" size="small" onClick={() => void save(true)}>{uiText('重试保存')}</Button></>
        : dirty ? uiText('待保存') : undefined} readonly={!ownership.editable || !!editor.recovery || editor.initialApplying}
        renderModelCardAction={renderModelCardAction} modelCardSources={modelCardSources}
        renderModelCardMenu={context => <>
          {context.runs.some(run => run.nodes.some(node => node.card_id === context.card.id)) &&
            <Button onClick={() => {
              context.closeMenu()
              setHistoryPage({ canvasId: context.document.id, cardId: context.card.id })
            }}>{uiText("卡片历史")}</Button>}
          {renderModelCardMenu?.({ ...context, disabled: context.disabled || frameDisabled,
            prepare: editor.prepareCommittedEdit,
            commit: async (revision, requestId, transform) => {
              const policy = catalog.current
              if (!policy) return false
              const saved = await editor.commitVisualContinuity(revision, requestId, before => transform(before, policy))
              if (saved) runtime.invalidate()
              return saved
            },
          })}
        </>}
        runtime={{ outputs: runtime.snapshot.current_outputs, outputsVerified: runtime.outputsVerified, runs: runtime.snapshot.runs, nodes: runtime.latestNodes, busyCards: runtime.busyCards, checking: runtime.checking,
          disabled: uncreated || runtime.storageBlocked || !!runtime.pending || !!runtime.checking || runtime.submitting || editor.conflict || failedEdit, precheck: cardId => { if (!promptEditors.size) void runtime.precheck(cardId) } }} /></PromptEditingActiveContext.Provider></PromptDraftContext.Provider></PromptEditingContext.Provider></PromptBasisAnalysisContext.Provider></WritePromptContext.Provider>
      </CheckRepairContext.Provider>
      </OpenShotDesign.Provider>
      {canvasId && current.id === canvasId &&
        <CanvasAssistant viewingRun={!!assistantRun} openControl={uncreated ? undefined : () => controlRef.current?.()} selectionRuns={runtime.outputsVerified ? runtime.snapshot.runs : undefined}
          prepareCard={frameDisabled || dirty || saving || failedEdit || editor.unconfirmed || promptEditors.size ||
            runtime.pending || runtime.checking || runtime.storageBlocked || runtime.submitting || selectedCards.some(id => runtime.busyCards.has(id))
            ? undefined : runtime.precheck}
          selectShot={frameDisabled || dirty || saving || editor.unconfirmed ? undefined : change}
          draftComparison={serverVersion && (promptEditors.size || dirty || editor.conflict) ? {
          saved: serverVersion, cards: (document.cards ?? []).map(card => promptComparison.get(card.id) ?? card), conflict: editor.conflict, failed: failedEdit,
        } : undefined} outputs={runtime.outputsVerified ? runtime.snapshot.current_outputs : undefined} key={scope} writePrompt={writePrompt} askRepair={askRepair} basisAnalysis={basisAnalysis} assistantUndone={editor.assistantUndone} document={document} highlight={assistantHighlight}
          onHighlight={value => { storeAssistantHighlight(scope, value); setAssistantMarks({ scope, value }) }}
          onLocate={cardId => setCardLocation({ scope, cardId, serial: Date.now() })}
          canvasId={canvasId} projectId={projectId} storyboard={Boolean(projectId)} cards={document.cards ?? []} localDraft={uncreated} saveForAssistant={editor.saveForAssistant} draftPromoting={uncreated && saving}
          cardTitles={Object.fromEntries((catalog.current?.cards ?? []).map(card => [card.type, card.title]))}
          hasLayoutReceipt={id => !!assistantLayout.current?.hasReceipt(id)}
          applyLayout={applyAssistantLayout}
          openRun={runId => setAssistantHistoryTarget({ canvasId, runId })}
          approvalDisabled={failedEdit || !!promptEditors.size || !ownership.editable || !!editor.recovery || editor.conflict}
          recoverApproval={assistantApprovalRecovery && ownership.editable && !promptEditors.size
            ? { ...assistantApprovalRecovery, retry: async () => {
              const restored = await editor.restore()
              if (restored) runtime.invalidate()
              return !!restored
            } } : undefined}
          onConversationReset={(generation, turnIds) => {
            editor.retireAssistantRecovery(generation)
            if (assistantHighlight && !turnIds.includes(assistantHighlight.sourceId)) {
              const stored = readAssistantHighlight(scope)
              if (stored?.sourceId === assistantHighlight.sourceId) storeAssistantHighlight(scope)
              setAssistantMarks({ scope })
              setCardLocation(undefined)
            }
          }}
          approve={async (sourceId, conversationGeneration, groupIds, automatic, approveLayout, reviewCard, confirmationText, confirmationChoices, versionChoices, confirmationId) => {
            if (promptEditors.size || !ownership.canEdit()) return false
            const saved = await editor.commitAssistantProposal(sourceId, conversationGeneration, groupIds, automatic, approveLayout, reviewCard, confirmationText, confirmationChoices, versionChoices, confirmationId)
            if (saved) runtime.invalidate()
            return saved
          }}
          selectedCards={selectedCards.filter(id => document.cards?.some(card => card.id === id))}
          applyManual={async (cardId, text) => {
            // Refuse late writes after an intervening edit, including an open prompt editor.
            let applied = false
            const saved = await editor.commitManualPrompt(current.revision, previous => {
              if (previous !== document || activePromptDrafts.current.size) return previous
              return { ...previous, cards: previous.cards?.map(card => {
                if (card.id !== cardId || !('prompt' in card)) return card
                const part = card.prompt?.segments?.[0]
                if (part?.kind !== 'text' || card.prompt?.segments?.length !== 1) return card
                applied = true
                const next = withEditorPrompt(card, { segments: [{ ...part, text }] })
                return card.type === 'model.video' && 'generated_prompt' in card && card.generated_prompt
                  ? { ...next, generated_prompt: { ...card.generated_prompt, edit_confirmed: true } } : next
              }) }
            })
            if (saved && applied) runtime.invalidate(previewOpen)
            return saved && applied
          }}
          readDraft={() => {
            const active = new Map([...activePromptDrafts.current.values()].map(read => {
              const card = read()
              return [card.id, card]
            }))
            return { revision: Math.max(0, current.revision), layout_positions: assistantLayout.current?.positions(), draft: { ...document, cards: document.cards?.map(card => active.get(card.id) || card) } }
          }} />}
    </div>}
  </section></WorkbenchDetailsProvider></WorkbenchTheme>
}
