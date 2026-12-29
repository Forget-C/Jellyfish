import { AnalysisQuestion } from './AnalysisQuestion'
import { NewProjectIdentity } from './NewProjectIdentity'
import { ChapterImpacts } from './ChapterImpacts'
import { ChapterSuggestionDraft, type DraftChoice } from './ChapterSuggestionDraft'
import { SavedSource } from './SavedSource'
import { ChapterDeletion, SourceChoices } from './ChapterDeletion'
import { ChapterProjectDifferences } from './ChapterProjectDifferences'
import { ScriptShooting } from './ScriptShooting'
import { ScriptBasis } from './ScriptBasis'
import { ScriptUpstream } from './ScriptUpstream'
import { ScriptRewritePanel, type RewriteReport } from './ScriptRewritePanel'
import type { SemanticReport, SemanticControl } from './ScriptSemantic'
import { scriptKinds } from './scriptItems'
import { ScriptOrigins } from './ScriptOrigins'
import { ScriptPreparation } from './ScriptPreparation'
import { ChapterScriptEditor, type ScriptCursor } from './ChapterScriptEditor'
import { ScriptGuidanceEditor } from './ScriptGuidanceEditor'
import type { ScriptGuidance, ScriptDraft } from '../../../../services/generated'
import { ChapterOutline } from './ChapterOutline'
import {
  readChapterDraft, legacyNewDrafts, canResumeDraft, legacyChapter, hasLegacyChapter,
  adoptSimplification, adoptChapterDraft, independentChanges, damagedText, type DraftReadIssue,
} from './chapterDraft'
import { FactScope, factModes } from './FactScope'
import { readWorkDraft, removeWorkDraft, workDraftKeys, workDraftPrefix, writeWorkDraft } from '../../../../store/workDraft'
import { loadCurrentUser, useCurrentUser, useIdentityStore } from '../../../../store/useCurrentUser'
import { useTranslation } from 'react-i18next'
import type { UnsubmittedReason, UnsubmittedReasons } from './RelationDecision'
import type { FactReceipt } from './ChapterStoryFacts'
import { reviewIndex, type Judgment } from './ReviewNavigation'
import { undoReferenceBatch } from './ReferenceDecision'
import type { ClassificationReceipt } from './ClassificationProgress'
import { TaskResultDialog } from '../../components/TaskResultDialog'
import { useLocation, useSearchParams } from 'react-router-dom'
import { IdeaGeneration, useIdeaGeneration, type IdeaWork } from './IdeaGeneration'
import { TextComparison } from "../../../../components/TextComparison"
import { GenerationComparison } from "../../../../components/GenerationComparison"
import { IdentityRoster, MentionReader } from './IdentityReading'
import { StoryRoles, type RoleDraft } from './StoryRoles'
import { AnalysisScope } from './AnalysisScope'
import { RevisionImpact, useRevisionPreview } from './RevisionImpact'
import type { IdentityDraft } from './IdentityChanges'
import { ReferenceReader, type AutomaticReading } from './ReferenceReader'
import { sourceRelocation } from './sourceRelocation'
import { currentLanguage } from '../../../../i18n'
import { useUiText } from '../../../../uiText'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Alert, Button, Checkbox, Empty, Input, List, Modal, Popover, Popconfirm, Radio, Space, Spin, Tag, Select, Tooltip, message } from 'antd'
import { flushSync } from 'react-dom'
import {
  CommentOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { ApiError, FilmService, StudioChaptersService, StudioProjectsService, TextService } from '../../../../services/generated'
import { ClassificationMarks, SourceClassifications } from './SourceClassifications'
import type { ChapterSave, DeletionPreview, SourceAnalysisRequest, ChapterRecord, SourceIdentity, SourceClassification, ChapterRead, ChapterCreate, SourceExplanation, SourceSpan } from '../../../../services/generated'
import { SourceExplanationsEditor, sourceVersion, SOURCE_POLICY_VERSION } from './SourceExplanationsEditor'
import { clearedSource, type ScriptConsistencyCheckResult } from './scriptConsistencyResult'
import {
  CONSISTENCY_CHECK_RELATION_TYPE,
  SCRIPT_OPTIMIZATION_RELATION_TYPE,
  SCRIPT_SIMPLIFICATION_RELATION_TYPE,
  isActiveTaskStatus, loadActiveRelationTask, toRelationTaskStateFromStatusRead, useCancelableRelationTask,
} from '../../project/ProjectWorkbench/relationTasks'
import { executeAsyncTaskCreate, executeTaskCancel, notifyExistingTask } from '../../components/taskActionHelpers'
import { handleTaskResultSafely } from '../../components/taskResultHelpers'
import { useRelationTaskNotification } from '../../components/taskNotificationHelpers'
import { useTaskPageContext } from '../../components/taskPageContext'
import { TASK_COPY } from '../../components/taskCopy'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { selectionSpan, sourceSlice, textareaSpan } from '../../directing/sourceSelection'
import { useCanvasEditOwnership, type CanvasEditOwnership } from '../../generationCanvas/useCanvasEditOwnership'
import { useModelConfirmation, useToolAdmission } from '../../directing/StoryboardToolAdmission'
import { useWorkspaceDraft } from '../../directing/WorkspaceDrafts'

import { ResourceEditorFrame } from '../../assets/components/ResourceEditorFrame'
import '../../assets/components/resourceEditor.css'
import './chapter-editor.css'

type CreationReceipt = { requestId: string; data?: ChapterRead }
type PendingSave = { requestId: string; input: string; index?: number; sourceOnly?: boolean; scriptOnly?: boolean; confirmingIdentities?: boolean; rejected?: boolean }
// 手工补充身份或逐处指向时保留独立注解。草稿回执还须保留任务输入中的原决定。
function retainsReferenceBasis(before: SourceIdentity[], after: SourceIdentity[], keepReferences = true) {
  return before.every(({ references, ...person }) => {
    const found = after.find(item => item.id === person.id)
    if (!found) return false
    const { references: next, ...current } = found
    return JSON.stringify(person) === JSON.stringify(current)
      && (!keepReferences || references?.every(row => next?.some(item => JSON.stringify(row) === JSON.stringify(item))) !== false)
  })
}

type ScriptRepair = { original: number; corrected: number; excerpt: string }
type ScriptWait = SourceSpan & { reference_gap?: SourceSpan & { excerpt: string }; boundary_question?: string; segment?: ScriptDraft; format_issue?: string; structural: boolean; excerpt: string; reference?: NonNullable<AutomaticReading['references']>[number] }
type DraftReading = { classificationTask?: boolean; referenceTask?: boolean; reading?: AutomaticReading; id: string; source?: string; completed?: string; latest?: string }
type CheckBasis = { taskId: string; raw: string; notes: SourceExplanation[] }
type RepairReceipt = { id: string; instructions: string; requestId: string }
type SourceRequestKind = 'check' | 'repair' | 'analysis'
type SourceRequest = { input: string; id: string }
type SourceReceipts = {
  requests?: Partial<Record<SourceRequestKind, SourceRequest>>
  pendingCheck?: CheckBasis
  check?: string
  pendingRepair?: RepairReceipt
  repair?: RepairReceipt
  rejection?: { id: string; requestId: string; position?: number }
  simplify?: { id: string; pending: boolean; source: string }
}
type Outline = NonNullable<AutomaticReading['outline']>

/** 只有当前稿与新回执的依据逐项相同时，才把本机措辞带入新对照。 */
function keepOutlineEdits(draft: Outline, next: Outline) {
  const basis = (row: Outline | NonNullable<Outline['items']>[number]) =>
    JSON.stringify(['kind' in row ? row.kind : null, row.events, row.relations, row.needs_review])
  if (basis(draft) !== basis(next) || (draft.items?.length ?? 0) !== (next.items?.length ?? 0)
    || draft.items?.some((row, i) => basis(row) !== basis(next.items![i]))) return
  return {
    ...next, summary: draft.summary, manual: draft.manual,
    items: next.items?.map((row, i) => ({ ...row, text: draft.items![i].text, manual: draft.items![i].manual })),
  }
}

function outlineWording(outline: AutomaticReading['outline'], proposed = false) {
  if (!outline) return ''
  return [proposed ? outline.proposal?.summary ?? outline.summary : outline.summary,
    ...(outline.items ?? []).map(item => proposed ? item.proposal?.text ?? item.text : item.text)].join('\n')
}

// 只在本机比较编辑起点，不能随故事层保存回执替换，也不作为正式保存凭据。
function scriptBasis(source: Pick<ChapterRead, 'raw_text' | 'source_explanations' | 'source_classifications' | 'source_identities' | 'manual_decisions' | 'understanding'>) {
  return {
    raw: source.raw_text ?? '',
    notes: JSON.stringify(source.source_explanations ?? [], null, 2),
    identities: JSON.stringify(source.source_identities ?? [], null, 2),
    classifications: JSON.stringify(source.source_classifications ?? [], null, 2),
    decisions: JSON.stringify(source.manual_decisions ?? [], null, 2),
    reading: JSON.stringify(source.understanding ?? null, null, 2),
  }
}

export type LocalChapter = {
  selection?: SourceSpan
  unverifiedSimplify?: SimplificationSubmission
  receipts?: SourceReceipts
  review?: {
    taskId?: string
    basis?: CheckBasis
    report: ScriptConsistencyCheckResult
    decisions: Record<number, string>
    intent: Record<string, string>
  }
  ideaWork?: IdeaWork
  idea?: string
  fromIdea?: boolean
  guidance?: ScriptGuidance[]
  script?: ScriptDraft
  scriptStart?: ReturnType<typeof scriptBasis>
  area?: 'source' | 'story' | 'script'
  understanding?: boolean
  pane?: EditorPane
  outlineDraft?: AutomaticReading['outline']
  reasons?: Array<[string, UnsubmittedReason]>
  outlineBasis?: AutomaticReading['outline']
  relationDrafts?: NonNullable<ChapterCreate['relation_decisions']>
  projectChoices?: DraftChoice[]
  identityDraft?: IdentityDraft
  draftReading?: DraftReading
  outlineStart?: { taskId: string; source: string; raw: string; wording: string; opinions: string; suggestion: string }
  scriptTask?: { taskId: string; basis: string; rewrite: boolean }
  analysisId?: string
  analysisSuggestion?: string
  restore?: ChapterRecord
  base?: ChapterRead
  pending?: PendingSave
  chapterNumber?: string
  title: string
  raw: string
  condensed: string
  notes: SourceExplanation[]
  roleDraft?: RoleDraft
  identities?: SourceIdentity[]
  classifications?: SourceClassification[]
}

// 字段顺序由服务端序列化决定，数组内容和条目次序仍参与比较。
function uniqueExcerpt(text: string, excerpt: string) {
  const start = text.indexOf(excerpt)
  return start >= 0 && start === text.lastIndexOf(excerpt)
}

function sameClassifications(left: SourceClassification[], right: SourceClassification[]) {
  return left.length === right.length && left.every((row, index) => {
    const other = right[index]
    const keys = Object.keys({ ...row, ...other }) as (keyof SourceClassification)[]
    return keys.every(key => JSON.stringify(row[key]) === JSON.stringify(other[key]))
  })
}

// 只接收服务端接管后的编号，保留保存期间新增、删除和修改的条目。
function reconcileClassifications(rows: SourceClassification[], saved: ChapterRead) {
  const ids = new Set(saved.source_classifications?.map(row => row.id))
  return rows.map(row => row.id.startsWith('auto-') && !ids.has(row.id) && ids.has('manual-' + row.id)
    ? { ...row, id: 'manual-' + row.id } : row)
}

// 仅允许首次分析新增分类。其他设备改动正式内容时仍由用户解决冲突。
function sameAnalysisSource(original: ChapterRead | undefined, latest: ChapterRead) {
  const source = (chapter: ChapterRead) => JSON.stringify([chapter.title, chapter.raw_text, chapter.condensed_text,
    chapter.source_explanations, chapter.source_identities, chapter.manual_decisions])
  return original && source(original) === source(latest)
}

function newChapterDrafts(prefix: string, warn: (reason: DraftReadIssue) => void) {
  try {
    const keys = workDraftKeys(prefix)
    const drafts = keys.flatMap(key => {
      const draft = readChapterDraft(key, warn)
      if (!draft) return []
      const preview = draft.raw.trim() || draft.idea?.trim() || ''
      return [{ key, name: (draft.title.trim() || preview).slice(0, 32), preview: preview.slice(0, 16) }]
    })
    drafts.push(...legacyNewDrafts(prefix, keys))
    const counts = new Map<string, number>()
    for (const { name } of drafts) counts.set(name, (counts.get(name) ?? 0) + 1)
    return drafts.map(({ key, name, preview }) => ({
      key, name: counts.get(name) === 1 ? name : [name, preview, key.slice(-6)].filter(Boolean).join(' · '),
    }))
  } catch { warn('unavailable'); return [] }
}

type EditorPane = 'body' | 'explanations'
type SimplificationSubmission = { source: string; requestId: string }

function readUnverifiedSimplification(key: string | undefined): SimplificationSubmission | undefined {
  if (!key) return undefined
  try {
    const pending = readWorkDraft(key)
    if (typeof pending?.source === 'string' && typeof pending?.requestId === 'string') return pending
  } catch {
    // 浏览器禁用存储时，仍可在当前抽屉内核实。
  }
  return undefined
}

const checkTime = () => new Intl.DateTimeFormat(currentLanguage(), {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})

type ScriptPosition = { cursor?: ScriptCursor; readingScene?: string; top: number }

type ChapterEditorProps = {
  open: boolean
  onClose: () => void
  chapterId?: string
  newDraft?: string
  sourceTask?: string
  projectId: string
  onSaved?: (next: { title?: string; rawText?: string; condensedText?: string }) => void
  onReadDenied?: () => void
  onReviewCanvases?: (position?: ScriptPosition) => void
  onCreate?: (chapter: ChapterRead, enter: boolean, continued: boolean) => void
}

export function ChapterRawTextEditorDrawer(props: ChapterEditorProps) {
  const { user, label, failed, retry } = useCurrentUser()
  const { t } = useTranslation('settings')
  if (!user) return failed
    ? <Alert type="warning" message={label} action={<Button onClick={retry}>{t('retry')}</Button>} />
    : <Spin />
  return <ChapterInstance key={JSON.stringify([user.tenant_id, user.user_id, props.projectId, props.chapterId, props.newDraft, props.sourceTask])}
    {...props} user={user} />
}

/** 同一编号允许删除后重建。先核实当前实例，才读取浏览器中的输入和关闭标记。 */
async function draftInstance(projectId: string, chapterId?: string) {
  if (!chapterId) return (await StudioChaptersService.checkChapterCreation({ projectId })).data ?? null
  const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
  if (!data || data.project_id !== projectId || data.id !== chapterId) throw new Error()
  return data.draft_instance_id ?? null
}

function ChapterInstance({ user, ...props }: ChapterEditorProps & { user: NonNullable<ReturnType<typeof useCurrentUser>['user']> }) {
  const uiText = useUiText()
  const [instance, setInstance] = useState<string | null>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (failure) return
    let active = true
    draftInstance(props.projectId, props.chapterId).then(value => {
      if (active) setInstance(value)
    }).catch(error => {
      if (active) setFailure(props.chapterId ? uiText("章节不存在或不属于当前项目")
        : error instanceof ApiError && error.status === 403 ? uiText("无权新建章节") : uiText("暂时无法核实建章资格"))
    })
    return () => { active = false }
  }, [props.projectId, props.chapterId, failure, uiText])
  if (failure) return <Alert type="warning" message={failure} action={<Space>
    <Button onClick={() => setFailure('')}>{uiText("重试")}</Button>
    <Button onClick={props.onClose}>{uiText("返回章节列表")}</Button>
  </Space>} />
  if (instance === undefined) return <Spin />
  const prefix = workDraftPrefix('chapter', user, props.projectId, instance)
  return <IdentifiedChapter key={prefix} {...props} prefix={prefix} instance={instance}
    simplifySessionKey={props.chapterId ? workDraftPrefix('simplification', user, props.projectId, instance) + 'edit:' + props.chapterId : undefined} />
}

type IdentifiedProps = ChapterEditorProps & { prefix: string; instance: string | null; simplifySessionKey?: string }

function IdentifiedChapter(props: IdentifiedProps) {
  const { prefix } = props
  const [draftKey, setDraftKey] = useState(() => prefix + (props.chapterId ? 'edit:' + props.chapterId : 'new:' + (props.newDraft ?? crypto.randomUUID())))
  const uiText = useUiText()
  const [verified, setVerified] = useState<boolean>()
  useEffect(() => {
    if (!props.sourceTask) return
    let live = true
    const request = FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: props.sourceTask })
    void request.then(({ data }) => {
      if (!live) return
      const meta = data?.metadata
      setVerified(!!meta && (props.chapterId ? meta.chapter_id === props.chapterId
        : !meta.chapter_id && meta.draft_id === props.newDraft && meta.project_id === props.projectId))
    }).catch(() => { if (live) setVerified(false) })
    return () => { live = false; request.cancel() }
  }, [props.sourceTask, props.projectId, props.chapterId, props.newDraft])
  if (props.sourceTask && !verified) {
    return verified === undefined ? <Spin /> : <Alert type="warning"
      message={uiText("任务不可用或不属于当前稿，请返回章节列表")}
      action={<Button onClick={props.onClose}>{uiText("返回章节列表")}</Button>} />
  }
  let reason: DraftReadIssue | undefined
  if (props.newDraft && !canResumeDraft(draftKey, issue => { reason = issue })) {
    let state: unknown
    try { state = readWorkDraft(prefix + 'closed:' + props.newDraft)?.state }
    catch { reason = 'unavailable' }
    const description = reason === 'unavailable' ? uiText('暂时无法读取本机稿')
      : reason === 'damaged' ? uiText('本机稿损坏，请核对浏览器暂存')
      : state === 'discarded' ? uiText('本机已放弃这份新建稿')
      : state === 'created' ? uiText('本机找不到原新建稿，可能已创建或清除')
      : uiText('本机没有这份新建稿，请在原设备核对')
    return <Alert type="warning" message={description}
      action={<Button onClick={props.onClose}>{uiText("返回章节列表")}</Button>} />
  }
  return <ChapterWindow key={draftKey} {...props} draftKey={draftKey} setDraftKey={setDraftKey} />
}

type ChapterWindowProps = IdentifiedProps & { draftKey: string; setDraftKey: (key: string) => void }

/** 复用画布的浏览器锁交接协议。拿到锁后重新读取暂存和正式章节，避免把只读快照写回。 */
function ChapterWindow(props: ChapterWindowProps) {
  const [unsubmitted, updateReasons] = useState<UnsubmittedReasons>(() => new Map())
  const [takeoverReceipt, setTakeoverReceipt] = useState<CreationReceipt>()
  const { prefix, projectId, chapterId, draftKey } = props
  const verifyTakeover = useCallback(async () => {
    const user = await loadCurrentUser(true)
    if (!user || workDraftPrefix('chapter', user, projectId, await draftInstance(projectId, chapterId)) !== prefix) return false
    if (!chapterId) {
      const draft = readChapterDraft(draftKey)
      if (!draft) return false
      if (draft.pending) {
        // 原请求可能还在途中。接管后交给新编辑器处理这次只读查询。
        const id = draftKey.slice((prefix + 'new:').length)
        const { data } = await StudioChaptersService.chapterSaveReceipt({ chapterId: id, requestId: draft.pending.requestId })
        if (data && (data.id !== id || data.project_id !== projectId)) return false
        setTakeoverReceipt({ requestId: draft.pending.requestId, data: data ?? undefined })
      }
    }
    return true
  }, [prefix, projectId, chapterId, draftKey])
  const ownership = useCanvasEditOwnership(draftKey, verifyTakeover)
  if (ownership.state === 'checking') return null
  return <DraftRecovery key={String(ownership.state === 'editing')} {...props} ownership={ownership}>
    <ChapterEditor unsubmitted={unsubmitted} updateReasons={updateReasons} {...props} ownership={ownership} takeoverReceipt={takeoverReceipt} />
  </DraftRecovery>
}

function DraftRecovery({ draftKey, ownership, onClose, children, chapterId, projectId, simplifySessionKey }: ChapterWindowProps & { ownership: CanvasEditOwnership; children: React.ReactNode }) {
  const t = useUiText()
  const [choice, setChoice] = useState<ReturnType<typeof legacyChapter>>()
  const [text, setText] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const { canEdit } = ownership
  useEffect(() => {
    if (ready || choice || text.length || failed) return
    let active = true
    const recover = async () => {
      if (!canEdit()) return
      if (chapterId) {
        if (!hasLegacyChapter(draftKey, projectId, chapterId)) return
        const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
        if (!active || !canEdit() || data?.id !== chapterId || data.project_id !== projectId) return
        if (simplifySessionKey) adoptSimplification(simplifySessionKey, projectId, chapterId)
      }
      const legacy = legacyChapter(draftKey, chapterId)
      if (!legacy) return damagedText(draftKey, chapterId)
      if (legacy.current && independentChanges(legacy.draft, legacy.current)) return legacy
      adoptChapterDraft(draftKey, legacy, legacy.current ?? legacy.draft)
    }
    void recover().then(result => {
      if (!active) return
      if (Array.isArray(result) && result.length) setText(result)
      else if (result && !Array.isArray(result)) setChoice(result)
      else setReady(true)
    }).catch(error => {
      if (!active) return
      if (error instanceof DOMException && error.name === 'SecurityError') setReady(true)
      else setFailed(true)
    })
    return () => { active = false }
  }, [ready, choice, text, failed, draftKey, canEdit, chapterId, projectId, simplifySessionKey])
  if (failed) return <Alert message={t("旧稿未能承接，原记录仍在本机。")} action={<Button onClick={onClose}>{t("返回章节列表")}</Button>} />
  if (ready) return children
  if (text.length) return <Modal open title={t("旧稿损坏，只能复制文字")} onCancel={onClose} footer={
    <Button onClick={chapterId ? () => setReady(true) : onClose}>{t(chapterId ? "继续打开章节" : "返回章节列表")}</Button>
  }>
    {text.map((value, index) => <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} key={index}>{value}</p>)}
  </Modal>
  if (!choice?.current) return null
  const resolve = (selected: LocalChapter) => {
    if (!ownership.canEdit()) return
    try {
      adoptChapterDraft(draftKey, choice, selected)
      setReady(true)
    } catch { setFailed(true) }
  }
  const current = choice.current
  const compare = (draft: LocalChapter) => [draft.title, draft.idea, draft.raw, draft.condensed].filter(Boolean).join('\n\n')
  return <Modal open title={t("旧稿有未承接的修改")} onCancel={onClose} footer={<Space>
    <Button onClick={onClose}>{t("取消")}</Button>
    <Button onClick={() => resolve(choice.draft)}>{t("改用旧稿")}</Button>
    <Button type="primary" onClick={() => resolve(current)}>{t("保留当前暂存")}</Button>
  </Space>}>
    <p>{t("选择后只保留所选暂存，不会修改正式章节。取消会保留两份。")}</p>
    <TextComparison title={t("查看差异")} beforeLabel={t("当前暂存")} afterLabel={t("旧稿")}
      state={{ before: compare(current), after: compare(choice.draft) }} />
    <details><summary>{t("查看完整暂存")}</summary>
      <TextComparison title={t("查看完整暂存")} beforeLabel={t("当前暂存")} afterLabel={t("旧稿")}
        state={{ before: JSON.stringify(current, null, 2), after: JSON.stringify(choice.draft, null, 2) }} />
    </details>
  </Modal>
}

function ChapterEditor({
  open, onClose, chapterId, projectId, sourceTask, onSaved, onCreate, onReviewCanvases, onReadDenied,
  prefix, instance, simplifySessionKey, draftKey, setDraftKey, ownership, takeoverReceipt, unsubmitted: previousReasons, updateReasons: rememberReasons,
}: ChapterWindowProps & { ownership: CanvasEditOwnership; takeoverReceipt?: CreationReceipt; unsubmitted: UnsubmittedReasons; updateReasons: (next: UnsubmittedReasons) => void }) {
  const [heldReasons] = useState(() => ownership.editable ? [] : [...previousReasons.entries()])
  const uiText = useUiText()
  const creating = !!onCreate
  const [{ local, available, warning }] = useState(() => {
    let warning: DraftReadIssue | undefined
    const warn = (reason: DraftReadIssue) => { warning = reason }
    const local = readChapterDraft(draftKey, warn)
    const available = creating ? newChapterDrafts(prefix + 'new:', warn) : []
    return { local, available, warning }
  })
  // 接管时重读当前稿，失去编辑权的窗口仅保留原输入供复制。
  const [unsubmitted, updateReasons] = useState<UnsubmittedReasons>(() => new Map(ownership.editable ? local?.reasons : []))
  const hasReasons = unsubmitted.size > 0
  useLayoutEffect(() => {
    if (ownership.editable) rememberReasons(unsubmitted)
  }, [ownership.editable, rememberReasons, unsubmitted])
  // 旧编辑器的异步回执即使在本窗口再次接管后到达，也不能操作新会话。
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const canWrite = useCallback(() => mounted.current && ownership.editable && ownership.canEdit(), [ownership])
  const stored = useRef(!!local)
  const [protectedLocally, setProtectedLocally] = useState(false)
  const [storageError, setStorageError] = useState("")
  const [reviewExit, setReviewExit] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const consistencyTaskCopy = TASK_COPY.consistencyCheck
  const simplifyTaskCopy = TASK_COPY.scriptSimplify
  const optimizeTaskCopy = TASK_COPY.scriptOptimize
  const drawerId = useId()
  const saveFeedback = useRef<HTMLDivElement>(null)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const [loading, setLoading] = useState(!!chapterId || !!local?.analysisId)
  const [outlineBasis, setOutlineBasis] = useState<AutomaticReading['outline']>(() =>
    local?.outlineBasis ?? (local?.outlineDraft && (local.draftReading?.reading?.outline
      ?? local.restore?.understanding?.outline ?? local.base?.understanding?.outline)))
  const [outlineDraft, setOutlineDraft] = useState(local?.outlineDraft)
  const [relationDrafts, setRelationDrafts] = useState(local?.relationDrafts ?? [])
  const [projectChoices, setProjectChoices] = useState<DraftChoice[]>(local?.projectChoices ?? [])
  const [identityDraft, setIdentityDraft] = useState(local?.identityDraft)
  const [pending, setPending] = useState(local?.pending)
  const [saving, setSaving] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [checkingConsistency, setCheckingConsistency] = useState(false)
  const [optimizingScript, setOptimizingScript] = useState(false)
  const [restore, setRestore] = useState<ChapterRecord>()
  const [records, setRecords] = useState<ChapterRecord[]>()
  const [recordId, setRecordId] = useState<number>()
  const selected = records?.find(item => item.id === recordId)
  const [locateHistory, setLocateHistory] = useState(false)
  const [historyError, setHistoryError] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  useEffect(() => {
    if (!historyOpen || !chapterId) {
      setRecords(undefined)
      setRecordId(undefined)
      return
    }
    let active = true
    setRecords(undefined)
    setHistoryError(false)
    // 列表打开后章节可能已删除。比较时重新读取本章，禁止沿用列表里的旧快照。
    StudioChaptersService.chapterHistory({ chapterId })
      .then(({ data }) => {
        if (!active) return
        if (recordId !== undefined && !data?.some(item => item.id === recordId)) setHistoryError(true)
        else setRecords(data ?? [])
      })
      .catch(error => {
        if (!active) return
        // 读取历史与正文共享本章读取权。拒绝后不可退回旧快照，网络错误仍允许重查。
        if (onReadDenied && error instanceof ApiError && [401, 403, 404].includes(error.status)) onReadDenied()
        else setHistoryError(true)
      })
    return () => { active = false }
  }, [historyOpen, chapterId, recordId, onReadDenied])
  const [simplifyOpen, setSimplifyOpen] = useState(false)
  const [readingSimplify, setReadingSimplify] = useState(false)
  const [simplifyResult, setSimplifyResult] = useState<{ source?: string; summary?: string } | undefined>(creating && local?.condensed ? {} : undefined)
  const simplifyTrigger = useRef<HTMLButtonElement>(null)
  const simplifyInput = useRef<{ taskId: string; source: string }>()
  const [unverifiedSimplify, setUnverifiedSimplify] = useState(() => local?.unverifiedSimplify ?? readUnverifiedSimplification(simplifySessionKey))
  const [compareSimplify, setCompareSimplify] = useState<string>()
  const appliedSimplify = useRef(false)
  const simplifySubmitting = useRef(false)
  const pendingSourceRequests = useRef(local?.receipts?.requests ?? {})
  const [receipts, setReceipts] = useState<SourceReceipts>(local?.receipts ?? {})
  const [targetCandidate, setTargetCandidate] = useState<string>()
  const [historicalTask, setHistoricalTask] = useState<string>()
  const [checkOpen, setCheckOpen] = useState(false)
  const [params] = useSearchParams()
  const issueNumber = params.get('sourceIssue')
  const [sourceTaskError, setSourceTaskError] = useState('')
  const [showRepairPreview, setShowRepairPreview] = useState(false)
  const checkTrigger = useRef<HTMLButtonElement>(null)
  const checkContent = useRef<HTMLDivElement>(null)
  const issueLocation = useRef<SourceSpan>()
  const focusSourceAfterReplace = useRef(false)
  const [idea, setIdea] = useState(creating ? local?.idea ?? '' : '')
  const [fromIdea, setFromIdea] = useState(creating && local?.fromIdea === true)
  const [confirmCreation, setConfirmCreation] = useState(false)
  const draftId = draftKey.slice((prefix + 'new:').length)
  const target = creating ? { project_id: projectId, draft_id: draftId } : { chapter_id: chapterId }
  const generation = useIdeaGeneration(open && creating, projectId, draftId, local?.ideaWork)
  const ideaWork = generation.work
  const hasIdea = !!(idea.trim() || ideaWork.suggestion || ideaWork.candidates?.length || ideaWork.pending)
  const ideaWarning = hasIdea
    ? uiText('创建后会清除本机创意、建议和候选稿。只有写入章节原文的文字会保存为正文。')
    : undefined
  const [chapterNumber, setChapterNumber] = useState(creating && typeof local?.chapterNumber === 'string' ? local.chapterNumber : '')
  const [chapterTitle, setChapterTitle] = useState(local?.title ?? '')
  const [savedTitle, setSavedTitle] = useState('')
  const [canvasCount, setCanvasCount] = useState<number>()
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [retry, setRetry] = useState(0)
  const [jointInput, setJointInput] = useState<{ input: string; afterSave?: () => void }>()
  const [confirmRaw, setConfirmRaw] = useState<{ raw: string; sourceOnly: boolean; afterSave?: () => void }>()
  const [needsReview, setNeedsReview] = useState(false)

  const preparationTask = useRef<string>()
  const [preparationError, setPreparationError] = useState<string>()
  const [previewScript, setPreviewScript] = useState(false)
  // 本机只记发起依据和任务编号。恢复时按当前权限重读候选，不把任务记录当作稿件。
  const [scriptTask, setScriptTask] = useState(local?.scriptTask)
  const [scriptResult, setScriptResult] = useState<{ id: string; requests?: number }>()
  const [rewriteReport, setRewriteReport] = useState<RewriteReport>()
  const [semanticReport, setSemanticReport] = useState<SemanticReport>()
  const [scriptRepairs, setScriptRepairs] = useState<ScriptRepair[]>([])
  const [scriptWaits, setScriptWaits] = useState<ScriptWait[]>([])
  const [deferredScript, setDeferredScript] = useState<ScriptDraft>()
  const [scriptCandidate, setScriptCandidate] = useState<ScriptDraft>()
  const [preparing, setPreparing] = useState(!!local?.scriptTask && !local.scriptTask.rewrite)
  const [guidance, setGuidance] = useState(local?.guidance)
  const [once, setOnce] = useState('')
  const [previousOnce, setPreviousOnce] = useState('')
  const [script, setScriptDraft] = useState(local?.script)
  const [scriptStart, setScriptStart] = useState(local?.scriptStart)
  const currentText = useRef('')
  // 输入快照前十项是章节与理解，尾部按需附加剧本对象、建议数组。
  // 按提交范围分别核对，避免续写其他区域时把已采用剧本继续当成本机稿。
  const clearSubmittedScript = useCallback((request: PendingSave) => {
    if (request.sourceOnly) return
    const submitted = JSON.parse(request.input).slice(10) as (ScriptDraft | ScriptGuidance[])[]
    const current = JSON.parse(currentText.current).slice(10) as (ScriptDraft | ScriptGuidance[])[]
    for (const value of submitted) {
      const match = current.find(row => Array.isArray(row) === Array.isArray(value))
      if (JSON.stringify(match) !== JSON.stringify(value)) continue
      if (!Array.isArray(value)) {
        setScriptDraft(undefined)
        setScriptStart(undefined)
      } else if (!request.scriptOnly) setGuidance(undefined)
    }
  }, [])
  const { state } = useLocation()
  const scriptPosition = useRef<ScriptPosition | undefined>(state?.scriptPosition)
  const scriptCursor = useRef<ScriptCursor | undefined>(scriptPosition.current?.cursor)
  const readingScene = useRef<string | undefined>(scriptPosition.current?.readingScene)
  // 区域偏好不产生未保存稿。定向进入原文时跳过上次区域。
  const [area, setArea] = useState<'source' | 'story' | 'script'>(() => {
    if (sourceTask || params.has('sourceStart') || params.has('sourceEnd')) return 'source'
    const panel = params.get('panel')
    if (panel === 'script' || panel === 'story') return panel
    if (chapterId) {
      try {
        const previous = readWorkDraft(draftKey + ':area')?.area
        if (previous === 'source' || previous === 'story' || previous === 'script') return previous
      } catch { /* 偏好不可读时沿用暂存区域 */ }
    }
    if (local?.area === 'script') return 'script'
    return local?.understanding ? 'story' : 'source'
  })
  const understanding = area === 'story'
  const setUnderstanding = (active: boolean) => setArea(active ? 'story' : 'source')
  useLayoutEffect(() => {
    if (!chapterId || loading || loadError || !open || !canWrite()) return
    try { writeWorkDraft(draftKey + ':area', { area }) } catch { /* 不影响工作稿保护 */ }
  }, [area, chapterId, draftKey, loading, loadError, open, canWrite])
  const showIdentities = params.get('panel') === 'story' && params.get('identity') === '1'
  const [pane, setPane] = useState<EditorPane>(showIdentities || local?.pane === 'explanations' ? 'explanations' : 'body')
  const layout = useRef<HTMLDivElement>(null)
  const [drawerBody, setDrawerBody] = useState<HTMLElement | null>(null)
  const [textFields, setTextFields] = useState<HTMLDivElement | null>(null)
  const tools = useRef<HTMLDivElement>(null)
  const textStats = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!drawerBody || !textFields) return
    const frame = drawerBody.parentElement
    let previousTop: number | undefined
    const fitTextToDrawer = () => {
      const gutter = `${drawerBody.offsetWidth - drawerBody.clientWidth}px`
      if (frame && frame.style.getPropertyValue('--chapter-scrollbar-width') !== gutter) {
        frame.style.setProperty('--chapter-scrollbar-width', gutter)
      }
      const field = textFields.querySelector<HTMLElement>('label:not([hidden]) .chapter-editor-input')
      if (!field?.getClientRects().length) return
      const bottomPadding = parseFloat(getComputedStyle(drawerBody).paddingBottom)
      const statsSpace = textStats.current
        ? textStats.current.offsetHeight + parseFloat(getComputedStyle(textStats.current).marginTop)
        : 0
      const bottomGap = layout.current ? parseFloat(getComputedStyle(layout.current).marginBottom) : 0
      const card = field.closest('.chapter-source-card')
      const cardPadding = card ? parseFloat(getComputedStyle(card).paddingBottom) : 0
      // Measure in the drawer's content coordinates so scrolling does not resize the editor.
      const fieldTop = field.getBoundingClientRect().top - drawerBody.getBoundingClientRect().top + drawerBody.scrollTop
      // A late candidate can expand the controls above an active writing session.
      const writing = fromIdea && field.contains(document.activeElement)
      const shift = writing && previousTop !== undefined ? fieldTop - previousTop : 0
      previousTop = fieldTop
      const budget = drawerBody.clientHeight - bottomPadding - fieldTop - statsSpace - bottomGap - cardPadding
        + (writing ? drawerBody.scrollTop + shift : 0)
      const cap = `${Math.max(0, Math.floor(budget))}px`
      if (textFields.style.getPropertyValue('--chapter-text-budget') !== cap) {
        textFields.style.setProperty('--chapter-text-budget', cap)
      }
      if (shift) drawerBody.scrollTop += shift
    }
    let nextFrame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(nextFrame)
      nextFrame = requestAnimationFrame(fitTextToDrawer)
    })
    observer.observe(drawerBody)
    observer.observe(textFields)
    if (drawerBody.firstElementChild) observer.observe(drawerBody.firstElementChild)
    if (tools.current) observer.observe(tools.current.parentElement ?? tools.current)
    drawerBody.querySelectorAll('.chapter-editor-name-row, .chapter-editor-pane-switch, .chapter-editor-feedback').forEach(element => observer.observe(element))
    fitTextToDrawer()
    return () => {
      cancelAnimationFrame(nextFrame)
      observer.disconnect()
    }
  }, [drawerBody, textFields, pane, understanding, fromIdea])
  const rawReadingTop = useRef(0)
  const readingPositions = useRef<Partial<Record<EditorPane, number>>>({})
  const pendingScroll = useRef<number>()
  const switchPane = (nextPane: EditorPane) => {
    const compact = layout.current && getComputedStyle(layout.current).getPropertyValue('--chapter-editor-compact').trim() === '1'
    if (drawerBody && compact && pane !== nextPane) {
      // 窄屏结果页会隐藏正文，此时读取 textarea.scrollTop 只能得到零。
      if (pane === 'body') rawReadingTop.current = rawInput.current?.resizableTextArea?.textArea?.scrollTop ?? 0
      readingPositions.current[pane] = drawerBody.scrollTop
      pendingScroll.current = readingPositions.current[nextPane] ?? 0
    }
    setPane(nextPane)
  }
  useLayoutEffect(() => {
    if (drawerBody && pendingScroll.current !== undefined) {
      drawerBody.scrollTop = pendingScroll.current
      pendingScroll.current = undefined
    }
  }, [drawerBody, pane])
  const [expandedExplanation, setExpandedExplanation] = useState<string>()
  const [editingExplanation, setEditingExplanation] = useState<string>()
  const focusExplanation = useRef(false)
  useLayoutEffect(() => {
    if (!focusExplanation.current) return
    layout.current?.querySelector<HTMLTextAreaElement>('textarea[data-explanation-editor]')?.focus()
    focusExplanation.current = false
  }, [editingExplanation, expandedExplanation, pane])
  const [selectingFor, setSelectingFor] = useState<string>()
  const [selectionTarget, setSelectionTarget] = useState<{ span?: SourceSpan; fromStart: boolean }>()
  const [rawSelection, setRawSelection] = useState(() => local?.selection ? {
    span: local.selection, whole: local.selection.start === 0 && local.selection.end === Array.from(local.raw).length,
    source: local.raw,
  } : undefined)
  const [locationTrigger, setLocationTrigger] = useState<HTMLButtonElement>()
  const returnToLocation = useRef<HTMLButtonElement>()
  const reselectReturn = useRef<string>()
  useLayoutEffect(() => {
    returnToLocation.current?.focus()
    returnToLocation.current = undefined
    const id = reselectReturn.current
    if (!id) return
    const trigger = layout.current?.querySelector<HTMLButtonElement>(`[data-reselect-id="${CSS.escape(id)}"]`)
    const target = trigger?.disabled ? layout.current?.querySelector<HTMLElement>('.chapter-explanation-heading h2') : trigger
    target?.focus()
    reselectReturn.current = undefined
  }, [selectingFor, pane, locationTrigger])
  const rawInput = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const [rawText, setRawText] = useState(local?.raw ?? '')
  const [condensedText, setCondensedText] = useState(local?.condensed ?? '')
  const selectedRaw = rawSelection?.source === rawText ? rawSelection : undefined
  // 仅为当前暂存正文恢复选段，避免主动聚焦打断标题或意见编辑。
  useLayoutEffect(() => {
    const input = rawInput.current?.resizableTextArea?.textArea
    const span = local?.selection
    if (!input || !span || !textFields || loading || rawText !== local.raw || selectedRaw?.span !== span) return
    const prefix = sourceSlice(local.raw, { start: 0, end: span.start }).replace(/\r\n?/g, '\n')
    input.setSelectionRange(prefix.length, prefix.length + sourceSlice(local.raw, span).replace(/\r\n?/g, '\n').length)
  }, [local, textFields, loading, rawText, selectedRaw])
  const captureRawSelection = useCallback((input: HTMLTextAreaElement) => {
    if (document.activeElement !== input) return
    const { selectionStart, selectionEnd } = input
    const span = textareaSpan(rawText, selectionStart, selectionEnd)
    setRawSelection(span ? {
      span, whole: selectionStart === 0 && selectionEnd === input.value.length, source: rawText,
    } : undefined)
  }, [rawText])
  useEffect(() => {
    const input = rawInput.current?.resizableTextArea?.textArea
    if (!textFields || !input) return
    const capture = () => captureRawSelection(input)
    // Textarea selectionchange also catches adjustments from touch selection handles.
    input.addEventListener('selectionchange', capture)
    return () => input.removeEventListener('selectionchange', capture)
  }, [captureRawSelection, textFields])
  const selectInRaw = (span?: SourceSpan, fromStart = false) => {
    setRawSelection(undefined)
    switchPane('body')
    setSelectionTarget({ span, fromStart })
  }
  const [returnIssue, setReturnIssue] = useState<Judgment>()
  useEffect(() => {
    if (understanding || !open) setReturnIssue(undefined)
  }, [understanding, open])
  const [returnPoint, setReturnPoint] = useState<{ raw: string; pane: EditorPane; restore: () => void }>()
  // 只保留最近一次跳转的原生选区和视口，正文变化后不套用旧偏移。
  const locateJudgment = (span: SourceSpan, reopen?: () => void) => {
    const input = rawInput.current?.resizableTextArea?.textArea
    const quote = span as SourceSpan & { excerpt?: string; needs_review?: boolean }
    if (!input || quote.needs_review || span.start < 0 || span.end <= span.start || span.end > Array.from(rawText).length
      || (quote.excerpt !== undefined && sourceSlice(rawText, span) !== quote.excerpt)) {
      message.warning(uiText('原文已变更或选段无效，请返回章节列表'))
      return
    }
    const trigger = document.activeElement
    const results = layout.current?.querySelector<HTMLElement>('.chapter-classifications')
    const top = results?.scrollTop
    const { selectionStart, selectionEnd, selectionDirection } = input
    const scrollTop = input.clientHeight ? input.scrollTop : rawReadingTop.current
    setReturnPoint({ raw: rawText, pane, restore: () => {
      input.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      input.scrollTop = scrollTop
      setRawSelection(selectedRaw)
      requestAnimationFrame(() => {
        if (results && top !== undefined) results.scrollTop = top
        if (reopen) reopen()
        else if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
      })
    } })
    selectInRaw(span)
  }
  useLayoutEffect(() => {
    if (!selectionTarget) return
    const input = rawInput.current?.resizableTextArea?.textArea
    if (!input) return
    input.scrollIntoView({ block: 'nearest' })
    input.focus({ preventScroll: true })
    const span = selectionTarget.span
    if (span) {
      const prefix = sourceSlice(rawText, { start: 0, end: span.start }).replace(/\r\n?/g, '\n')
      const selected = sourceSlice(rawText, span).replace(/\r\n?/g, '\n')
      input.setSelectionRange(prefix.length, prefix.length + selected.length)
      // Measure the selected line with the same wrap and font as the editable text.
      const mirror = document.createElement('div')
      const style = getComputedStyle(input)
      Object.assign(mirror.style, {
        position: 'fixed', visibility: 'hidden', width: `${input.clientWidth}px`,
        boxSizing: 'border-box', padding: style.padding, font: style.font,
        letterSpacing: style.letterSpacing, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      })
      const marker = document.createElement('span')
      marker.textContent = selected || '\u200b'
      mirror.append(prefix, marker, input.value.slice(prefix.length + selected.length))
      input.parentElement?.appendChild(mirror)
      input.scrollTop = marker.offsetTop - input.clientHeight / 2
      mirror.remove()
      captureRawSelection(input)
    } else if (selectionTarget.fromStart) {
      input.setSelectionRange(0, 0)
      input.scrollTop = 0
    }
    setSelectionTarget(undefined)
  }, [captureRawSelection, rawText, selectionTarget])

  const explanationBinding = (span?: SourceSpan) => ({
    start: span?.start, end: span?.end, excerpt: span ? sourceSlice(rawText, span) : '',
    source_version: span ? rawVersion : '',
  })
  const addExplanation = (span?: SourceSpan) => {
    const id = crypto.randomUUID()
    setRawSelection(undefined)
    setExplanations(items => [...items, { id, ...explanationBinding(span), text: '' }])
    focusExplanation.current = true
    setLocationTrigger(undefined)
    setExpandedExplanation(id)
    setEditingExplanation(id)
    switchPane('explanations')
  }

  const finishReselect = (apply: boolean) => {
    if (!selectingFor) return
    const span = selectedRaw?.span
    if (apply && !span) { message.warning(uiText("请先选中一段原文")); return }
    if (apply) {
      const binding = explanationBinding(selectedRaw?.whole ? undefined : span)
      setExplanations(items => items.map(item => item.id === selectingFor
        ? { ...item, ...binding, policy_version: undefined } : item))
    }
    setSelectingFor(undefined)
    setRawSelection(undefined)
    setExpandedExplanation(selectingFor)
    reselectReturn.current = selectingFor
    switchPane('explanations')
  }

  const [savedRawText, setSavedRawText] = useState('')
  const [savedCondensedText, setSavedCondensedText] = useState('')
  const [showHelp, setShowHelp] = useState(false)
  const [showMarks, setShowMarks] = useState(false)
  const marks = useRef<HTMLSpanElement>(null)
  const syncMarks = useCallback(() => {
    const input = rawInput.current?.resizableTextArea?.textArea
    if (marks.current && input) {
      marks.current.style.width = input.clientWidth + 'px'
      marks.current.scrollTop = input.scrollTop
    }
  }, [])
  useLayoutEffect(() => {
    const input = rawInput.current?.resizableTextArea?.textArea
    if (!marks.current || !input) return
    const observer = new ResizeObserver(syncMarks)
    observer.observe(input)
    syncMarks()
    return () => observer.disconnect()
  }, [showMarks, understanding, pane, syncMarks])
  const [roleDraft, setRoleDraft] = useState<RoleDraft | undefined>(local?.roleDraft)
  const [identities, setIdentities] = useState<SourceIdentity[]>(local?.identities ?? [])
  const [relocate] = useState(sourceRelocation)
  const editRaw = (next: string) => {
    const updated = relocate(rawText, next, identities, classifications, explanations, rawVersion)
    setExplanations(updated.explanations)
    if (updated.explanations.some(updated.canBind)) {
      void sourceVersion(next).then(version => setExplanations(items => items.map(note =>
        updated.explanations.includes(note) && updated.canBind(note) ? updated.bind(note, version) : note)))
    }
    setIdentities(updated.identities)
    setClassifications(updated.classifications)
    setRawText(next)
  }
  const [classifications, setClassifications] = useState<SourceClassification[]>(local?.classifications ?? [])
  // 一次编辑只保留最后一项操作，暂存只写入当前结果。
  const [undoChange, setUndoChange] = useState<
    | { kind: 'references'; raw: string; before: SourceIdentity[]; after: SourceIdentity[] }
    | { kind: 'classification' | 'analysis'; facts?: { taskId: string; requestId: string; previous: ChapterRead['understanding'] }; raw: string; before: SourceClassification[]; after: SourceClassification[] }
  >()
  const [savedIdentities, setSavedIdentities] = useState<SourceIdentity[]>([])
  const [savedClassifications, setSavedClassifications] = useState<SourceClassification[]>([])
  const [explanations, setExplanations] = useState<SourceExplanation[]>(local?.notes ?? [])
  const [base, setBase] = useState<ChapterRead | undefined>(local?.base)
  const [conflict, setConflict] = useState<ChapterRead>()
  const [savedExplanations, setSavedExplanations] = useState<SourceExplanation[]>([])
  const [rawVersion, setRawVersion] = useState('')
  const [reviewVersion, setReviewVersion] = useState('')
  const [explanationVersion, setExplanationVersion] = useState('')
  const [decisions, setDecisions] = useState<Record<number, string>>(local?.review?.decisions ?? {})
  // 解释草稿和修复意见独立保存。旧暂存按当时所选性质还原，不能把解释当作修复授权。
  const opinionKey = (index: number) => decisions[index] === 'explain' ? `explain:${index}` : `repair:${index}`
  const [intent, setIntent] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(local?.review?.intent ?? {}).map(([key, value]) =>
      [key.includes(':') ? key : opinionKey(Number(key)), value])))
  const repairInstructions = JSON.stringify(Object.entries(decisions).filter(([, decision]) => decision === "repair")
    .map(([index]) => [index, intent[opinionKey(Number(index))] ?? ""]))
  const latestRepair = local?.receipts?.pendingRepair ?? local?.receipts?.repair
  const [viewValid, setViewValid] = useState(false)
  const repairRequestId = useRef(latestRepair?.requestId)
  const [rejectedRepair, setRejectedRepair] = useState<{ source: string; text: string; selectedRanges: SourceSpan[]; rejected: true }>()
  const requestedInstructions = useRef(latestRepair?.instructions)
  const [repairPreview, setRepairPreview] = useState<{ taskId: string; rejected?: false; instructions?: string; text: string; source: string; explanationVersion?: string; policyVersion?: number; reviewVersion?: string }>()
  useEffect(() => {
    let active = true
    setRawVersion(''); setExplanationVersion('')
    void sourceVersion(rawText).then(async version => {
      const valid = explanations.filter(item => item.source_version === version && item.policy_version === SOURCE_POLICY_VERSION)
      const canonical = (items: SourceExplanation[]) => JSON.stringify(items.map(item => ({
        ...(typeof item.end === 'number' ? { end: item.end } : {}),
        excerpt: item.excerpt ?? '',
        id: item.id,
        kind: item.kind ?? 'explanation',
        ...(typeof item.policy_version === 'number' ? { policy_version: item.policy_version } : {}),
        source_version: item.source_version,
        ...(typeof item.start === 'number' ? { start: item.start } : {}),
        text: item.text,
      })))
      const stable = canonical(valid)
      const reviewHash = await sourceVersion(canonical(explanations))
      const explanationHash = await sourceVersion(stable)
      if (active) { setRawVersion(version); setExplanationVersion(explanationHash); setReviewVersion(reviewHash) }
    })
    return () => { active = false }
  }, [rawText, explanations])
  const pendingCheck = useRef(local?.receipts?.pendingCheck)
  const [checkBasis, setCheckBasis] = useState(local?.review?.basis)
  const [reportId, setReportId] = useState(local?.review?.taskId)
  const [consistencyResult, setConsistencyResult] = useState<ScriptConsistencyCheckResult | null>(local?.review?.report ?? null)

  const [readingConsistency, setReadingConsistency] = useState(false)
  const applyConsistencyTaskResult = useCallback(async (taskId: string) => {
    setReadingConsistency(true)
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("读取一致性检查结果失败"),
      failedFallbackMessage: uiText("一致性检查失败"),
      onSucceeded: (resultValue) => {
        const result = resultValue as ScriptConsistencyCheckResult | null
        if (!result || !Array.isArray(result.issues) || result.has_issues !== !!result.issues.length) {
          setSourceTaskError(uiText("读取一致性检查结果失败"))
          message.error(uiText("读取一致性检查结果失败"))
          return
        }
        setCheckBasis(pendingCheck.current?.taskId === taskId ? pendingCheck.current : undefined)
        setReceipts(old => ({ ...old, check: taskId, pendingCheck: undefined, repair: undefined, pendingRepair: undefined, rejection: undefined }))
        setReportId(taskId)
        setConsistencyResult(result)
        setRepairPreview(undefined)
        setRejectedRepair(undefined)
        setShowRepairPreview(false)
        setDecisions({}); setIntent({})
        if (result.has_issues) {
          message.warning(uiText("发现 {{value1}} 个原文一致性问题", { value1: Array.isArray(result.issues) ? result.issues.length : 0 }))
        } else {
          message.info(uiText("检查报告已返回，请查看检查结果"))
        }
      },
      onFailed: (errorMessage) => {
        setSourceTaskError(errorMessage)
        message.error(errorMessage)
      },
      onReadError: () => {
        setSourceTaskError(uiText("读取一致性检查结果失败"))
        message.error(uiText("读取一致性检查结果失败"))
      },
    }).then(data => {
      if (data?.status === 'cancelled' || data?.status === 'failed') {
        setReceipts(old => old.check === taskId
          ? { ...old, check: reportId, pendingCheck: undefined } : old)
      }
    }).finally(() => setReadingConsistency(false))
  }, [uiText, reportId])

  const applySimplifyResult = useCallback(async (taskId: string) => {
    const source = simplifyInput.current?.taskId === taskId ? simplifyInput.current.source : null
    simplifyInput.current = undefined
    setReadingSimplify(true)
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("读取智能精简结果失败"),
      failedFallbackMessage: uiText("智能精简失败"),
      onSucceeded: async (resultValue, data) => {
        const result = resultValue as { simplified_script_text?: unknown; simplification_summary?: unknown } | null
        const simplified = typeof result?.simplified_script_text === 'string' ? result.simplified_script_text.trim() : ''
        if (!simplified) {
          message.error(uiText("智能精简失败：未返回有效内容"))
          return
        }
        // 自动发现的异端任务没有本机替换授权。核实本机回执、原输入及当前稿后才能写入。
        const version = source !== null && await sourceVersion(source)
        const [, raw] = JSON.parse(currentText.current)
        if (!canWrite() || source === null || source !== raw || version !== data.metadata?.source_version) {
          setCompareSimplify(taskId)
          return
        }
        setCompareSimplify(undefined)
        setReceipts(old => old.simplify?.id === taskId
          ? { ...old, simplify: { ...old.simplify, pending: false } } : old)
        appliedSimplify.current = true
        setCondensedText(simplified)
        const summary = typeof result?.simplification_summary === 'string' ? result.simplification_summary.trim() : undefined
        setSimplifyResult({ source, summary })
        message.success(uiText("智能精简完成"))
      },
      onFailed: (errorMessage) => {
        message.error(errorMessage)
      },
      onReadError: () => {
        message.error(uiText("读取智能精简结果失败"))
      },
    })
    setReadingSimplify(false)
  }, [uiText, canWrite])

  const readRejection = useCallback(async (taskId: string, requestId: string) => {
    const { data } = await TextService.readRejectedRepair({ taskId, projectId, requestId, ...(chapterId ? { chapterId } : { draftId }) })
    if (!data?.source_text || !data.rejected_text || data.rejection_reason !== 'outside_selection' || !data.selected_ranges?.length || data.applicable !== false) {
      throw new Error('repair_comparison_unavailable')
    }
    return { source: data.source_text, text: data.rejected_text, selectedRanges: data.selected_ranges, rejected: true as const }
  }, [chapterId, draftId, projectId])
  // 关闭后只留回执。重开对照必须重新核实读权，关闭前的迟到响应不能恢复正文。
  const rejectionId = receipts.rejection?.id
  const rejectionRequest = receipts.rejection?.requestId
  const [rejectionUnavailable, setRejectionUnavailable] = useState(false)
  useEffect(() => {
    setRejectionUnavailable(false)
    if (!open || !checkOpen || !rejectionId || !rejectionRequest) {
      setRejectedRepair(undefined)
      return
    }
    if (rejectedRepair) return
    let live = true
    void readRejection(rejectionId, rejectionRequest).then(value => {
      if (live) setRejectedRepair(value)
    }).catch(() => {
      if (live) setRejectionUnavailable(true)
    })
    return () => { live = false }
  }, [open, checkOpen, rejectionId, rejectionRequest, rejectedRepair, readRejection])

  const [readingOptimize, setReadingOptimize] = useState(false)
  const applyOptimizeResult = useCallback(async (taskId: string) => {
    setReadingOptimize(true)
    await handleTaskResultSafely(taskId, {
      readErrorMessage: uiText("无法读取完整修复稿，建议未应用。请返回原检查报告核对。"),
      failedFallbackMessage: uiText("一键优化失败"),
      onSucceeded: async (resultValue) => {
        const result = resultValue as Record<string, any>
        if (result?.applicable === false || result?.rejection_reason) {
          const requestId = repairRequestId.current
          if (!requestId || result.rejection_reason !== 'outside_selection') {
            throw new Error('repair_comparison_unavailable')
          }
          setRejectedRepair(undefined)
          setViewValid(false)
          // 只保存查看凭据，拒绝回执不能替换可应用稿的依据。兼容旧暂存把拒绝回执放在 repair 的情况。
          setReceipts(old => ({ ...old, pendingRepair: undefined,
            repair: old.repair?.id === taskId ? undefined : old.repair, rejection: { id: taskId, requestId } }))
          setShowRepairPreview(true)
          return
        }
        const optimized = String(result?.optimized_script_text ?? '')
        if (!optimized.trim()) {
          setSourceTaskError(uiText("一键优化失败：未返回有效内容"))
          message.error(uiText("一键优化失败：未返回有效内容"))
          return
        }
        if (taskId !== local?.receipts?.repair?.id || taskId === sourceTask) setShowRepairPreview(true)
        if (taskId !== local?.receipts?.repair?.id) {
          setReceipts(old => old.pendingRepair?.id === taskId
            ? { ...old, repair: old.pendingRepair, pendingRepair: undefined } : old)
          setViewValid(true)
        }
        setRepairPreview({ taskId, instructions: requestedInstructions.current, text: optimized, source: String(result?.source_text ?? ''), explanationVersion: result?.explanation_version, policyVersion: result?.policy_version, reviewVersion: result?.review_version })
      },
      onFailed: (errorMessage) => {
        setSourceTaskError(errorMessage)
        message.error(errorMessage)
      },
      onReadError: () => {
        setSourceTaskError(uiText("无法读取完整修复稿，建议未应用。请返回原检查报告核对。"))
        message.error(uiText("无法读取完整修复稿，建议未应用。请返回原检查报告核对。"))
      },
    }).then(data => {
      if (data?.status === 'failed' || data?.status === 'cancelled') {
        setReceipts(old => old.pendingRepair?.id === taskId ? { ...old, pendingRepair: undefined } : old)
      }
    }).finally(() => setReadingOptimize(false))
  }, [uiText, local, sourceTask])

  const { task: consistencyTask, settledTask: consistencySettledTask, trackTaskData: trackConsistencyTaskData, applyCancelData: applyConsistencyCancelData } = useCancelableRelationTask({
    enabled: open,
    relationType: creating ? 'text_consistency_check' : CONSISTENCY_CHECK_RELATION_TYPE,
    relationEntityId: chapterId ?? draftId,
    onTaskSettled: applyConsistencyTaskResult,
  })

  const [submittingAnalysis, setSubmittingAnalysis] = useState(false)
  const [draftReading, setDraftReading] = useState(local?.draftReading)
  const currentReading = useRef({ draftReading, restore })
  useLayoutEffect(() => { currentReading.current = { draftReading, restore } }, [draftReading, restore])
  const analysisSource = JSON.stringify([rawText, classifications, explanations, identities])
  const receipt = useMemo(() => {
    if (!draftReading?.completed || !draftReading.source) return
    if (draftReading.source !== analysisSource) {
      if (!draftReading.referenceTask) return
      try {
        const [raw, items, notes, people] = JSON.parse(draftReading.source)
        if (JSON.stringify([raw, items, notes, identities]) !== analysisSource
          || !retainsReferenceBasis(people, identities)) return
      } catch {
        // 本机回执受损时保留作者输入，禁止采用无法核验的任务。
        return
      }
    }
    return { task_id: draftReading.completed, draft_id: draftReading.id }
  }, [draftReading, analysisSource, identities])
  const [progress, setProgress] = useState<{ raw: string; rows: SourceClassification[]; report?: ClassificationReceipt; facts?: FactReceipt }>()
  const [lastFormalAnalysis, setLastFormalAnalysis] = useState<string>()
  const [analysisId, setAnalysisId] = useState(local?.analysisId)
  const [outlineStart, setOutlineStart] = useState(local?.outlineStart)
  const opinions = [...unsubmitted.values()].map(note => note.label + ' · ' + note.reason)
    .concat(explanations.map(note => note.excerpt + ' · ' + note.text), relationDrafts.map(note => note.reason)).join('\n')
  const outlineInput = JSON.stringify([analysisSource, outlineDraft, opinions])
  const latestOutlineInput = useRef(outlineInput)
  useLayoutEffect(() => { latestOutlineInput.current = outlineInput }, [outlineInput])
  const [oldAnalysis, setOldAnalysis] = useState<AutomaticReading & { classifications: SourceClassification[] }>()
  const [showOldAnalysis, setShowOldAnalysis] = useState(false)
  const [readingAnalysis, setReadingAnalysis] = useState(false)
  const showScriptResult = useCallback((taskId: string, result: {
    rewrite_report?: RewriteReport; script_repairs?: ScriptRepair[]; script_waits?: ScriptWait[]
    script_candidate?: ScriptDraft; script_deferred?: ScriptDraft; budget?: { search_results?: string[]; task?: { used?: { requests?: number } } }
  }) => {
    if (result.rewrite_report) {
      setRewriteReport({ ...result.rewrite_report, taskId })
    } else if (result.script_candidate || result.script_waits?.length) {
      setScriptRepairs(result.script_repairs ?? [])
      setScriptWaits(result.script_waits ?? [])
      setDeferredScript(result.script_deferred)
      setScriptCandidate(result.script_candidate)
      setPreparing(true)
      setPreviewScript(true)
    } else return false
    setScriptResult({ id: taskId, requests: result.budget?.task?.used?.requests })
    return true
  }, [])
  // 打开时与章节一起核实任务，避免列表尚未返回时允许保存。
  type AnalysisOptions = { reviseFrom?: string } & Pick<SourceAnalysisRequest, 'scope' | 'spans' | 'fact_target' | 'boundary' | 'semantic' | 'rewrite'>
  type Attempt = {
    taskId: string; parent?: string; source: string; version?: string; formal: boolean
    options: AnalysisOptions; suggestion: string
  }
  const submittedAnalysis = useRef<Attempt>()
  const [settledAnalysis, setSettledAnalysis] = useState<Attempt & { error?: string; requests?: number }>()
  const settleAnalysis = (taskId: string, result: unknown, error?: string) => {
    const attempt = submittedAnalysis.current
    if (attempt?.taskId !== taskId) return
    if (error) setAnalysisSuggestion(current => current || attempt.suggestion)
    // 阶段用量仅属于当前任务，操作总数包含上次的请求。
    const stages = (result as { budget?: { stages?: Record<string, { requests: number }> } } | null)?.budget?.stages
    const requests = stages && Object.values(stages).reduce((sum, stage) => sum + stage.requests, 0)
    setSettledAnalysis({ ...attempt, error, requests })
  }
  const analysis = useCancelableRelationTask({
    enabled: open, relationType: 'chapter_analysis',
    onTaskSettled: async (taskId, task) => {
      if (task?.status === 'cancelled') {
        setAnalysisId(undefined)
        setScriptTask(previous => previous?.taskId === taskId ? undefined : previous)
        return
      }
      setReadingAnalysis(true)
      try {
        await handleTaskResultSafely(taskId, {
          failedFallbackMessage: uiText('原文分析失败'), readErrorMessage: uiText('读取原文分析失败'),
          onFailed: (reason, data) => {
            settleAnalysis(taskId, data.result, reason)
            setAnalysisId(undefined)
            setScriptTask(previous => previous?.taskId === taskId ? undefined : previous)
            if (preparationTask.current === taskId) setPreparationError(reason)
            message.error(reason)
          },
          onReadError: () => { message.error(uiText('读取原文分析失败')) },
          onSucceeded: async result => {
            settleAnalysis(taskId, result)
            const reading = result as AutomaticReading & FactReceipt & {
              classification_progress?: ClassificationReceipt; project_id?: string; chapter_id?: string
              rewrite_report?: RewriteReport
              semantic_report?: SemanticReport
              script_repairs?: ScriptRepair[]; script_waits?: ScriptWait[]; script_candidate?: ScriptDraft; script_deferred?: ScriptDraft
              applied: boolean; classifications: SourceClassification[]
            }
            if (currentReading.current.restore && (reading.rewrite_report || reading.semantic_report ||
              reading.script_candidate || reading.script_waits?.length)) {
              setAnalysisId(undefined)
              return
            }
            if (showScriptResult(taskId, reading)) {
              setAnalysisId(undefined)
              return
            }
            if (reading.semantic_report) {
              setSemanticReport(reading.semantic_report)
              setAnalysisId(undefined)
              return
            }
            // 后台交付时检查最后一次渲染的输入，避免用发起请求时的闭包覆盖本机改稿。
            const revised = () => reading.outline && outlineStart?.taskId === taskId
              && outlineStart.source !== latestOutlineInput.current
            const facts = 'fact_target' in reading ? reading : undefined
            if (reading.draft_id) {
              // 任务终态到浏览器收到候选之间，另一窗口可能已经保存。
              const latest = chapterId ? await readLatest(chapterId) : undefined
              const [, raw, , items, notes, mentions, , , , localOutline] = JSON.parse(currentText.current)
              const active = currentReading.current.draftReading
              if (!canWrite() || reading.draft_id !== active?.id || (active.latest && active.latest !== taskId)
                  || reading.project_id !== projectId ||
                  (reading.chapter_id ?? undefined) !== chapterId) return
              if (latest && latest.basis_version !== base?.basis_version) {
                setConflict(latest)
                setOldAnalysis(reading)
                return
              }
              if (revised() || active.source !== JSON.stringify([raw, items, notes, mentions])) {
                setOldAnalysis(reading)
                return
              }
              if (localOutline) {
                const updated = reading.outline && keepOutlineEdits(localOutline, reading.outline)
                if (!updated) {
                  setOldAnalysis(reading)
                  return
                }
                setOutlineBasis(reading.outline)
                setOutlineDraft(updated)
              }
              setUndoChange({ kind: 'analysis', raw, before: items, after: reading.classifications })
              setProgress({ raw, rows: reading.classifications, report: reading.classification_progress, facts })
              setClassifications(reading.classifications)
              setDraftReading({ classificationTask: active.classificationTask, referenceTask: 'reference_progress' in reading, reading: { reference_progress: reading.reference_progress, source_mentions: reading.source_mentions, mention_issues: reading.mention_issues,
                identity_reading: reading.identity_reading, mentions: reading.mentions, references: reading.references,
                outline: reading.outline, relations: reading.relations, fact_waits: reading.fact_waits, summaries: reading.summaries, events: reading.events, features: reading.features }, id: reading.draft_id, completed: taskId,
                source: JSON.stringify([raw, reading.classifications, notes, mentions]) })
              setAnalysisId(undefined)
              return
            }
            if (!chapterId) return
            const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
            if (!data || !mounted.current) return
            const [, raw, , items, notes, mentions] = JSON.parse(currentText.current)
            if (facts?.unchanged && data.basis_version === base?.basis_version) {
              setProgress({ raw, rows: classifications, facts })
              setAnalysisId(undefined)
              return
            }
            if (!reading.applied || !data.understanding_unsaved || !sameAnalysisSource(base, data)) {
              setOldAnalysis(reading)
              if (data.basis_version !== base?.basis_version) setConflict(data)
              return
            }
            if (revised()) {
              setOldAnalysis(reading)
              return
            }
            setBase(data)
            setSavedClassifications(data.source_classifications ?? [])
            if (currentReading.current.restore || raw !== data.raw_text || JSON.stringify([items, notes, mentions]) !==
                JSON.stringify([base?.source_classifications ?? [], data.source_explanations ?? [], data.source_identities ?? []])) {
              setOldAnalysis(reading)
              return
            }
            setProgress({ raw, rows: data.source_classifications ?? [], report: reading.classification_progress, facts })
            setUndoChange({ kind: 'analysis', raw, before: items, after: data.source_classifications ?? [],
              facts: facts && { taskId, requestId: crypto.randomUUID(), previous: base?.understanding } })
            setClassifications(data.source_classifications ?? [])
            setAnalysisId(undefined)
          },
        })
      } finally {
        setReadingAnalysis(false)
      }
    },
  })
  const analysisBusy = submittingAnalysis || !!analysis.task || readingAnalysis
  const admission = useToolAdmission()
  const confirmAnalysisModel = useModelConfirmation()
  const [analysisSuggestion, setAnalysisSuggestion] = useState(local?.analysisSuggestion ?? '')
  const [reviewAnalysis, setReviewAnalysis] = useState<AnalysisOptions>()
  const submitAnalysis = (options: AnalysisOptions = {}) => {
    // 无法仅凭文字判断建议是否冲突。先让创作者对照已有决定，再授权实际请求。
    if (options.scope !== 'script' && analysisSuggestion.trim() && (identities.length || base?.manual_decisions?.length
      || explanations.some(note => note.kind !== 'normal' && note.source_version === rawVersion && note.policy_version === SOURCE_POLICY_VERSION)
      || classifications.some(row => !row.id.startsWith('auto-') || row.exclude?.length))) {
      setReviewAnalysis(options)
      return
    }
    void startAnalysis(options)
  }
  const resumeBoundary = (start: number, placement: 'continue' | 'split') => {
    const proof = scriptCandidate?.conversion
    if (!proof) return
    submitAnalysis({ scope: 'script', spans: [{ start: proof.start, end: proof.end }],
      boundary: { start, placement, task_id: proof.task_id } })
  }
  const startAnalysis = async ({ reviseFrom, ...options }: AnalysisOptions, retryOf?: string) => {
    if (!canWrite()) return
    setSubmittingAnalysis(true)
    try {
      const formal = !!options.rewrite || !!options.semantic || !hasUnsavedChanges
      const suggestion = options.scope === 'script' ? options.semantic || options.boundary ? undefined : once : analysisSuggestion
      const request = sourceTaskRequest('analysis', {
        retryOf, reviseFrom, analysisSource, analysisSuggestion: suggestion, options, hasUnsavedChanges, receipt, version: base?.basis_version,
      })
      const request_id = request.id
      const id = creating ? draftId : draftReading?.id ?? request_id
      // 最近一次授权与可采用的成果分开。停止或失败后，前者可能没有交付成果。
      let previous = creating || !formal ? draftReading?.latest ?? receipt?.task_id : lastFormalAnalysis
      const independent = options.scope && options.scope !== 'first'
      if (independent && chapterId && formal && !previous) {
        // 重开正式章后仅查上次任务标识。仍在途时由受理端拒绝，不代为确认重复计费。
        const history = await FilmService.listTasksApiV1FilmTasksGet({
          projectId, targetType: 'chapter_analysis', targetId: chapterId, limit: 1,
        })
        if (!canWrite()) return
        const latest = history.data?.items[0]
        if (latest && !isActiveTaskStatus(latest.status)) previous = latest.task_id
      }
      const followup = retryOf ? { task_id: retryOf, intent: 'retry' as const } : reviseFrom
        ? { task_id: reviseFrom, intent: 'revise' as const } : independent && previous
        ? { task_id: previous, intent: 'reanalyze_with_new_budget' as const } : undefined
      const submit = (followup: SourceAnalysisRequest['followup'], review_segments: boolean) => confirmAnalysisModel(xStoryboardModel => chapterId && formal
        ? StudioChaptersService.analyzeChapterSource({ xStoryboardModel, chapterId, requestBody: { request_id, followup, suggestion, ...options, review_segments,
          interactive: !options.scope || options.scope === 'first' ? true : undefined, basis_version: base?.basis_version } })
        : !creating && options.scope === 'script' ? Promise.reject(new Error(uiText('请先保存或放弃本机修改，再按正式原文准备剧本。')))
        : StudioChaptersService.analyzeChapterDraft({ xStoryboardModel, requestBody: {
          review_segments, followup, previous_task_id: !reviseFrom && options.scope && options.scope !== 'full' ? receipt?.task_id : undefined,
          request_id, ...options, scope: options.scope, suggestion, project_id: projectId, chapter_id: chapterId, draft_id: id, raw_text: rawText,
          source_classifications: classifications, source_explanations: explanations, source_identities: identities,
        } }))
      const send = async (link: SourceAnalysisRequest['followup']) => {
        try {
          return await submit(link, true)
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 409 || error.body?.data?.code !== 'REVIEW_SOURCE_SEGMENTS') throw error
          if (!canWrite() || pendingSourceRequests.current.analysis !== request) return
          const { source_plan: plan, request_limit: limit } = error.body.data.target
          const end = plan.processable.at(-1)?.[1]
          const confirmed = await new Promise<boolean>(resolve => Modal.confirm({
            zIndex: 2200, title: uiText('长文分析预估'),
            content: <>
              <p>{uiText('分为 {{count}} 段，含跨段复核预计需 {{requests}} 次请求，本次任务上限 {{limit}} 次。', {
                count: plan.segments.length, requests: plan.requests, limit,
              })}</p>
              <p>{end ? uiText('预计可读第 1 至 {{end}} 字。', { end }) : uiText('预计无法读完首段。')}</p>
              <p>{uiText('预计输入 {{input}}，输出至少 {{output}} Token。', { input: plan.estimated_input, output: plan.minimum_output })}</p>
              {!!plan.shortfalls.length && <p>{uiText('预计额度或模型容量不足，可能无法完成全章复核。')}</p>}
              <p>{uiText('补查会占用同一额度，实际消耗和费用未知。')}</p>
            </>,
            okText: uiText('继续分析'), cancelText: uiText('返回编辑'),
            onOk: () => resolve(true), onCancel: () => resolve(false),
          }))
          if (confirmed && canWrite() && pendingSourceRequests.current.analysis === request) return submit(link, false)
        }
      }
      const accepted = await send(followup).catch(async error => {
        if (!(error instanceof ApiError) || error.status !== 409 || error.body?.data?.code !== 'CONFIRM_DUPLICATE_CHARGE') throw error
        const taskId = error.body.data.target?.task_id
        if (!taskId || (followup && followup.task_id !== taskId) || !canWrite()) throw error
        const confirmed = await new Promise<boolean>(resolve => Modal.confirm({
          title: uiText('分析原文'), content: uiText('模型请求结果未核实，重试可能重复计费，请确认后再重试'),
          okText: uiText('确认重试'), cancelText: uiText('取消'),
          onOk: () => resolve(true), onCancel: () => resolve(false),
        }))
        if (!confirmed || !canWrite() || pendingSourceRequests.current.analysis !== request) return
        return send({ task_id: taskId, intent: followup?.intent ?? 'retry', accept_duplicate_charge: true })
      })
      if (!accepted || !canWrite()) return
      const { data } = accepted
      if (data) {
        setSettledAnalysis(undefined)
        submittedAnalysis.current = options.scope === 'script' ? undefined : {
          taskId: data.task_id, parent: retryOf, source: analysisSource, version: base?.basis_version,
          formal, options, suggestion: analysisSuggestion,
        }
        if (options.scope === 'script' && !options.semantic) {
          setScriptTask({ taskId: data.task_id, basis: rewriteBasis, rewrite: !!options.rewrite })
          setScriptResult(undefined)
          setRewriteReport(undefined)
          setScriptCandidate(undefined)
          setScriptWaits([])
          setDeferredScript(undefined)
        }
        setOldAnalysis(undefined)
        setOutlineStart(options.scope === 'outline' ? {
          taskId: data.task_id, source: outlineInput, raw: rawText, opinions,
          wording: outlineWording(outlineDraft ?? reading?.outline), suggestion: analysisSuggestion,
        } : undefined)
        acknowledgeRequest('analysis', request)
        if (options.scope === 'script') {
          if (suggestion) {
            setPreviousOnce(suggestion)
            setOnce(current => current === suggestion ? '' : current)
          }
        } else setAnalysisSuggestion(current => current === analysisSuggestion ? '' : current)
      }
      if (!options.semantic && !options.rewrite) setDraftReading(hasUnsavedChanges || creating
        ? { ...(receipt ? draftReading : undefined), id, classificationTask: options.scope === 'classification', source: analysisSource, latest: data?.task_id }
        : undefined)
      if (!creating && formal) setLastFormalAnalysis(data?.task_id)
      if (preparing && ['identity_reading', 'references', 'script'].includes(options.scope ?? '')) {
        setPreparationError(undefined)
        preparationTask.current = data?.task_id
      }
      setAnalysisId(data?.task_id)
      analysis.trackTaskData(data)
    } catch (error) {
      if (error instanceof ApiError && error.status === 403 && options.scope === 'outline') {
        message.error(uiText('无权生成本章大纲。请联系项目管理员核对执行权限和所需故事资料的读取权限。'))
      } else {
        message.error(options.scope === 'story_facts' && error instanceof ApiError && error.status === 403
          ? uiText('无权发起本次分析。仍可查看本机输入，保存需有编辑权限。')
          : apiErrorMessage(error))
      }
    } finally {
      setSubmittingAnalysis(false)
    }
  }
  const pendingCancel = useRef<{ taskId: string; result: Promise<boolean> }>()
  const cancelAnalysis = async () => {
    if (!canWrite()) return false
    if (!analysis.task || analysis.task.cancelRequested) return true
    const { taskId } = analysis.task
    if (pendingCancel.current?.taskId === taskId) return pendingCancel.current.result
    const result = executeTaskCancel({
      taskId, reason: '取消原文分析', applyCancelData: analysis.applyCancelData,
      cancelledImmediatelyMessage: uiText('已取消分析'), cancelRequestedMessage: uiText('正在取消分析'),
      fallbackErrorMessage: uiText('取消原文分析失败'),
    }).then(async receipt => {
      if (receipt) return true
      // 取消可能已生效但响应丢失，先查询原任务，不能据此解除保存限制。
      const { data } = await FilmService.getTaskStatusApiV1FilmTasksTaskIdStatusGet({ taskId })
      if (!data) return false
      analysis.setTrackedTask(toRelationTaskStateFromStatusRead(data), taskId)
      return !!data.cancel_requested || !isActiveTaskStatus(data.status)
    }).catch(() => false)
    pendingCancel.current = { taskId, result }
    try { return await result }
    finally { if (pendingCancel.current?.taskId === taskId) pendingCancel.current = undefined }
  }

  const stopDraftAnalysis = async () => {
    if (!draftReading || !analysis.task || analysis.task.taskId !== analysisId) return true
    return cancelAnalysis()
  }

  const [lastCheckAt, setLastCheckAt] = useState<number>()
  useEffect(() => {
    if (!open || !chapterId) return
    let live = true
    const request = FilmService.listTasksApiV1FilmTasksGet({
      targetType: CONSISTENCY_CHECK_RELATION_TYPE, targetId: chapterId, statuses: ['succeeded'], limit: 1,
    })
    void request.then(({ data }) => {
      const latest = data?.items[0]
      const time = latest?.started_at_ts ?? latest?.finished_at_ts
      if (live && typeof time === 'number') setLastCheckAt(previous => Math.max(previous ?? time, time))
    }).catch(() => undefined)
    return () => { live = false; request.cancel() }
  }, [chapterId, open])
  useEffect(() => {
    if (consistencySettledTask?.status !== 'succeeded') return
    const time = consistencySettledTask.startedAtTs ?? consistencySettledTask.finishedAtTs
    if (typeof time === 'number') setLastCheckAt(previous => Math.max(previous ?? time, time))
  }, [consistencySettledTask])

  const { task: simplifyTask, settledTask: simplifySettledTask, trackTaskData: trackSimplifyTaskData, applyCancelData: applySimplifyCancelData } = useCancelableRelationTask({
    enabled: open,
    relationType: creating ? 'text_simplification' : SCRIPT_SIMPLIFICATION_RELATION_TYPE,
    streamEvents: true,
    relationEntityId: chapterId ?? draftId,
    onTaskSettled: applySimplifyResult,
  })

  const { task: optimizeTask, settledTask: optimizeSettledTask, trackTaskData: trackOptimizeTaskData, applyCancelData: applyOptimizeCancelData } = useCancelableRelationTask({
    enabled: open,
    relationType: creating ? 'text_optimization' : SCRIPT_OPTIMIZATION_RELATION_TYPE,
    relationEntityId: chapterId ?? draftId,
    onTaskSettled: applyOptimizeResult,
  })
  useTaskPageContext(
    open && chapterId
      ? [
          {
            relationType: CONSISTENCY_CHECK_RELATION_TYPE,
            relationEntityId: chapterId,
          },
          {
            relationType: SCRIPT_SIMPLIFICATION_RELATION_TYPE,
            relationEntityId: chapterId,
          },
          {
            relationType: SCRIPT_OPTIMIZATION_RELATION_TYPE,
            relationEntityId: chapterId,
          },
        ]
      : [],
  )

  const plainWordCount = useMemo(() => rawText.trim().length, [rawText])
  const paragraphCount = useMemo(() => rawText.split(/\n\s*\n/).filter((p) => p.trim()).length, [rawText])
  const consistencyBusy = checkingConsistency || !!consistencyTask || readingConsistency
  const repairBusy = optimizingScript || !!optimizeTask || readingOptimize
  // 只读窗口仍能聚焦并复制文字，持锁窗口沿用任务期间的禁用保护。
  const textAccess = (locked: boolean) => ownership.editable ? { disabled: locked } : { readOnly: true }
  const rawLocked = !ownership.editable || loading || !!loadError || consistencyBusy || repairBusy
  const simplifyBusy = extracting || !!simplifyTask || readingSimplify
  const simplifyCanRunAgain = simplifySettledTask?.status === 'failed' || simplifySettledTask?.status === 'cancelled'
  const [applyingRepair, setApplyingRepair] = useState(false)
  const editingLocked = applyingRepair || rawLocked || simplifyBusy
  const actionsLoading = editingLocked || saving
  const sourceChangedSinceSimplify = simplifyResult?.source !== undefined && simplifyResult.source !== rawText
  const consistencyIssues = useMemo(() => {
    const list = consistencyResult?.issues ?? []
    return Array.isArray(list) ? list : []
  }, [consistencyResult])

  const reportOutdated = !!consistencyResult && (!reportId || consistencyResult.check_scope !== 'source_consistency'
    || consistencyResult.review_version !== reviewVersion || consistencyResult.policy_version !== SOURCE_POLICY_VERSION
    || consistencyResult.source_version !== rawVersion || consistencyResult.explanation_version !== explanationVersion)
  const cleared = !!consistencyResult && !reportOutdated && !sourceTaskError && !consistencyBusy
    && clearedSource(consistencyResult, rawText)
  const reviewOnly = reportOutdated ? [] : explanations.filter(item =>
    item.source_version !== rawVersion || item.policy_version !== SOURCE_POLICY_VERSION)
  const repairOutdated = !!repairPreview && (!consistencyResult || receipts.repair?.id !== repairPreview.taskId
    || receipts.repair.instructions !== repairInstructions || reportOutdated || !repairPreview.source || repairPreview.instructions !== repairInstructions || repairPreview.reviewVersion !== reviewVersion
    || repairPreview.policyVersion !== SOURCE_POLICY_VERSION || repairPreview.source !== rawText
    || repairPreview.explanationVersion !== explanationVersion)
  const preview = !rejectionId || (viewValid && repairPreview) ? repairPreview : rejectedRepair
  const displayedRepair = showRepairPreview || !consistencyResult ? preview : undefined
  const showingRepair = !!displayedRepair
  const hasCheckResult = !!consistencyResult || !!repairPreview || !!rejectionId

  // 回执读取期间关闭核对、切换目标或修改依据，均使本次应用失效。
  const applyingTask = useRef<symbol>()
  useLayoutEffect(() => {
    applyingTask.current = undefined
    setApplyingRepair(false)
  }, [open, checkOpen, displayedRepair, repairOutdated, chapterId, projectId, draftId, conflict, pending, rawLocked, saving])

  const replaceRawDraft = (text: string) => {
    focusSourceAfterReplace.current = true
    // 通过原生编辑操作触发同一次 onChange，让浏览器保留整稿撤销和重做。
    const input = rawInput.current?.resizableTextArea?.textArea
    input?.focus({ preventScroll: true })
    input?.select()
    if (!input || document.activeElement !== input || !document.execCommand('insertText', false, text)) {
      editRaw(text)
    }
  }

  const applyRepair = async () => {
    if (!displayedRepair || displayedRepair.rejected || actionsLoading || repairOutdated
      || conflict || pending || applyingTask.current || !canWrite()) return
    const { taskId } = displayedRepair
    const attempt = Symbol()
    applyingTask.current = attempt
    setApplyingRepair(true)
    setSourceTaskError('')
    try {
      const [{ data }, chapter] = await Promise.all([
        FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId }),
        chapterId ? StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId }) : undefined,
      ])
      if (applyingTask.current !== attempt || !canWrite()) return
      if (chapterId) {
        const current = chapter?.data
        if (!current || current.id !== chapterId || current.project_id !== projectId) throw new Error('invalid_chapter')
        if (current.basis_version !== base?.basis_version) {
          setConflict(current)
          setSourceTaskError(uiText("正式章节已更新"))
          return
        }
      }
      const result = data?.result
      if (!data || data.task_id !== taskId || data.operation_key !== 'script_optimize' || data.status !== 'succeeded'
        || (chapterId ? data.metadata?.chapter_id !== chapterId
          : data.metadata?.draft_id !== draftId || data.metadata?.project_id !== projectId)
        || !result || result.applicable === false || result.rejection_reason
        || result.source_text !== rawText || result.optimized_script_text !== displayedRepair.text
        || result.review_version !== reviewVersion || result.explanation_version !== explanationVersion
        || result.policy_version !== SOURCE_POLICY_VERSION) throw new Error('invalid_repair')
      setReceipts(old => ({ ...old, repair: undefined }))
      flushSync(() => {
        setRepairPreview(undefined)
        setUnderstanding(false)
        switchPane('body')
        setCheckOpen(false)
      })
      replaceRawDraft(displayedRepair.text)
    } catch {
      if (applyingTask.current === attempt) setSourceTaskError(uiText("无法核实修复任务，建议未应用"))
    } finally {
      if (applyingTask.current === attempt) {
        applyingTask.current = undefined
        setApplyingRepair(false)
      }
    }
  }

  // 两份内容共用弹窗滚动容器，分别记住位置；保留长文对照自身的变化索引和两栏滚动。
  const checkScroll = useRef({ report: 0, preview: 0 })
  useLayoutEffect(() => {
    if (!open || !checkOpen) return
    const content = checkContent.current
    const body = content?.closest('.ant-modal-body')
    if (!body) return
    const key = showingRepair ? 'preview' : 'report'
    body.scrollTop = checkScroll.current[key]
    const remember = () => { checkScroll.current[key] = body.scrollTop }
    body.addEventListener('scroll', remember)
    content?.focus({ preventScroll: true })
    return () => body.removeEventListener('scroll', remember)
  }, [open, checkOpen, showingRepair])

  useLayoutEffect(() => {
    if (!open || !checkOpen || !actionsLoading) return
    const content = checkContent.current
    const active = document.activeElement
    if (!content?.closest('[role="dialog"]')?.contains(active) || active?.matches(':disabled')) {
      content?.focus({ preventScroll: true })
    }
  }, [open, checkOpen, actionsLoading])

  // 选段按原文版本和 Unicode 码点定位。只在进入时定位一次，避免改稿时抢回光标。
  const located = useRef<string>()
  useEffect(() => {
    if (!open || loading || loadError || !rawVersion || sourceTask || !drawerBody) return
    const from = params.get('sourceStart'), to = params.get('sourceEnd')
    if (from === null && to === null) return
    const key = params.toString()
    if (located.current === key) return
    located.current = key
    const start = Number(from), end = Number(to)
    if (params.get('sourceVersion') !== rawVersion || !from || !to || !Number.isInteger(start)
      || !Number.isInteger(end) || start < 0 || start >= end || end > Array.from(rawText).length) {
      setSourceTaskError(uiText('原文已变更或选段无效，请返回章节列表'))
      return
    }
    setUnderstanding(false)
    setPane('body')
    setSelectionTarget({ span: { start, end }, fromStart: false })
  }, [params, sourceTask, open, loading, loadError, rawVersion, rawText, drawerBody, uiText])

  // 只接续本机受理的操作。历史回跳须先核实归属，不把旧结果写入现稿。
  useEffect(() => {
    if (!open || loading || loadError) return
    let live = true
    const saved = local?.receipts
    const resume = async (taskId: string) => {
      const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
      if (!live) return
      if (!data || (chapterId ? data.metadata?.chapter_id !== chapterId
        : data.metadata?.draft_id !== draftId || data.metadata?.project_id !== projectId)) throw new Error()
      const directed = taskId === sourceTask
      if (data.operation_key === 'chapter_analysis' && (directed || local?.scriptTask?.taskId === taskId)) {
        const rewrite = data.result?.rewrite_report || (local?.scriptTask?.taskId === taskId && local.scriptTask.rewrite)
        if (directed) setArea(rewrite ? 'script' : 'story')
        if (taskId === local?.analysisId && local?.scriptTask?.taskId === taskId) return
        if (!local?.restore && data.status === 'succeeded' && data.result && showScriptResult(taskId, data.result)) return
        if (!directed) return
      }
      if (directed) { setUnderstanding(false); setPane('body') }
      const terminal = !isActiveTaskStatus(data.status)
      const success = data.status === 'succeeded'
      if (data.operation_key === 'script_consistency' && saved?.check === taskId) {
        if (!local?.review || local.review.taskId !== taskId) trackConsistencyTaskData(data)
        if (directed && issueNumber !== null && (!/^[1-9]\d*$/.test(issueNumber)
          || !data.result?.issues?.[Number(issueNumber) - 1])) {
          setSourceTaskError(uiText('指定问题已失效，请返回章节列表'))
          return
        }
        if (directed && success) { setShowRepairPreview(false); setCheckOpen(true) }
      } else if (data.operation_key === 'script_optimize' && saved?.rejection?.id === taskId) {
        if (!directed) return
        const rejected = await readRejection(taskId, saved.rejection.requestId)
        if (!live) return
        setRejectedRepair(rejected)
        setViewValid(false)
        setShowRepairPreview(true)
        setCheckOpen(true)
      } else if (data.operation_key === 'script_optimize' && (saved?.pendingRepair ?? saved?.repair)?.id === taskId) {
        trackOptimizeTaskData(data)
        if (directed && success) setCheckOpen(true)
      } else if (data.operation_key === 'script_simplify' && saved?.simplify?.id === taskId) {
        if (saved.simplify.pending) {
          simplifyInput.current = { taskId, source: saved.simplify.source }
          trackSimplifyTaskData(data)
        } else if (success) {
          const summary = data.result?.simplification_summary
          setSimplifyResult({ source: saved.simplify.source, summary: typeof summary === 'string' ? summary.trim() : undefined })
        }
        if (directed && success) {
          const [, raw, condensed] = JSON.parse(currentText.current)
          if (saved.simplify.source !== raw || (!saved.simplify.pending && condensed !== data.result?.simplified_script_text)) {
            setCompareSimplify(taskId)
          } else setSimplifyOpen(true)
        }
      } else if (directed && success && data.operation_key === 'chapter_idea') {
        if (local?.ideaWork?.candidates?.some(candidate => candidate.taskId === taskId)) setTargetCandidate(taskId)
        else if (local?.ideaWork?.taskId !== taskId) setHistoricalTask(taskId)
      } else if (directed && terminal && data.operation_key !== 'chapter_idea') {
        setHistoricalTask(taskId)
      }
      if (directed && terminal && !success) {
        const failedIdea = data.operation_key === 'chapter_idea' && data.status === 'failed'
        setSourceTaskError(failedIdea ? uiText('候选稿生成失败') : data.error || uiText('任务已取消'))
      }
    }
    const ids = new Set([sourceTask ?? local?.scriptTask?.taskId, saved?.check, saved?.pendingRepair?.id ?? saved?.repair?.id, saved?.rejection?.id, saved?.simplify?.id])
    for (const id of ids) if (id) void resume(id).catch(() => {
      if (live) setSourceTaskError(uiText('任务不可用或不属于当前稿，请返回章节列表'))
    })
    return () => { live = false }
  }, [open, loading, loadError, local, sourceTask, issueNumber, chapterId, draftId, projectId, uiText,
    showScriptResult, readRejection, trackConsistencyTaskData, trackOptimizeTaskData, trackSimplifyTaskData])

  const trackAnalysis = analysis.setTrackedTask
  useEffect(() => {
    let active = true
    if (!open) return
    const resume = async () => {
      if (!local?.analysisId) return
      const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: local.analysisId })
      if (data?.operation_key !== 'chapter_analysis' || (data.metadata?.chapter_id ?? undefined) !== chapterId ||
          data.metadata?.draft_id !== local.draftReading?.id || (local.draftReading &&
          (data.metadata?.project_id !== projectId || (creating && draftKey !== prefix + 'new:' + local.draftReading.id)))) return
      return toRelationTaskStateFromStatusRead(data)
    }
    if (!chapterId) {
      if (!local?.analysisId) return
      setLoading(true)
      resume().then(task => {
        if (!active || !task) return
        trackAnalysis(task)
        setLoadError('')
      })
        .catch(error => { if (active) setLoadError(apiErrorMessage(error)) })
        .finally(() => { if (active) setLoading(false) })
      return () => { active = false }
    }
    setLoading(true); setLoadError(''); setCanvasCount(undefined)
    StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
      .then(async (res) => {
        const data = res.data
        if (!data || data.project_id !== projectId || (data.draft_instance_id ?? null) !== instance) throw new Error(uiText("章节不存在或不属于当前项目"))
        if (!active) return
        setCanvasCount(data.canvas_count ?? 0)
        setChapterTitle(local?.title ?? data.title); setSavedTitle(data.title)
        const nextRaw = data?.raw_text ?? ''
        const nextCondensed = data?.condensed_text ?? ''
        setRawText(local?.raw ?? nextRaw)
        if (!appliedSimplify.current) {
          setCondensedText(local?.condensed ?? nextCondensed)
          setSimplifyResult((local?.condensed ?? nextCondensed) ? {} : undefined)
        }
        // 旧暂存只提供历史编号和用户输入，判断及其出处须按当前权限重新取回。
        if (local?.restore) {
          const { data: record } = await StudioChaptersService.chapterHistoryDraft({ chapterId, projectId, recordId: local.restore.id })
          if (!active) return
          if (!record) throw new Error(uiText('章节保存记录不存在'))
          setRestore(record)
        }
        const tracked = await resume()
        const running = tracked ?? await loadActiveRelationTask('chapter_analysis', chapterId)
        if (!active) return
        if (running) {
          if (!tracked) setDraftReading(undefined)
          if (!tracked || !local?.draftReading) setLastFormalAnalysis(running.taskId)
          setAnalysisId(running.taskId)
          trackAnalysis(running)
        }
        let restoredIdentities = local?.identities
        let original = local?.base
        if (local?.pending) {
          const receipt = await StudioChaptersService.chapterSaveReceipt({ chapterId, requestId: local.pending.requestId })
          if (!active) return
          if (receipt.data) {
            original = receipt.data
            clearSubmittedScript(local.pending)
            if (!local.pending.scriptOnly) {
              setProjectChoices(rows => rows.filter(row => row.pending))
              setOutlineDraft(undefined)
              setRelationDrafts([])
              setRoleDraft(undefined)
              if (local.identityDraft) {
                setIdentityDraft(undefined)
                restoredIdentities = receipt.data.source_identities ?? []
              }
              setRestore(undefined)
            }
            setPending(undefined)
          }
        }
        if (local && original?.basis_version !== data.basis_version) {
          setBase(original)
          if (!tracked || !data.understanding_unsaved || !sameAnalysisSource(original, data)) setConflict(data)
        } else setBase(data)
        setIdentities(restoredIdentities ?? data.source_identities ?? [])
        setClassifications(local?.classifications && original ? reconcileClassifications(local.classifications, original) : data.source_classifications ?? [])
        setSavedIdentities(data.source_identities ?? [])
        setSavedClassifications(data.source_classifications ?? [])
        setExplanations(local?.notes ?? data.source_explanations ?? []); setSavedExplanations(data.source_explanations ?? [])
        setSavedRawText(nextRaw)
        setSavedCondensedText(nextCondensed)
        setPane(showIdentities || local?.pane === 'explanations' ? 'explanations' : 'body')
      })
      .catch(cause => {
        if (active) setLoadError(apiErrorMessage(cause))
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [uiText, open, chapterId, projectId, retry, local, trackAnalysis, creating, draftKey, prefix, instance, clearSubmittedScript, showIdentities])

  const rememberSimplification = (request?: SimplificationSubmission) => {
    setUnverifiedSimplify(request)
    if (!canWrite() || !simplifySessionKey) return
    try {
      if (!request) removeWorkDraft(simplifySessionKey)
    } catch {
      // 缓存不可写时继续使用抽屉内的请求快照。
    }
  }

  const submitSimplification = async (previous?: SimplificationSubmission) => {
    if (!canWrite() || simplifySubmitting.current || (!previous && (!rawText.trim() || unverifiedSimplify))) return
    if (notifyExistingTask(simplifyTask, {
      cancellingMessage: uiText(simplifyTaskCopy.cancellingMessage),
      runningMessage: uiText(simplifyTaskCopy.runningMessage),
    })) return

    const request = previous ?? { source: rawText, requestId: crypto.randomUUID() }
    simplifySubmitting.current = true
    setExtracting(true)
    // 页面可在收到受理响应前关闭。凭据随当前工作稿保存，重开后只由本人主动核实。
    flushSync(() => setUnverifiedSimplify(request))
    try {
      await executeAsyncTaskCreate({
        request: async () => {
          try {
            const response = await TextService.createTextSimplificationTask({
              requestBody: { ...target, request_id: request.requestId, script_text: request.source },
            })
            if (response.data) {
              const id = response.data.task_id
              setReceipts(old => ({ ...old, simplify: { id, pending: true, source: request.source } }))
              simplifyInput.current = { taskId: id, source: request.source }
              rememberSimplification()
            } else rememberSimplification(request)
            return response
          } catch (error) {
            rememberSimplification(error instanceof ApiError && error.status < 500 && error.status !== 408 ? undefined : request)
            throw error
          }
        },
        trackTaskData: trackSimplifyTaskData,
        startedMessage: uiText(simplifyTaskCopy.startedMessage),
        reusedMessage: uiText(simplifyTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("智能精简失败"),
      })
    } finally {
      simplifySubmitting.current = false
      setExtracting(false)
    }
  }

  const replaceSourceWithSimplified = () => {
    if (actionsLoading || !condensedText.trim()) return
    flushSync(() => {
      setUnderstanding(false)
      switchPane('body')
      setSimplifyOpen(false)
    })
    replaceRawDraft(condensedText)
  }

  // 仅保存判重所需的输入与编号。恢复后须由用户再次发起，授权和预算由后端重新核实。
  const sourceTaskRequest = (kind: SourceRequestKind, input: object) => {
    const contents = JSON.stringify(input)
    const previous = pendingSourceRequests.current[kind]
    if (previous?.input === contents) return previous
    const request = { input: contents, id: crypto.randomUUID() }
    const requests = { ...pendingSourceRequests.current, [kind]: request }
    pendingSourceRequests.current = requests
    flushSync(() => setReceipts(old => ({ ...old, requests })))
    return request
  }

  const acknowledgeRequest = (kind: SourceRequestKind, request: SourceRequest) => {
    if (pendingSourceRequests.current[kind] !== request) return
    const requests = { ...pendingSourceRequests.current }
    delete requests[kind]
    pendingSourceRequests.current = requests
    setReceipts(old => ({ ...old, requests }))
  }

  const handleCheckConsistency = async () => {
    if (!canWrite()) return
    const scriptText = rawText.trim()
    if (!scriptText) {
      message.warning(uiText("请先输入原文"))
      return
    }
    if (notifyExistingTask(consistencyTask, {
      cancellingMessage: uiText(consistencyTaskCopy.cancellingMessage),
      runningMessage: uiText(consistencyTaskCopy.runningMessage),
    })) {
      return
    }
    setSourceTaskError('')
    setCheckingConsistency(true)
    try {
      const input = { script_text: rawText, source_explanations: explanations }
      const request = sourceTaskRequest('check', input)
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await TextService.createTextConsistencyCheckTask({
            requestBody: { ...input, ...target, request_id: request.id },
          })
          const id = response.data?.task_id
          if (id) {
            const basis = { taskId: id, raw: rawText, notes: explanations }
            pendingCheck.current = basis
            setReceipts(old => ({ ...old, check: id, pendingCheck: basis }))
          }
          if (response.data) acknowledgeRequest('check', request)
          return response
        },
        trackTaskData: trackConsistencyTaskData,
        startedMessage: uiText(consistencyTaskCopy.startedMessage),
        reusedMessage: uiText(consistencyTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("一致性检查失败"),
      })
    } catch (cause) {
      setSourceTaskError(apiErrorMessage(cause))
    } finally {
      setCheckingConsistency(false)
    }
  }

  const handleCancelConsistencyTask = async () => {
    if (!canWrite() || !consistencyTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: consistencyTask.taskId,
        reason: '用户在原文编辑抽屉取消一致性检查任务',
        applyCancelData: applyConsistencyCancelData,
        cancelledImmediatelyMessage: uiText(consistencyTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(consistencyTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消一致性检查任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  const handleOneClickOptimize = async () => {
    if (!canWrite()) return
    const scriptText = rawText.trim()
    if (!scriptText) {
      message.warning(uiText("请先输入原文"))
      return
    }
    if (!consistencyResult) {
      message.info(uiText("请先进行原文一致性检查"))
      return
    }
    if (notifyExistingTask(optimizeTask, {
      cancellingMessage: uiText(optimizeTaskCopy.cancellingMessage),
      runningMessage: uiText(optimizeTaskCopy.runningMessage),
    })) {
      return
    }
    if (reportOutdated) {
      message.warning(uiText("检查依据已变化或为旧版检查，请重新检查")); return
    }
    if ((consistencyResult.issues ?? []).some((item, index) => decisions[index] === 'repair' && item.classification === 'ambiguity' && !intent[opinionKey(index)]?.trim())) {
      message.info(uiText("请先明确所选歧义的处理意见，或将其设为暂不确定")); return
    }
    const selected = (consistencyResult.issues ?? []).flatMap((item, index) => decisions[index] === 'repair' && item.target !== 'explanation' ? [{ ...item, resolution: 'repair' as const, instruction: intent[opinionKey(index)] ?? '' }] : [])
    if (!selected.length) { message.info(uiText("请先选择已确认的原文异常")); return }
    setSourceTaskError('')
    setOptimizingScript(true)
    try {
      const input = { check_task_id: reportId, script_text: rawText, consistency: { ...consistencyResult, issues: selected }, source_explanations: explanations }
      requestedInstructions.current = repairInstructions
      const request = sourceTaskRequest('repair', input)
      repairRequestId.current = request.id
      await executeAsyncTaskCreate({
        request: async () => {
          const response = await TextService.createTextOptimizationTask({
            requestBody: { ...input, ...target, request_id: request.id },
          })
          const id = response.data?.task_id
          if (id) setReceipts(old => ({ ...old, pendingRepair: { id, instructions: repairInstructions, requestId: request.id } }))
          if (response.data) acknowledgeRequest('repair', request)
          return response
        },
        trackTaskData: trackOptimizeTaskData,
        startedMessage: uiText(optimizeTaskCopy.startedMessage),
        reusedMessage: uiText(optimizeTaskCopy.reusedMessage),
        fallbackErrorMessage: uiText("一键优化失败"),
      })
    } catch (cause) {
      setSourceTaskError(apiErrorMessage(cause))
    } finally {
      setOptimizingScript(false)
    }
  }

  const handleCancelSimplifyTask = async () => {
    if (!canWrite() || !simplifyTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: simplifyTask.taskId,
        reason: '用户在原文编辑抽屉取消智能精简任务',
        applyCancelData: applySimplifyCancelData,
        cancelledImmediatelyMessage: uiText(simplifyTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(simplifyTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消智能精简任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  const handleCancelOptimizeTask = async () => {
    if (!canWrite() || !optimizeTask?.taskId) return
    try {
      await executeTaskCancel({
        taskId: optimizeTask.taskId,
        reason: '用户在原文编辑抽屉取消一键优化任务',
        applyCancelData: applyOptimizeCancelData,
        cancelledImmediatelyMessage: uiText(optimizeTaskCopy.cancelledImmediatelyMessage),
        cancelRequestedMessage: uiText(optimizeTaskCopy.cancelRequestedMessage),
        fallbackErrorMessage: uiText("取消一键优化任务失败"),
      })
    } catch {
      // executeTaskCancel 已统一处理错误提示
    }
  }

  useRelationTaskNotification({
    task: consistencyTask,
    settledTask: consistencySettledTask,
    title: uiText(consistencyTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(consistencyTaskCopy.runningDescription),
    cancellingDescription: uiText(consistencyTaskCopy.cancellingDescription),
    successDescription: uiText(consistencyTaskCopy.successDescription),
    cancelledDescription: uiText(consistencyTaskCopy.cancelledDescription),
    failedDescription: uiText(consistencyTaskCopy.failedDescription),
    onCancel: consistencyTask ? () => void handleCancelConsistencyTask() : null,
  })

  useRelationTaskNotification({
    task: simplifyTask,
    settledTask: simplifySettledTask,
    title: uiText(simplifyTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(simplifyTaskCopy.runningDescription),
    cancellingDescription: uiText(simplifyTaskCopy.cancellingDescription),
    successDescription: uiText(simplifyTaskCopy.successDescription),
    cancelledDescription: uiText(simplifyTaskCopy.cancelledDescription),
    failedDescription: uiText(simplifyTaskCopy.failedDescription),
    onCancel: simplifyTask ? () => void handleCancelSimplifyTask() : null,
  })

  useRelationTaskNotification({
    task: optimizeTask,
    settledTask: optimizeSettledTask,
    title: uiText(optimizeTaskCopy.title),
    sourceLabel: uiText("章节原文编辑"),
    placement: 'bottomRight',
    runningDescription: uiText(optimizeTaskCopy.runningDescription),
    cancellingDescription: uiText(optimizeTaskCopy.cancellingDescription),
    successDescription: uiText(optimizeTaskCopy.successDescription),
    cancelledDescription: uiText(optimizeTaskCopy.cancelledDescription),
    failedDescription: uiText(optimizeTaskCopy.failedDescription),
    onCancel: optimizeTask ? () => void handleCancelOptimizeTask() : null,
  })

  const outlineEdit = useMemo(() => outlineDraft && ({
    original: outlineBasis ?? {},
    adopt: outlineBasis && [outlineBasis, ...(outlineBasis.items ?? [])].flatMap((row, i) =>
      row.proposal && !(i ? outlineDraft.items?.[i - 1] : outlineDraft)?.proposal ? [i] : []),
    summary: outlineDraft.summary,
    items: outlineDraft.items?.map(item => item.text) ?? [],
  }), [outlineDraft, outlineBasis])
  const input = JSON.stringify([chapterTitle, rawText, condensedText, classifications, explanations, identities, identityDraft?.change, roleDraft, relationDrafts, outlineDraft, ...(script ? [script] : []), ...(guidance ? [guidance] : [])])
  useLayoutEffect(() => { currentText.current = input }, [input])

  const readLatest = useCallback(async (id: string) => {
    const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId: id })
    if (!data || data.project_id !== projectId || (!creating && (data.draft_instance_id ?? null) !== instance)) throw new Error(uiText("章节不存在或不属于当前项目"))
    return data
  }, [creating, instance, projectId, uiText])

  const createChapter = useCallback(async (enter: boolean, recovering = false, keepScript = false): Promise<boolean> => {
    if (!canWrite() || !onCreate || actionsLoading || analysisBusy) return false
    if (hasReasons) { setSaveError(uiText('决定理由尚未采用，请先采用或清空。')); return false }
    if (!pending && !chapterTitle.trim()) { setSaveError(uiText("请输入章节名称")); return false }
    if (!pending && chapterNumber && (!/^[1-9][0-9]*$/.test(chapterNumber) || Number(chapterNumber) > 2147483647)) {
      setSaveError(uiText('章节序号请输入 1 至 2147483647 的整数，或留空自动排序'))
      return false
    }
    if (recovering && !pending) return false
    setSaving(true); setSaveError('')
    let submitting = false
    try {
      // 同一份新建稿始终对应同一章节，即使提交后页面意外关闭。
      const id = draftKey.slice((prefix + 'new:').length)
      let requestId = pending?.requestId
      if (!pending) {
        const project = await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
        if (project.data?.id !== projectId || (project.data.draft_instance_id ?? null) !== instance) {
          setSaveError(uiText("原项目不可用，请复制本机输入后返回项目列表。"))
          return false
        }
        const last = await StudioChaptersService.listChaptersApiV1StudioChaptersGet({
          projectId, page: 1, pageSize: 1, order: 'index', isDesc: true,
        })
        if (!last.data) throw new Error(uiText("章节顺序读取失败，请重试"))
        const request = { input, requestId: crypto.randomUUID(), index: Number(chapterNumber) || (last.data.items[0]?.index || 0) + 1 }
        if (!canWrite()) return false
        const body: ChapterCreate = {
          title: chapterTitle.trim(), raw_text: rawText, condensed_text: condensedText,
          source_explanations: explanations,
          ...(identities.length ? { source_identities: identities } : {}),
          role_changes: roleDraft?.changes,
          identity_changes: identityDraft && [identityDraft.change],
          outline_edit: outlineEdit,
          relation_decisions: relationDrafts.length ? relationDrafts : undefined,
          draft_analysis: receipt, structured_script: keepScript ? undefined : script,
          ...(receipt || classifications.length ? { source_classifications: classifications } : {}),
          id, project_id: projectId, project_instance_id: instance, index: request.index, request_id: request.requestId, summary: '', status: 'draft',
        }
        flushSync(() => setPending(request))
        submitting = true
        await StudioChaptersService.createChapterApiV1StudioChaptersPost({ requestBody: body })
        submitting = false
        if (!canWrite()) return false
        requestId = request.requestId
      }
      // 即使收到创建成功，迟到的响应也不能证明当前用户仍能读取原回执。
      if (!requestId) return false
      const created = recovering && takeoverReceipt?.requestId === requestId
        ? takeoverReceipt.data
        : (await StudioChaptersService.chapterSaveReceipt({ chapterId: id, requestId })).data
      if (!canWrite()) return false
      if (!created) {
        // 自动核对未命中时，旧窗口的请求可能尚未抵达。仅由本人再次核实后决定是否重发。
        if (pending && !recovering) {
          setPending(undefined)
          setSaveError(uiText("未查到创建回执，请重新创建。"))
        }
        return false
      }
      if (created.id !== id || created.project_id !== projectId) return false
      // 回执记录提交当时的章节，核实期间可能已有后续正式修改。
      const latest = await readLatest(id)
      if (!canWrite()) return false
      if (latest.draft_instance_id !== created.draft_instance_id) return false
      const submitted = pending?.input ?? input
      const draftScript = JSON.parse(currentText.current)[10] as ScriptDraft | undefined
      const keepDraft = draftScript && (!created.structured_script ||
        JSON.stringify(draftScript) !== JSON.stringify(JSON.parse(submitted)[10]))
      const continued = !!keepDraft || currentText.current !== submitted || latest.basis_version !== created.basis_version
      if (continued) {
        const [title, raw, condensed, items, notes, mentions, , roles, decisions] = JSON.parse(currentText.current)
        const user = useIdentityStore.getState().user
        if (!user) return false
        const key = workDraftPrefix('chapter', user, projectId, created.draft_instance_id) + 'edit:' + id
        if (readWorkDraft(key)) throw new Error(uiText("该章节已有本地修改，请先核对。"))
        writeWorkDraft(key, { base: created, title, raw, condensed, classifications: items, identities: mentions, roleDraft: roles, relationDrafts: decisions, notes,
          ...(keepDraft ? { area: 'script', script: draftScript, scriptStart } : {}) })
      }
      try {
        removeWorkDraft(draftKey)
        writeWorkDraft(prefix + 'closed:' + id, { state: 'created' })
      } catch { message.warning(uiText("未能清除浏览器暂存")) }
      onCreate(latest, enter, continued)
      return !continued
    } catch (cause) {
      if (submitting && cause instanceof ApiError && cause.status < 500 && cause.status !== 408) {
        setPending(request => request && { ...request, rejected: true })
      }
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
        setSaveError(uiText("原项目不可用，请复制本机输入后返回项目列表。"))
      } else setSaveError(apiErrorMessage(cause))
      return false
    } finally {
      setSaving(false)
    }
  }, [scriptStart, script, hasReasons, actionsLoading, analysisBusy, canWrite, chapterNumber, chapterTitle, classifications, condensedText, draftKey,
    explanations, identities, roleDraft, identityDraft, relationDrafts, outlineEdit, input, onCreate, pending, prefix, projectId, rawText,
    instance, readLatest, receipt, takeoverReceipt, uiText])

  // 每次重开或取得编辑权仅自动核实一次，后续输入及失败不会触发重试。
  const resumeCreation = useRef(creating && !!local?.pending)
  useEffect(() => {
    if (!resumeCreation.current || !canWrite() || loading || loadError || actionsLoading || analysisBusy) return
    resumeCreation.current = false
    void createChapter(true, true)
  }, [actionsLoading, analysisBusy, canWrite, createChapter, loading, loadError])

  const rawChanged = rawText !== savedRawText
  const identitiesChanged = JSON.stringify(identities) !== JSON.stringify(savedIdentities)
  const classificationsChanged = !sameClassifications(classifications, savedClassifications)
  // 恢复后以所选记录核对理解的依据，正式章节仍用于判断是否需要保存。
  const readingTextChanged = rawText !== (restore?.raw_text ?? savedRawText)
  const readingMatches = restore
    ? analysisSource === JSON.stringify([restore.raw_text, restore.understanding?.classifications ?? [],
      restore.source_explanations, restore.understanding?.identities ?? []])
    : !rawChanged && !identitiesChanged && !classificationsChanged && JSON.stringify(explanations) === JSON.stringify(savedExplanations)
  const reading = identityDraft?.impact.understanding ?? (receipt ? draftReading?.reading : readingMatches ? (restore ?? base)?.understanding : undefined)
  // 跨设备核对与历史比较均展示待保存的归属和影响，预览凭据不属于人工决定。
  const localChange = identityDraft?.change ?? roleDraft?.changes
  const localDecisions = [...(restore ?? base)?.manual_decisions ?? [], ...relationDrafts]
  const comparedDecisions = localChange
    ? [...(localDecisions ?? []), { ...localChange, confirmation: undefined }]
    : localDecisions
  const comparedIdentities = identityDraft?.impact.understanding.identities ?? identities
  const comparedReading = identityDraft?.impact.understanding ?? (roleDraft
    ? { ...(restore ?? base)?.understanding, story_roles: roleDraft.groups }
    : (restore ?? base)?.understanding)
  const reviewReading = reading ?? (!restore && !rawChanged && !classificationsChanged
    && JSON.stringify(explanations) === JSON.stringify(savedExplanations)
    && retainsReferenceBasis(savedIdentities, identities, false) ? base?.understanding : undefined)
  const previousIdentity = draftReading?.reading?.identity_reading ?? (restore ?? base)?.understanding?.identity_reading
  const identityAction = previousIdentity
    ? (readingMatches || receipt) && previousIdentity.complete ? '重新分析全文身份' : '更新全文身份'
    : '仅全文身份'
  const identityBasis = {
    restore_record_id: restore?.id,
    role_changes: roleDraft?.changes,
    ...(restore || identitiesChanged ? { source_identities: identities } : {}),
    draft_analysis: receipt,
    ...(receipt || restore || classificationsChanged ? { source_classifications: classifications } : {}),
    ...(restore || rawChanged ? { raw_text: rawText } : {}),
    ...(restore || JSON.stringify(explanations) !== JSON.stringify(savedExplanations) ? { source_explanations: explanations } : {}),
  }
  // 暂存只保留结果。当前会话用原文与独立手改判断撤销时是否需要再次核对。
  const [adjustmentSource, setAdjustmentSource] = useState<string>()
  const changedAfterAdjustment = adjustmentSource !== undefined && analysisSource !== adjustmentSource
  // 确认时重新预览，分别核对业务凭据、正式章节版本和本地输入。最终写入仍由章节服务加锁校验。
  const previewAdjustment = async (changes: Pick<ChapterCreate, 'role_changes' | 'identity_changes'>, expected?: string | null) => {
    const response = chapterId
      ? await StudioChaptersService.chapterIdentityPreview({ chapterId, requestBody: { ...identityBasis, ...changes } })
      : await StudioChaptersService.newChapterIdentityPreview({ requestBody: {
        id: draftKey.slice((prefix + 'new:').length), project_id: projectId, project_instance_id: instance, index: 1,
        title: chapterTitle, raw_text: rawText, source_explanations: explanations,
        source_classifications: classifications, source_identities: identities,
        draft_analysis: receipt, ...changes,
      } })
    if (!response.data) throw new Error(uiText("预览失败"))
    if (expected) {
      const current = chapterId
        ? (await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })).data
        : undefined
      if (!canWrite() || currentText.current !== input || expected !== response.data.confirmation
          || (chapterId && (!current || current.basis_version !== base?.basis_version))) {
        throw new Error(uiText('预览已失效。以下归属与引用未采用，请关闭预览并重新核对章节。'))
      }
    }
    return response.data
  }
  const undoFacts = undoChange?.kind === 'analysis' && undoChange.facts
  const changedSinceFacts = !readingMatches || !!restore || !!relationDrafts.length || !!identityDraft || !!roleDraft || hasReasons || !!outlineDraft
  const previewRevision = !!chapterId && open && !loading && !oldAnalysis && !receipt && !identityDraft && readingTextChanged && !!(restore ?? base)?.understanding
  const revision = useRevisionPreview(chapterId, previewRevision ? identityBasis : undefined)
  const historyReading = localChange ? comparedReading : revision?.reading ?? reading
  const currentReadingForReview = identityDraft?.impact.understanding ?? revision?.reading ?? reviewReading
  const factReceipt = reading && progress?.raw === rawText && progress?.rows === classifications ? progress.facts : undefined
  const checks = useMemo(() => reviewIndex(currentReadingForReview ?? {}, comparedIdentities, classifications,
    new Map(explanations.filter(note => note.source_version === rawVersion && note.policy_version === SOURCE_POLICY_VERSION)
      .map(note => [note.id, note.text])), rawText, factReceipt),
    [rawText, factReceipt, currentReadingForReview, comparedIdentities, classifications, explanations, rawVersion])
  const sourceChanged = !!outlineDraft || !!relationDrafts.length || !!roleDraft || rawChanged || !!identityDraft || !!receipt || identitiesChanged || classificationsChanged
    || JSON.stringify(explanations) !== JSON.stringify(savedExplanations)
  const currentStory = () => scriptBasis({
    raw_text: rawText, source_explanations: explanations, source_identities: comparedIdentities,
    source_classifications: classifications, manual_decisions: comparedDecisions, understanding: reading,
  })
  function setScript(next?: ScriptDraft) {
    if (!next) setScriptStart(undefined)
    else if (!script) setScriptStart(currentStory())
    setScriptDraft(next)
  }
  const savedStory = useMemo(() => scriptStart && base ? scriptBasis(base) : undefined, [scriptStart, base])
  const latestStory = creating && scriptStart ? currentStory() : savedStory
  const storyChanged = useMemo(() => scriptStart && latestStory && JSON.stringify(scriptStart) !== JSON.stringify(latestStory),
    [scriptStart, latestStory])
  // 无剧本的记录也要完整呈现，不可回退到当前正式稿。恢复只提交记录编号。
  const adoptedScript = (restore ?? base)?.structured_script
  const scriptChapter = creating ? {
    raw_text: rawText, source_identities: comparedIdentities, source_classifications: classifications, understanding: reading,
  } : base && {
    ...base, source_identities: comparedIdentities, source_classifications: restore ? classifications : base.source_classifications,
    understanding: receipt ? reading : comparedReading,
  }
  const guidanceRows = guidance ?? (restore ?? base)?.script_guidance ?? []
  const rewriteBasis = JSON.stringify([base?.basis_version, analysisSource, guidanceRows, comparedDecisions,
    identityDraft, roleDraft, relationDrafts, [...unsubmitted], script ?? adoptedScript])
  const staleScript = !scriptTask || scriptTask.taskId !== scriptResult?.id || scriptTask.basis !== rewriteBasis
  // 定向入口只定位一次，避免后续编辑时夺走焦点。目标删除后不按场序或同文寻找替代。
  const locatedTask = useRef<string>()
  useEffect(() => {
    if (!sourceTask || scriptResult?.id !== sourceTask || locatedTask.current === sourceTask || loading || !drawerBody) return
    const rewrite = rewriteReport?.taskId === sourceTask ? rewriteReport : undefined
    const target = rewrite ? 'script-' + (rewrite.request.insertion?.scene_id ?? rewrite.request.targets[0]?.scene.items[0]?.id)
      : scriptWaits.length ? 'wait-0' : 'candidate-' + scriptCandidate?.scenes[0]?.id
    const frame = requestAnimationFrame(() => {
      const node = document.getElementById(target)
      locatedTask.current = sourceTask
      if (node && drawerBody.contains(node)) node.focus()
      else setSourceTaskError(uiText('剧本任务目标已失效，请返回章节列表'))
    })
    return () => cancelAnimationFrame(frame)
  }, [sourceTask, scriptResult, loading, drawerBody, rewriteReport, scriptWaits, scriptCandidate, uiText])
  const reviewReport = rewriteReport && { ...rewriteReport,
    start: scriptTask?.taskId === rewriteReport.taskId && (script ?? adoptedScript)
      ? { draft: (script ?? adoptedScript)!, basis: scriptTask.basis } : undefined }
  const closeRewrite = (next?: RewriteReport) => {
    setRewriteReport(next)
    if (!next) { setScriptTask(undefined); setScriptResult(undefined) }
  }
  const remaining = [guidance && uiText('剧本生成建议'), script && uiText('剧本'), chapterTitle.trim() !== savedTitle && uiText('标题'), condensedText !== savedCondensedText && uiText('精简稿')].filter(Boolean)
  const hasUnsavedChanges = !!chapterNumber || hasIdea || sourceChanged || !!(draftReading && analysisId) || !!restore || !!pending || remaining.length > 0
  const semantic: SemanticControl = {
    report: semanticReport,
    submit: restore || !base || !ownership.editable || actionsLoading || analysisBusy || conflict || rawText !== base.raw_text ||
      (base.structured_script && base.structured_script.source_text !== rawText) ? undefined
      : review => void startAnalysis({ scope: 'script', semantic: review, spans: review.mode === 'full'
        ? [{ start: 0, end: Array.from(rawText).length }] : review.items.flatMap(row => row.spans) }),
  }
  // 处理意见按报告内的问题序号关联，只需本机保护，不能单独触发正式保存。
  const review = useMemo(() => consistencyResult
    ? { taskId: reportId, basis: checkBasis, report: consistencyResult, decisions, intent } : undefined, [reportId, checkBasis, consistencyResult, decisions, intent])
  const classificationTask = creating || hasUnsavedChanges
    ? draftReading?.classificationTask && draftReading.completed
    : settledAnalysis?.options.scope === 'classification' && settledAnalysis.formal && !settledAnalysis.error && lastFormalAnalysis
  const needsDraft = !!projectChoices.length || !!scriptTask || hasReasons || !!unverifiedSimplify || !!Object.keys(receipts.requests ?? {}).length || !!analysisSuggestion
    || !!conflict || hasUnsavedChanges || !!review || !!receipts.check || !!receipts.simplify?.pending
  useLayoutEffect(() => {
    if (leaving || loading || loadError || !open || !canWrite()) return
    try {
      if (needsDraft) {
        writeWorkDraft(draftKey, { projectChoices, scriptTask, guidance, script, scriptStart, reasons: [...unsubmitted], unverifiedSimplify, understanding, pane, selection: selectedRaw?.span, review, receipts, ...(creating ? { chapterNumber, area, idea, fromIdea, ideaWork } : {}), roleDraft, identityDraft, relationDrafts, outlineDraft, outlineBasis: outlineDraft && outlineBasis, draftReading, analysisId, outlineStart: analysisId ? outlineStart : undefined, analysisSuggestion, base, pending, restore, title: chapterTitle, raw: rawText, condensed: condensedText, notes: explanations, identities, classifications })
      } else if (stored.current) {
        removeWorkDraft(draftKey)
      }
      stored.current = needsDraft
      setProtectedLocally(needsDraft)
      setStorageError("")
    } catch (error) {
      setProtectedLocally(false)
      const reason = error instanceof DOMException && error.name === 'QuotaExceededError'
        ? uiText("浏览器空间不足。") : uiText("浏览器暂存不可用。")
      setStorageError(needsDraft ? reason + (readChapterDraft(draftKey) ? uiText("上一份暂存仍可恢复。") : "")
        : uiText("未能清除浏览器暂存"))
    }
  }, [area, scriptTask, guidance, script, scriptStart, projectChoices, leaving, uiText, unsubmitted, unverifiedSimplify, selectedRaw, review, receipts, creating, idea, fromIdea, ideaWork, understanding, pane, canWrite, chapterId, draftKey, roleDraft, identityDraft, relationDrafts, outlineDraft, outlineBasis, draftReading, analysisId, outlineStart, analysisSuggestion, base, pending, restore, open, loading, loadError, needsDraft, chapterNumber, chapterTitle, rawText, condensedText, explanations, identities, classifications])
  useLayoutEffect(() => {
    ownership.handoff.current = async () => needsDraft && !protectedLocally ? 'failed' : 'ready'
  }, [ownership.handoff, needsDraft, protectedLocally])
  const impact = rawChanged && !!canvasCount
    ? uiText("修改章节原文不会更新本章已有的 {{count}} 张画布。", { count: canvasCount })
    : undefined
  useEffect(() => { setConfirmRaw(undefined) }, [rawText])

  const acceptBaseline = (data: ChapterRead, keepInput: boolean) => {
    setBase(data)
    setSavedTitle(data.title)
    setSavedRawText(data.raw_text ?? '')
    setSavedCondensedText(data.condensed_text ?? '')
    setSavedIdentities(data.source_identities ?? [])
    setSavedClassifications(data.source_classifications ?? [])
    setSavedExplanations(data.source_explanations ?? [])
    // 指代和解释会由服务端规范化。未续写时同步回执，避免重开后把正式判断当作本地改稿。
    if (!keepInput) {
      setExplanations(data.source_explanations ?? [])
      setIdentities(data.source_identities ?? [])
    }
    setClassifications(rows => keepInput ? reconcileClassifications(rows, data) : data.source_classifications ?? [])
  }

  const localScope = chapterId && [restore ? uiText('历史记录') + ' #' + restore.id : undefined, ...remaining, sourceChanged && uiText('原文与理解')]
    .filter(Boolean).join(currentLanguage() === 'en-US' ? ', ' : '、')
  const saveStatus = saving ? uiText(creating ? '创建中' : '保存中')
    : pending && !pending.rejected ? uiText('提交结果待核实')
    : saveError || pending?.rejected ? uiText(creating ? '创建失败' : '保存失败')
    : creating || hasUnsavedChanges || base?.understanding_unsaved ? uiText('未保存') : uiText('已保存')
  const [stopForCreation, setStopForCreation] = useState<{ taskId: string; input: string }>()
  // 取消请求并非终态。仅在原任务确认取消且稿件未再变化时延续用户的创建操作。
  useEffect(() => {
    if (!stopForCreation) return
    if (!open || !canWrite() || stopForCreation.input !== input || actionsLoading) {
      setStopForCreation(undefined)
      return
    }
    if (analysisBusy) return
    setStopForCreation(undefined)
    if (analysis.settledTask?.taskId !== stopForCreation.taskId || analysis.settledTask.status !== 'cancelled') return
    if (ideaWarning || script) setConfirmCreation(true)
    else void createChapter(true)
  }, [stopForCreation, open, canWrite, input, actionsLoading, analysisBusy, analysis.settledTask, ideaWarning, script, createChapter])

  const createLabel = uiText(pending && !saving ? "核实创建结果" : area === 'script' ? '完成创建' : "创建并继续")
  const scriptVersion = creating ? receipt?.task_id : base?.basis_version
  const changedDraftBasis = creating && script?.conversion && script.conversion.basis_version !== receipt?.task_id
  const incompleteScript = script && (changedDraftBasis || !rawText.trim() || !script.scenes.length ||
    script.scenes.some(scene => !scene.items.length || scene.items.some(item => !item.text.trim())))
  const saveDisabled = analysisBusy || actionsLoading || (!!conflict && !pending) || (!hasUnsavedChanges && !base?.understanding_unsaved)
  const saveLabel = uiText(pending && !saving ? "核实保存结果" : "保存")
  const [sourcePlan, setSourcePlan] = useState<{ plan: DeletionPreview; finish: (settings?: string[]) => void }>()
  const [settings, setSettings] = useState<string[]>([])
  useEffect(() => {
    if (!ownership.editable || !open) sourcePlan?.finish()
  }, [ownership.editable, open, sourcePlan])
  const changes = {
    ...identityBasis,
    outline_edit: outlineEdit,
    identity_changes: identityDraft && [identityDraft.change],
    relation_decisions: relationDrafts.length ? relationDrafts : undefined,
  }
  /** 所有视图共用变更判断；离开确认会展示同一影响说明，保存不会更新已有画布。 */
  const handleSave = async (confirmed = false, scope?: 'story' | 'script' | 'joint' | 'identities', afterSave?: () => void, onReceipt?: (saved: ChapterRead) => void): Promise<boolean> => {
    const sourceOnly = scope === 'story'
    const scriptOnly = scope === 'script' || scope === 'identities'
    if (!canWrite() || !chapterId || actionsLoading || canvasCount === undefined) return false
    if (analysisBusy || (conflict && !pending) || !base) return false
    if (scope === 'identities' && (hasUnsavedChanges || base.understanding_unsaved || pending)) return false
    if (!pending && scope !== 'identities' && !hasUnsavedChanges && !base.understanding_unsaved) return true
    if (!pending && !scriptOnly && !sourceOnly && !chapterTitle.trim()) { setSaveError(uiText("请输入章节名称")); return false }
    if (!sourceOnly && !pending && script && !(scriptOnly ? savedRawText : rawText).trim()) {
      setSaveError(uiText('请先正式保存章节原文或故事设定，再保存剧本。'))
      return false
    }
    if (!sourceOnly && !pending && script) {
      if (restore) {
        setSaveError(uiText('请先单独保存原文，再确认剧本依据。'))
        return false
      }
      if (script.removals?.some(row => !row.intentional)) {
        setSaveError(uiText('请先核对删场缺口，再保存剧本。'))
        return false
      }
      if (!script.scenes.length) {
        setSaveError(uiText('请至少添加一场，再保存剧本。'))
        return false
      }
      if (script.objects?.some(row => !row.name.trim()) || script.scenes.some(scene =>
        scene.participants?.some(row => !row.name.trim() || !(row.identity_id || row.object_id)))) {
        setSaveError(uiText('请补齐对象名称和参与者的称呼与关联。'))
        return false
      }
      const empty = script.scenes.findIndex(scene => !scene.items.length || scene.items.some(item => !item.text.trim()))
      if (empty >= 0) {
        setSaveError(uiText('第 {{count}} 场', { count: empty + 1 }) + ' · ' + uiText('请补齐或移除空场。每场需要有效内容。'))
        return false
      }
    }
    if (!pending && !scope && script && (sourceChanged || base.understanding_unsaved)) {
      setSaveError('')
      setJointInput({ input, afterSave })
      return false
    }
    setJointInput(undefined)
    if (!pending && !scriptOnly && impact && !confirmed) { setConfirmRaw({ raw: rawText, sourceOnly, afterSave }); return false }
    setSaving(true); setSaveError('')
    try {
      if (pending) {
        const { data } = await StudioChaptersService.chapterSaveReceipt({ chapterId, requestId: pending.requestId })
        if (!canWrite()) return false
        if (data) {
          const latest = await readLatest(chapterId)
          if (!canWrite()) return false
          setPending(undefined)
          clearSubmittedScript(pending)
          if (pending.scriptOnly) {
            setBase(data)
            if (latest.basis_version !== data.basis_version) setConflict(latest)
            message.success(uiText(pending.confirmingIdentities ? '剧本身份已确认' : '剧本已保存，其他修改仍留在本机。'))
            return false
          }
          setRestore(undefined)
          setDraftReading(undefined)
          setAnalysisId(undefined)
          setOldAnalysis(undefined)
          setUndoChange(undefined)
          setRoleDraft(undefined)
          setRelationDrafts([])
          setOutlineDraft(undefined)
          acceptBaseline(data, currentText.current !== pending.input)
          setProjectChoices(rows => rows.filter(row => row.pending))
          if (identityDraft) {
            setIdentityDraft(undefined)
            setIdentities(data.source_identities ?? [])
          }
          message.success(uiText("上次提交已保存，后续输入仍保留在编辑器中。"))
          onSaved?.({ title: latest.title, rawText: historyOpen ? undefined : latest.raw_text ?? '', condensedText: latest.condensed_text ?? '' })
          if (latest.basis_version !== data.basis_version) {
            setConflict(latest)
            return false
          }
          return !pending.sourceOnly && currentText.current === pending.input
        }
        // 核实只读回执，未找到时由作者决定是否重新保存。
        setPending(undefined)
        setSaveError(uiText("未查到保存回执，请重新保存。"))
        return false
      }
      const request = { input, sourceOnly, scriptOnly, confirmingIdentities: scope === 'identities', requestId: crypto.randomUUID() }
      const requestBody: ChapterSave = {
        request_id: request.requestId,
        expected_basis_version: base.basis_version,
        structured_script: sourceOnly ? undefined : script,
        confirm_script_identities: scope === 'identities' ? base.structured_script?.identity_basis?.assignments.map(row => row.key) : undefined,
        confirm_script_basis: scope === 'joint' || undefined,
        ...(!scriptOnly && {
          ...identityBasis,
          script_guidance: sourceOnly ? undefined : guidance,
          outline_edit: outlineEdit,
          identity_changes: identityDraft && [identityDraft.change],
          relation_decisions: relationDrafts.length ? relationDrafts : undefined,
          ...(!sourceOnly && (restore || chapterTitle.trim() !== savedTitle) ? { title: chapterTitle.trim() } : {}),
          ...(!sourceOnly && (restore || condensedText !== savedCondensedText) ? { condensed_text: condensedText } : {}),
        }),
      }
      if (!scriptOnly && (Object.values(changes).some(value => value !== undefined && value !== null) || base.understanding_unsaved)) {
        const { data } = await StudioChaptersService.chapterSourcePreview({ chapterId, requestBody })
        if (!data || !canWrite()) return false
        if (data.items.length) {
          setSettings([])
          const selected = await new Promise<string[] | undefined>(finish => setSourcePlan({ plan: data, finish }))
          setSourcePlan(undefined)
          if (!selected || !canWrite()) return false
          requestBody.source_choice = { token: data.token, settings: selected }
        }
      }
      flushSync(() => setPending(request))
      const saved = await StudioChaptersService.updateChapterApiV1StudioChaptersChapterIdPatch({ chapterId, requestBody })
      if (!canWrite()) return false
      const result = saved.data
      if (!result) throw new Error(uiText("未收到保存回执"))
      if (result.draft_instance_id !== base.draft_instance_id) return false
      const continued = currentText.current !== input
      if (scriptOnly) {
        // 正式故事层未变，不能用回执重置本机未提交的理解、原文或建议。
        setBase(result)
        setPending(undefined)
        clearSubmittedScript(request)
        message.success(uiText(scope === 'identities' ? '剧本身份已确认' : '剧本已保存，其他修改仍留在本机。'))
        return false
      }
      flushSync(() => {
        if (!sourceOnly) setChapterTitle(value => value === chapterTitle ? value.trim() : value)
        // 保存期间允许续写，但角色与确认操作已锁定，回执覆盖整份已提交决定。
        setRoleDraft(undefined)
        setRelationDrafts([])
        setOutlineDraft(undefined)
        clearSubmittedScript(request)
        acceptBaseline(result, continued)
        if (!onReceipt) setProjectChoices(rows => rows.filter(row => row.pending))
        setUndoChange(undefined)
        setAnalysisId(undefined)
        setDraftReading(undefined)
        setOldAnalysis(undefined)
        setRestore(undefined)
        setPending(undefined)
        if (identityDraft) {
          setIdentities(saved.data?.source_identities ?? [])
          setIdentityDraft(undefined)
        }
        setConfirmRaw(undefined); setSaving(false)
        if (rawChanged && canvasCount > 0) setNeedsReview(true)
      })
      if (continued) return false
      onSaved?.({ title: result.title, rawText: historyOpen ? undefined : result.raw_text, condensedText: result.condensed_text })
      if (sourceOnly) {
        message.success(uiText("原文与理解已保存，{{remaining}}未保存", { remaining: remaining.join(currentLanguage() === 'en-US' ? ', ' : '、') }))
        return false
      }
      if (onReceipt) onReceipt(result)
      else message.success(uiText("章节已保存"))
      afterSave?.()
      return true
    } catch (cause) {
      if (pending) {
        setSaveError(uiText("保存结果未知"))
        return false
      }
      const rejected = cause instanceof ApiError && cause.status < 500 && cause.status !== 408
      setSaveError(rejected ? apiErrorMessage(cause) : uiText("保存结果未知"))
      if (rejected) setPending(request => request && { ...request, rejected: true })
      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
          if (data && data.project_id === projectId && canWrite()) setConflict(data)
        } catch (error) { setSaveError(apiErrorMessage(error)) }
      }
      return false
    }
    finally { setSaving(false) }
  }
  // 仅在用户核对后采用新基线。正文按整份选择，不自动合并段落。
  const [checkingConflict, setCheckingConflict] = useState(false)
  const resolveConflict = async (reviewed: ChapterRead, keep: boolean, discardAdjustment = false) => {
    if (!canWrite() || !chapterId || checkingConflict) return
    // 对照期间可能再次改稿，不能用过时的选择清理本机决定。
    setCheckingConflict(true)
    let latest: ChapterRead
    try {
      latest = await readLatest(chapterId)
      if (!canWrite() || currentText.current !== input) return
      // 对端已改回完整原依据时，可以继续本机编辑。丢弃输入仍须核对最新内容。
      const unchanged = keep && !discardAdjustment && latest.basis_version === base?.basis_version
      if (!unchanged && latest.basis_version !== reviewed.basis_version) {
        setConflict(latest)
        setSaveError(uiText("正式章节已更新，请先核对差异。"))
        return
      }
    } catch (cause) {
      setSaveError(apiErrorMessage(cause))
      return
    } finally {
      setCheckingConflict(false)
    }
    // 仅表述变化时，按已核对的最新依据提交本机改过的字段。出处或建议变化仍交给服务端拒绝。
    const nextOutline: AutomaticReading['outline'] = latest.understanding?.outline
    if (keep && !restore && !receipt && outlineDraft && outlineBasis && nextOutline) {
      const sources = ({ items, ...outline }: NonNullable<AutomaticReading['outline']>) =>
        JSON.stringify([{ ...outline, summary: undefined, manual: undefined },
          ...items?.map(item => ({ ...item, text: undefined, manual: undefined })) ?? []])
      if (sources(outlineBasis) === sources(nextOutline)) {
        setOutlineBasis(nextOutline)
        setOutlineDraft({
          ...(outlineDraft.summary === outlineBasis.summary && !!outlineDraft.proposal === !!outlineBasis.proposal
            ? nextOutline : outlineDraft),
          items: outlineDraft.items?.map((item, i) => item.text === outlineBasis.items?.[i].text
            && !!item.proposal === !!outlineBasis.items?.[i].proposal ? nextOutline.items![i] : item),
        })
      }
    }
    if (discardAdjustment) {
      setRelationDrafts([])
      setRoleDraft(undefined)
      setIdentityDraft(undefined)
      setAdjustmentSource(undefined)
    }
    if (!keep) {
      if (!await stopDraftAnalysis() || !canWrite()) return
      setDecisions({}); setIntent({})
      setProjectChoices(rows => rows.filter(row => row.pending))
      setScript(undefined)
      setGuidance(undefined)
      setRelationDrafts([])
      setIdentityDraft(undefined)
      setRestore(undefined)
      setOutlineDraft(undefined)
      setDraftReading(undefined)
      setAnalysisId(undefined)
      setOldAnalysis(undefined)
    }
    if (!keep || !restore && chapterTitle === base?.title) setChapterTitle(latest.title)
    if (!keep || !restore && rawText === base?.raw_text) setRawText(latest.raw_text ?? '')
    if (!keep || !restore && condensedText === base?.condensed_text) setCondensedText(latest.condensed_text ?? '')
    if (!keep || !restore && JSON.stringify(explanations) === JSON.stringify(base?.source_explanations ?? [])) {
      setExplanations(latest.source_explanations ?? [])
    }
    if (!keep || !restore && sameClassifications(classifications, base?.source_classifications ?? [])) {
      setClassifications(latest.source_classifications ?? [])
    }
    if (!keep || !restore && JSON.stringify(identities) === JSON.stringify(base?.source_identities ?? [])) {
      setIdentities(latest.source_identities ?? [])
    }
    if (!keep) setRoleDraft(undefined)
    acceptBaseline(latest, keep)
    setCanvasCount(latest.canvas_count ?? 0)
    setUndoChange(undefined)
    setPending(undefined)
    setConflict(undefined)
    setSaveError('')
  }
  const guard = useWorkspaceDraft({ name: uiText(creating ? '新建章节' : '章节编辑'), dirty: ownership.editable && open && !loadError && !leaving && (hasReasons || reviewExit || !!conflict || (needsDraft && !protectedLocally)),
    exitLabels: {
      title: uiText("有未保存的修改"), cancel: uiText("取消，继续编辑"), confirm: uiText("放弃修改并继续"),
      description: (conflict ? uiText("正式章节已更新，请先核对差异。") : "") +
        uiText("放弃将清除本稿的输入和本机暂存，不影响其他草稿或正式章节。"),
    },
    keep: protectedLocally ? () => flushSync(() => setLeaving(true)) : undefined,
    busy: ownership.editable && (actionsLoading || submittingAnalysis) && !loading && !loadError,
    saveBlockedReason: hasReasons ? uiText('决定理由尚未采用，请先采用或清空。') : analysisBusy ? uiText("分析结束或取消生效后可保存") : undefined,
    saveWarning: creating && script
      ? [ideaWarning, uiText('确认后将原文、有效理解和当前剧本一并保存并采用。')].filter(Boolean).join(' ')
      : ideaWarning ?? impact, save: async () => {
      const saved = await (creating ? createChapter(false) : handleSave(true))
      // 先解除主动放弃触发的确认，否则随后的路由退出会再次拦截。
      if (saved && reviewExit) flushSync(() => setReviewExit(false))
      return saved
    }, discard: async () => {
      if (!canWrite()) return
      // 正式章节的独立分析仍应继续。草稿任务须先确认停止请求再清除本地回执。
      if (!await stopDraftAnalysis()) {
        throw new Error('取消原文分析失败')
      }
      if (!canWrite()) return
      // 先确认清理成功。此后禁止晚到的回执或未采用的候选重新写回。
      if (stored.current) {
        try {
          removeWorkDraft(draftKey)
        } catch (error) {
          message.error(uiText("未能清除浏览器暂存"))
          throw error
        }
      }
      if (creating) {
        // 放弃完成后只保留定位状态。存储不可用时也不能把已清除的稿件重新写回。
        try { writeWorkDraft(prefix + 'closed:' + draftId, { state: 'discarded' }) }
        catch { message.warning(uiText("未能记录本机放弃状态")) }
      }
      flushSync(() => setLeaving(true))
    } })
  useEffect(() => {
    const position = scriptPosition.current
    if (!position || !drawerBody || loading || area !== 'script' || !base) return
    const frame = requestAnimationFrame(() => {
      scriptPosition.current = undefined
      drawerBody.scrollTop = position.top
      const cursor = position.readingScene === undefined ? position.cursor : undefined
      const id = position.readingScene ? 'reading-' + position.readingScene : cursor?.id
      if (!id) return
      const field = document.getElementById(id)
      if (!field || !drawerBody.contains(field)) {
        message.warning(uiText('原位置已变化，请在剧本中重新选择。'))
        return
      }
      field.focus({ preventScroll: true })
      if (cursor && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) field.setSelectionRange(cursor.start, cursor.end)
    })
    return () => cancelAnimationFrame(frame)
  }, [drawerBody, loading, area, base, uiText])

  const handleRequestClose = () => guard(onClose)
  const requestDiscard = () => {
    flushSync(() => setReviewExit(true))
    guard(onClose, () => setReviewExit(false))
  }
  const showRawConfirmation = confirmRaw?.raw === rawText && !!impact
  useEffect(() => {
    if (saveError || jointInput) saveFeedback.current?.scrollIntoView({ block: 'nearest' })
  }, [saveError, jointInput])
  useEffect(() => {
    if (showRawConfirmation) saveFeedback.current?.scrollIntoView({ block: 'nearest' })
  }, [showRawConfirmation])

  const restoreDraft = async (selectedRecord: ChapterRecord) => {
    if (!chapterId || !canWrite() || conflict || actionsLoading) return
    setSaving(true)
    let record: ChapterRecord
    try {
      // 比较只需读取。恢复整条记录须另核操作资格，返回后再核实本窗口仍可写。
      const { data } = await StudioChaptersService.chapterHistoryDraft({ chapterId, projectId, recordId: selectedRecord.id })
      if (!canWrite() || !data) return
      record = data
    } catch (error) {
      if (canWrite()) setSaveError(apiErrorMessage(error))
      return
    } finally {
      if (mounted.current) setSaving(false)
    }
    setDecisions({})
    setIntent({})
    setRepairPreview(undefined)
    setRejectedRepair(undefined)
    // 同文历史记录也属于新的人工选择，只保留在途任务身份供查回执和取消。
    setDraftReading(draftReading && analysisId ? { id: draftReading.id } : undefined)
    setIdentityDraft(undefined)
    setUndoChange(undefined)
    setOutlineDraft(undefined)
    setGuidance(undefined)
    setScript(undefined)
    setOnce('')
    setPreviousOnce('')
    setRewriteReport(undefined)
    setScriptTask(undefined)
    setSemanticReport(undefined)
    setPreparing(false)
    setScriptCandidate(undefined)
    setDeferredScript(undefined)
    setScriptWaits([])
    setScriptRepairs([])
    setRestore(record)
    setChapterTitle(record.title)
    setRawText(record.raw_text)
    setCondensedText(record.condensed_text)
    setSimplifyResult(record.condensed_text ? {} : undefined)
    setRelationDrafts([])
    setExplanations(record.source_explanations)
    setClassifications(record.understanding?.classifications ?? [])
    setRoleDraft(undefined)
    setIdentities(record.understanding?.identities ?? [])
    setSelectingFor(undefined)
    setEditingExplanation(undefined)
    setExpandedExplanation(undefined)
    setRawSelection(undefined)
    setConfirmRaw(undefined)
    setSaveError('')
    switchPane('body')
    setHistoryOpen(false)
  }

  const restoreResultFocus = (trigger: HTMLButtonElement | null) => {
    if (focusSourceAfterReplace.current) {
      focusSourceAfterReplace.current = false
      rawInput.current?.focus()
      return
    }
    const target = trigger?.disabled ? drawerBody?.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>(`button[aria-label="${uiText("返回")}"]`) : trigger
    target?.focus({ preventScroll: true })
  }

  return (
    <>
      {sourcePlan && ownership.editable && <Modal open zIndex={2400} title={uiText('改稿影响')}
        okText={uiText('确认保存章节')} onCancel={() => sourcePlan.finish()} onOk={() => sourcePlan.finish(settings)}>
        <SourceChoices plan={sourcePlan.plan} settings={settings} setSettings={setSettings} busy={false} />
      </Modal>}
      <Modal open={!!reviewAnalysis} title={uiText('核对建议与人工决定')} zIndex={2200}
        cancelText={uiText('返回编辑')} okText={uiText('保留人工决定并分析')}
        onCancel={() => setReviewAnalysis(undefined)}
        onOk={() => {
          if (!reviewAnalysis) return
          setReviewAnalysis(undefined)
          void startAnalysis(reviewAnalysis)
        }}>
        <p>{uiText('建议只用于查证，不能覆盖人工决定。若有冲突，请返回修改建议或决定。继续分析可能产生费用。')}</p>
        <div style={{ maxHeight: '45dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
          <strong>{chapterTitle} · {reviewAnalysis?.fact_target ? <>
            {uiText(factModes[reviewAnalysis.fact_target.mode])}
            {reviewAnalysis.fact_target.span && ` · ${reviewAnalysis.fact_target.span.start + 1}–${reviewAnalysis.fact_target.span.end}`}
            {reviewAnalysis.fact_target.identity_id && [...identities, ...(reading?.identity_reading?.identities ?? [])]
              .filter(row => row.id === reviewAnalysis.fact_target?.identity_id)
              .map(row => ` · ${row.name} · ${row.start + 1}–${row.end}`)}
          </> : reviewAnalysis?.spans?.length
            ? reviewAnalysis.spans.map(row => `${row.start + 1}–${row.end}`).join('、') : uiText('全章')}</strong>
          <p>{uiText('本次生成建议')} · {analysisSuggestion}</p>
          {identities.map(person => <p key={person.id}>
            {[person.name, ...person.aliases?.map(alias => alias.excerpt) ?? []].join(' · ')}
          </p>)}
          {base?.manual_decisions?.map((decision, index) => <p key={index}>{decision.reason}</p>)}
          {explanations.filter(note => note.kind !== 'normal' && note.source_version === rawVersion
            && note.policy_version === SOURCE_POLICY_VERSION).map(note => <p key={note.id}>{note.excerpt} · {note.text}</p>)}
          {classifications.filter(row => !row.id.startsWith('auto-') || row.exclude?.length).map(row =>
            <p key={row.id}>{row.excerpt} · {uiText(row.category)}
              {!!row.exclude?.length && <> · {uiText('排除用途')} · {row.exclude.map(item => uiText(item)).join('、')}</>}
            </p>)}
        </div>
      </Modal>
      <ResourceEditorFrame id={drawerId} open={open} drawer className={area === 'script' ? 'chapter-editor-drawer chapter-script-active' : 'chapter-editor-drawer'} onBodyReady={setDrawerBody}
        title={creating ? uiText("新建章节") : savedTitle ? uiText("编辑章节 · {{savedTitle}}", { savedTitle }) : uiText("编辑章节")}
        titleExtra={!!canvasCount && <span className="chapter-editor-title-note">{uiText("修改原文不会同步已有画布")}</span>}
        backLabel={uiText("返回")} onClose={checkOpen ? () => setCheckOpen(false) : simplifyOpen ? () => setSimplifyOpen(false) : historyOpen ? () => { if (!saving) setHistoryOpen(false) } : handleRequestClose}
        actions={creating
          ? <Button aria-label={createLabel} type="primary" loading={saving} disabled={analysisBusy || actionsLoading}
            onClick={() => !pending && (ideaWarning || script) && chapterTitle.trim() ? setConfirmCreation(true) : void createChapter(true)}>{createLabel}</Button>
          : <Space wrap>
          <Button ref={historyTrigger} icon={<HistoryOutlined aria-hidden />} disabled={actionsLoading}
            onClick={() => setHistoryOpen(true)}>{uiText("版本历史")}</Button>
          {script && !restore && !pending && savedRawText.trim() && !base?.understanding_unsaved &&
            (sourceChanged || remaining.length > 1) &&
            <Button disabled={analysisBusy || actionsLoading || !!conflict}
              onClick={() => void handleSave(false, 'script')}>{uiText('只保存剧本')}</Button>}
          {!restore && !pending && remaining.length > 0 && (sourceChanged || base?.understanding_unsaved) &&
            <Button disabled={analysisBusy || actionsLoading || !!conflict}
              onClick={() => void handleSave(false, 'story')}>{uiText("只保存原文与理解")}</Button>}
          <Button aria-label={saveLabel} type="primary" icon={<SaveOutlined aria-hidden />} loading={saving}
            disabled={saveDisabled} onClick={() => void handleSave()}>{saveLabel}</Button>
        </Space>}
      >
        {warning && !needsDraft && <Alert type="warning" showIcon message={warning === 'unavailable'
          ? uiText("浏览器暂存不可用。")
          : uiText(creating ? "有新建稿暂存损坏，无法续写。" : "本章暂存损坏，已打开正式内容。")} />}
        {historicalTask && <TaskResultDialog taskId={historicalTask}
          simplification={{ current: rawText, basis: receipts.simplify?.id === historicalTask ? receipts.simplify.source : null }}
          onClose={() => setHistoricalTask(undefined)} />}
        {!checkOpen && sourceTaskError && <Alert type="warning" message={sourceTaskError} />}
        {!ownership.editable && <Alert type="info" showIcon message={ownership.message || uiText(ownership.state === 'unsupported'
          ? "浏览器不支持编辑所有权保护，当前只读" : "当前窗口只读，接管后将重新读取章节内容。")}
          description={heldReasons.map(([id, note]) => <label key={id}>{note.label}
            <Input.TextArea aria-label={uiText('决定理由')} readOnly value={note.reason} />
          </label>)}
          action={!ownership.readOnly && ownership.state !== 'unsupported' && <Button loading={ownership.state === 'waiting'} onClick={ownership.takeEditing}>{uiText("接管编辑")}</Button>} />}
        {/* 保存同一事件的另一项决定会改变原判，旧意见只能查看或清除，不能套用到新证据。 */}
        {ownership.editable && hasReasons && <details>
          <summary>{uiText('未采用的决定理由')}</summary>
          <div style={{ maxHeight: '24vh', overflow: 'auto', overflowWrap: 'anywhere' }}>
            {[...unsubmitted].map(([id, note]) => <div key={id}>
              <strong>{note.label}</strong>
              <p style={{ whiteSpace: 'pre-wrap' }}>{note.reason}</p>
              <Button size="small" disabled={actionsLoading} onClick={() => {
                if (!canWrite()) return
                const next = new Map(unsubmitted)
                next.delete(id)
                updateReasons(next)
              }}>{uiText('清除此理由')}</Button>
            </div>)}
          </div>
        </details>}
        {creating && !hasUnsavedChanges && available.length > 0 && <Space wrap>
          {available.filter(item => item.key !== draftKey).map(({ key, name }, index) =>
            <Button key={key} disabled={actionsLoading} onClick={() => {
              if (!canResumeDraft(key)) { message.warning(uiText("暂存已不可用")); return }
              setDraftKey(key)
            }}>{uiText("续写 · {{name}}", { name: name || String(index + 1) })}</Button>)}
        </Space>}
        {conflict && <Alert type="warning" showIcon message={uiText("正式章节已更新")} description={<>
          <strong>{uiText("他处已更新 · 待核对")}</strong>
          <p>{uiText("保留本地修改时，改过的字段采用本地内容，未改的字段使用最新内容。核对后仍需保存。")}</p>
          <details style={{ maxHeight: '25vh', overflow: 'auto', overflowWrap: 'anywhere' }}>
            <summary>{uiText("查看差异")}</summary>
            {([
              [uiText("章节名称"), chapterTitle, conflict.title, base?.title],
              [uiText("章节原文"), rawText, conflict.raw_text, base?.raw_text],
              [uiText('剧本'), script ?? adoptedScript, conflict.structured_script, base?.structured_script],
              [uiText("精简内容"), condensedText, conflict.condensed_text, base?.condensed_text],
              [uiText("补充解释"), explanations, conflict.source_explanations ?? [], base?.source_explanations ?? []],
              [uiText("故事身份"), comparedIdentities, conflict.source_identities ?? [], base?.source_identities ?? []],
              [uiText("选段分类"), classifications, conflict.source_classifications ?? [], base?.source_classifications ?? []],
              [uiText("原文理解"), outlineDraft ? { ...comparedReading, outline: outlineDraft } : comparedReading, conflict.understanding, base?.understanding],
              [uiText("人工决定"), comparedDecisions, conflict.manual_decisions, base?.manual_decisions],
            ] as const).map(([name, mine, theirs, original]) => {
              const display = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2)
              if (display(mine) === display(theirs) && display(original) === display(theirs)) return null
              return <div key={name}>
                <TextComparison navigate title={name} beforeLabel={uiText("本地")} afterLabel={uiText("最新")}
                  state={{ before: display(mine), after: display(theirs) }} />
                <details>
                  <summary>{name} · {uiText("原依据")}</summary>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{display(original) || uiText("空值")}</div>
                </details>
              </div>
            })}
          </details>
          <Space wrap>
            <Button disabled={actionsLoading || checkingConflict} onClick={() => resolveConflict(conflict, true)}>{uiText("保留本地修改")}</Button>
            {(localChange || relationDrafts.length > 0) && <Button disabled={actionsLoading || checkingConflict} onClick={() => resolveConflict(conflict, true, true)}>
              {uiText("放弃待保存调整并保留其他修改")}
            </Button>}
            <Button disabled={actionsLoading || checkingConflict} onClick={() => resolveConflict(conflict, false)}>{uiText("放弃本地修改并使用最新内容")}</Button>
          </Space>
        </>} />}
        {loadError && <Alert type="error" showIcon message={loadError} action={<Button onClick={() => setRetry(value => value + 1)}>{uiText("重试")}</Button>} />}
        {!loading && !loadError && <div className="chapter-editor-name-row">
          <label className="chapter-editor-field">{uiText("章节名称")}<Input aria-label={uiText("章节名称")} value={chapterTitle} {...textAccess(rawLocked || simplifyBusy)} onChange={event => setChapterTitle(event.target.value)} /></label>
          {creating && <label className="chapter-editor-field chapter-editor-number">{uiText("章节序号")}
            <Input aria-label={uiText("章节序号")} inputMode="numeric" placeholder={uiText("自动接续")}
              value={chapterNumber} {...textAccess(rawLocked || simplifyBusy || saving || !!pending)}
              onChange={event => setChapterNumber(event.target.value)} />
          </label>}
          {ownership.editable && needsDraft && <Button danger disabled={actionsLoading}
            onClick={requestDiscard}>{uiText("放弃草稿")}</Button>}
          {creating && <>
            <Radio.Group value={fromIdea} disabled={rawLocked || saving} onChange={event => setFromIdea(event.target.value)}>
              <Radio value={true}>{uiText("从创意开始")}</Radio>
              <Radio value={false}>{uiText("已有章节内容")}</Radio>
            </Radio.Group>
            {fromIdea && <label className="chapter-editor-field">{uiText("最初创意")}
              <Input.TextArea aria-label={uiText("最初创意")} autoSize={{ minRows: 2, maxRows: 4 }}
                placeholder={uiText("生成时会提交创意、当前原文和本次建议")}
                value={idea} {...textAccess(rawLocked || saving)} onChange={event => setIdea(event.target.value)} />
            </label>}
            {fromIdea && <IdeaGeneration targetCandidate={targetCandidate} generation={generation} applyDraft={editRaw} idea={idea} draft={rawText} disabled={rawLocked || saving}
              hasDecisions={!!(explanations.length || classifications.length || identities.length || Object.keys(decisions).length)}
              opinions={Object.values(intent).filter(value => value.trim())} />}
          </>}
          {ownership.editable && storageError && <Alert type="warning" showIcon
            message={storageError + (needsDraft ? uiText("浏览器暂存失败，最近输入未受保护。离开前请保存或复制。") : "")}
            action={needsDraft && <Button onClick={async () => {
              try {
                await navigator.clipboard.writeText([chapterTitle, idea, ideaWork.suggestion, rawText, condensedText,
                  ...explanations.map(note => note.text), ...Object.values(intent),
                  ...guidance?.map(row => row.text) ?? [], script?.notes, script?.requirements, ...script?.objects?.map(row => row.name) ?? [],
                  ...script?.scenes.flatMap(scene => [scene.heading, scene.source_number, scene.title, scene.location,
                    scene.interior_exterior, scene.time_of_day, scene.story_time, scene.narrative_form, scene.notes, scene.requirements,
                    ...scene.participants?.flatMap(person => [person.name, person.position]) ?? [],
                    ...scene.items.flatMap(item => [item.text, ...Object.values(item.attributes ?? {})])]) ?? [],
                  outlineDraft?.summary, ...(outlineDraft?.items ?? []).map(item => item.text),
                  ...[...unsubmitted.values(), ...relationDrafts].map(note => note.reason),
                  ...(ideaWork.candidates ?? []).map(item => item.edited ?? item.text)].filter(Boolean).join('\n\n'))
                message.success(uiText("已复制当前文字"))
              } catch { message.warning(uiText("复制失败，可选中正文手动复制")) }
            }}>{uiText("复制当前文字")}</Button>} />}
          {scriptResult?.requests !== undefined && (area === 'script' || preparing) &&
            <span role="status">{uiText('已用请求')} · {scriptResult.requests}</span>}
          {area === 'script' && analysis.task && <span role="status">
            {uiText(analysis.task.cancelRequested ? '正在核实分析停止状态' : '分析中')} {analysis.task.progress}%
          </span>}
          {area === 'script' && analysis.task && <Button disabled={!ownership.editable || analysis.task.cancelRequested}
            onClick={() => void cancelAnalysis()}>{uiText('取消分析')}</Button>}
          {area !== 'script' && <Space wrap className="chapter-editor-tasks" aria-label={uiText("原文工具")} role="group">
            {creating && (consistencyBusy || repairBusy) &&
              <span role="status">{uiText(consistencyBusy ? '请等待原文一致性检查结束或取消后创建' : '请等待修复建议生成结束或取消后创建')}</span>}
            {!analysis.task && !rawText.trim() && <span role="status">{uiText('请先填写章节原文')}</span>}
            {!analysis.task && <Popover trigger="click" title={uiText('分析设置')} content={
              <div style={{ width: 'min(330px, 80vw)', maxHeight: '55dvh', overflowY: 'auto' }}>
                <strong>{uiText(creating ? '新建稿' : hasUnsavedChanges ? '未保存编辑' : '正式稿')} · {chapterTitle}</strong>
                <p>{uiText('首次分析读取当前全文和有效解释。更新与补查仅替换所选范围内的自动判断。')}</p>
                <p>{uiText('建议仅指导本轮查证，保留人工决定和排除项。冲突请手工核对。')}</p>
                {classificationTask && <>
                  <Button disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!conflict
                    || !!pending || !ownership.editable || !rawText.trim()}
                    onClick={() => submitAnalysis({ scope: 'classification', reviseFrom: classificationTask })}>
                    {uiText('继续内容分类')}
                  </Button>
                  <p>{uiText('沿用原操作的剩余额度。仅补查缺口和受影响的分类，修改建议或全章解释可能需要重读全文。')}</p>
                </>}
                <p>{uiText('以下各项均独立分析，会新增消耗，费用未知。')}</p>
                <Button disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!conflict || !rawText.trim()}
                  onClick={() => submitAnalysis({ scope: 'classification' })}>{uiText('仅内容分类')}</Button>
                <p>{uiText('读取全文并更新自动分类，保留人工分类和已有身份。')}</p>
                <Button disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!conflict || !rawText.trim()}
                  onClick={() => submitAnalysis({ scope: 'identity_reading' })}>{uiText(identityAction)}</Button>
                <p>{uiText('重读获准全文，仅更新核实的自动身份，保留人工决定与分类。')}</p>
                <Button disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!conflict
                  || (!identities.length && !reading?.identity_reading?.identities.some((row: { needs_review?: boolean }) => !row.needs_review))}
                  onClick={() => submitAnalysis({ scope: 'references' })}>{uiText('逐处指代')}</Button>
                <p>{uiText('按已有身份独立分析指代，会新增消耗，费用未知。')}</p>
                <FactScope span={selectedRaw?.span} people={[...identities, ...(reading?.identity_reading?.identities ?? [])]}
                  reading={reading}
                  disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!roleDraft || !!conflict || !!pending
                    || !ownership.editable || !rawText.trim() || !classifications.length}
                  submit={fact_target => submitAnalysis({ scope: 'story_facts', fact_target })} />
                <Button disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!roleDraft
                  || !!conflict || !!pending || !ownership.editable || !rawText.trim()}
                  onClick={() => submitAnalysis({ scope: 'outline' })}>{uiText('生成大纲')}</Button>
                <p>{uiText('仅生成本章大纲。复用已有身份、角色、指代和剧情事实，必要时补查本章原句与有效解释。生成与补查共用本次额度，可能产生费用。建议仅影响本次重点和措辞，不改设定、事实、项目或剧本。')}</p>
                <p>{uiText('当前无法取得本次可用额度。')}</p>
                <p>{uiText('本稿已有记录')} · {uiText('全文身份')} {reading?.identity_reading?.identities.length ?? 0}
                  {' · '}{uiText('事件')} {reading?.events?.length ?? 0}
                  {' · '}{uiText('关系')} {reading?.relations?.length ?? 0}
                  {' · '}{uiText('待辨')} {reading?.fact_waits?.length ?? 0}</p>
                <label>{uiText('本次生成建议')}
                  <Input.TextArea allowClear maxLength={2000} value={analysisSuggestion}
                    aria-label={uiText('本次生成建议')} placeholder={uiText('选填，仅指导本次生成')}
                    onChange={e => setAnalysisSuggestion(e.target.value)} />
                </label>
                {explanations.filter(note => note.kind !== 'normal').map(note => <p key={note.id}>
                  {uiText(note.source_version === rawVersion && note.policy_version === SOURCE_POLICY_VERSION
                    ? '有效解释' : '待复核，未采用')} · {note.excerpt} {note.text}
                </p>)}
              </div>
            }><Button>{uiText('分析设置')}</Button></Popover>}
            {reading?.outline && <ChapterOutline reading={reading} identities={identities} locate={locateJudgment}
              draft={outlineDraft} disabled={actionsLoading || !!pending || !!conflict}
              onEdit={next => {
                if (!canWrite()) return
                if (!outlineDraft) setOutlineBasis(reading.outline)
                setOutlineDraft(next)
              }} />}
            {reading && <MentionReader data={reading} people={[...identities, ...(reading.identity_reading?.identities ?? [])]} locate={locateJudgment} />}
            {reading?.identity_reading && <IdentityRoster data={reading} reading={reading.identity_reading} locate={locateJudgment} />}
            <StoryRoles projectId={chapterId ? projectId : undefined} owners={[...identities, ...reading?.identity_reading?.identities ?? []]} raw={rawText}
              groups={(restore ?? base)?.understanding?.story_roles} draft={roleDraft}
              changed={changedAfterAdjustment} restored={!!roleDraft && roleDraft === local?.roleDraft}
              stage={draft => { setAdjustmentSource(draft && analysisSource); setRoleDraft(draft) }}
              disabled={!ownership.editable || actionsLoading || analysisBusy || !!conflict || !!identityDraft || !!pending}
              preview={(role_changes, expected) => previewAdjustment({ role_changes }, expected)} />
            {!analysis.task && settledAnalysis && (settledAnalysis.error || settledAnalysis.parent) && <Space wrap>
              <span role="status">
                {settledAnalysis.parent && <>{settledAnalysis.parent.slice(0, 8)} → </>}
                {settledAnalysis.taskId.slice(0, 8)}
                {settledAnalysis.requests !== undefined && <> · {uiText('新增请求')} {settledAnalysis.requests}</>}
                {settledAnalysis.error && <> · {settledAnalysis.error}</>}
              </span>
              {settledAnalysis.error && <Button loading={submittingAnalysis}
                disabled={actionsLoading || analysisBusy || !!conflict || !!identityDraft || admission.reason !== ''
                  || settledAnalysis.source !== analysisSource || settledAnalysis.version !== base?.basis_version
                  || settledAnalysis.formal !== !hasUnsavedChanges || settledAnalysis.suggestion !== analysisSuggestion}
                onClick={() => void startAnalysis(settledAnalysis.options, settledAnalysis.taskId)}>
                {uiText('按原输入重试')}
              </Button>}
            </Space>}
            {!analysis.task && admission.reason && <Space>
              <span role="status">{uiText(admission.reason)}</span>
              <Button onClick={admission.retry}>{uiText("重试")}</Button>
            </Space>}
            {(analysis.task ? <Space>
              {chapterId && analysis.task.stage === 'awaiting_source_answer' && !analysis.task.cancelRequested
                ? <AnalysisQuestion key={analysis.task.taskId} chapterId={chapterId} taskId={analysis.task.taskId}
                    editable={ownership.editable} canWrite={canWrite} />
                : <span role="status">{uiText(analysis.task.cancelRequested ? '正在核实分析停止状态' : '分析中')} {analysis.task.progress}%</span>}
              <Button disabled={!ownership.editable || analysis.task.cancelRequested} onClick={() => void cancelAnalysis()}>{uiText('取消分析')}</Button>
              {creating && draftReading?.id === draftId && analysis.task.taskId === analysisId &&
                <Button disabled={!!stopForCreation || actionsLoading || !chapterTitle.trim()} onClick={async () => {
                  if (!analysis.task || !canWrite()) return
                  setStopForCreation({ taskId: analysis.task.taskId, input })
                  if (!await cancelAnalysis()) setStopForCreation(undefined)
                }}>{uiText('停止分析并创建')}</Button>}
            </Space> : oldAnalysis ? <Button onClick={() => setShowOldAnalysis(true)}>{uiText('查看旧分析')}</Button>
              : receipt || (restore ?? base)?.understanding?.analyzed ? <Space>
              <span>{uiText((readingTextChanged || (restore ?? base)?.understanding?.needs_update) && !receipt ? '待更新' : '已完成')}</span>
              <span>{uiText('待核对')} {checks.filter(row => row.pending || row.subject.needs_review).length}</span>
              {(receipt || (!restore && base?.understanding_unsaved)) && <span>{uiText('理解尚未保存')}</span>}
              <AnalysisScope raw={rawText} items={classifications} identities={identities}
                  reading={reading ?? {}} selected={selectedRaw?.span}
                  disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!conflict || !!identityDraft || !rawText.trim()} submit={submitAnalysis} />
            </Space> : <Button loading={submittingAnalysis} disabled={actionsLoading || admission.reason !== '' || analysisBusy || !!identityDraft || !!conflict || !rawText.trim()}
              onClick={() => void submitAnalysis()}>{uiText('分析原文')}</Button>)}
            <Space wrap>
              {lastCheckAt !== undefined && <span className="chapter-editor-check-time">
                {uiText("上次检查")} <time dateTime={new Date(lastCheckAt * 1000).toISOString()}>{checkTime().format(lastCheckAt * 1000)}</time>
              </span>}
              {!rawText.trim() && <span>{uiText("请先输入原文")}</span>}
              <Button ref={checkTrigger} icon={<ReloadOutlined aria-hidden />} loading={consistencyBusy}
                disabled={consistencyBusy || (!hasCheckResult && (actionsLoading || !rawText.trim()))}
                onClick={() => {
                  if (!hasCheckResult) { void handleCheckConsistency(); return }
                  // 接管或刷新时，凭据可能先于只读稿件恢复。保留用户打开预览的意图。
                  setShowRepairPreview(!!(repairPreview || rejectedRepair || receipts.repair || receipts.rejection))
                  setCheckOpen(true)
                }}>
                {consistencyBusy ? uiText("检查中") : hasCheckResult ? uiText("检查结果") : uiText("原文一致性检查")}
              </Button>
            </Space>
            {!checkOpen && consistencyTask && <Button danger disabled={!ownership.editable || consistencyTask.cancelRequested} onClick={() => void handleCancelConsistencyTask()}>
              {consistencyTask.cancelRequested ? uiText("正在取消") : uiText("取消检查")}
            </Button>}
            <Button ref={simplifyTrigger} icon={<ThunderboltOutlined aria-hidden />} loading={simplifyBusy}
              disabled={actionsLoading || !!unverifiedSimplify || (!simplifyResult && !rawText.trim())}
              onClick={() => simplifyResult ? setSimplifyOpen(true) : void submitSimplification()}>
              {simplifyBusy ? uiText("精简中") : simplifyResult ? uiText("精简结果") : simplifyCanRunAgain ? uiText("再次发起") : uiText("智能精简")}
            </Button>
            {compareSimplify && <Button onClick={() => setHistoricalTask(compareSimplify)}>{uiText("对照精简任务")}</Button>}
            {!simplifyOpen && simplifyTask && <Button danger disabled={!ownership.editable || simplifyTask.cancelRequested} onClick={() => void handleCancelSimplifyTask()}>
              {simplifyTask.cancelRequested ? uiText("正在取消") : uiText("取消精简")}
            </Button>}
            {!simplifyOpen && unverifiedSimplify && !simplifyBusy && <Button disabled={actionsLoading}
              onClick={() => void submitSimplification(unverifiedSimplify)}>{uiText("核实提交")}</Button>}
          </Space>}
        </div>}
        <div className="chapter-editor-feedback" ref={saveFeedback}>
          {previewRevision && (revision?.reading
            ? <RevisionImpact reading={revision.reading} identities={identities} classifications={classifications} />
            : <span>{uiText(revision ? '预览失败' : '未完成')}</span>)}
          {saveError && <Alert type="error" showIcon message={saveError} />}
          {script && !pending && jointInput?.input === input && <Alert type="warning" showIcon
            message={uiText('一并正式保存并采用剧本？')}
            description={<>
              <p>{[rawChanged && uiText('章节原文'),
                JSON.stringify(explanations) !== JSON.stringify(savedExplanations) && uiText('补充解释'),
                classificationsChanged && uiText('选段分类'),
                (identitiesChanged || identityDraft || roleDraft) && uiText('故事身份'),
                (receipt || base?.understanding_unsaved) && uiText('原文理解'),
                relationDrafts.length > 0 && uiText('人工决定'), outlineDraft && uiText('章节大纲'),
                ...remaining].filter(Boolean).join(' · ')}</p>
              {impact}
              <Space wrap>
                <Button onClick={() => setJointInput(undefined)}>{uiText('暂不一并保存')}</Button>
                <Button type="primary" disabled={analysisBusy || actionsLoading || !!conflict}
                  onClick={() => void handleSave(true, 'joint', jointInput.afterSave)}>{uiText('确认一并保存')}</Button>
              </Space>
            </>} />}
          {showRawConfirmation && <Alert type="warning" showIcon message={impact} action={<Space wrap>
            <Button disabled={saving} onClick={() => setConfirmRaw(undefined)}>{uiText("继续编辑")}</Button>
            <Button disabled={analysisBusy} aria-label={uiText("确认保存原文")} type="primary" loading={saving}
              onClick={() => void handleSave(true, confirmRaw?.sourceOnly ? 'story' : undefined, confirmRaw?.afterSave)}>{uiText("确认保存原文")}</Button>
          </Space>} style={{ marginBottom: 12 }} />}
          {needsReview && <Alert type="warning" message={uiText("原文已保存，已有画布保留创建时的原文。")} action={<Button onClick={() => onReviewCanvases && guard(onReviewCanvases)}>{uiText("查看本章画布")}</Button>} style={{ marginBottom: 12 }} />}
        </div>
        {loading ? (
          <div className="flex justify-center items-center py-10"><Spin /></div>
        ) : !loadError && (
          <>
          <Space wrap className="chapter-editor-modes">
            {creating && <strong>{uiText('创建方式与原文 → 故事理解与核对 → 生成与编辑剧本 → 完成创建')}</strong>}
            <Button aria-pressed={area === 'source'} type={area === 'source' ? 'primary' : 'text'}
              onClick={() => { setUnderstanding(false); switchPane('body') }}>{uiText("编辑原文")}</Button>
            <Button aria-pressed={understanding} type={understanding ? 'primary' : 'text'}
              onClick={() => { setUnderstanding(true); switchPane('explanations') }}>{uiText("故事理解")}</Button>
            {understanding && <SavedSource projectId={projectId} />}
            {understanding && <ChapterImpacts readOnly={!ownership.editable} projectId={projectId} localChapter={needsDraft ? chapterId : undefined} />}
            {understanding && ownership.editable && <ChapterSuggestionDraft draft={changes} chapterId={chapterId} raw={rawText}
              identities={comparedIdentities} automatic={currentReadingForReview?.identity_reading?.identities}
              choices={projectChoices} impact={impact} saved={base} canWrite={canWrite}
              save={!saveDisabled ? async () => {
                let receipt: ChapterRead | undefined
                await handleSave(true, script ? 'story' : undefined, undefined, result => { receipt = result })
                return receipt
              } : undefined}
              disabled={actionsLoading || !!pending || !!conflict}
              change={next => { if (canWrite()) setProjectChoices(next) }} />}
            {understanding && ownership.editable && chapterId && <NewProjectIdentity chapterId={chapterId} projectId={projectId}
              disabled={actionsLoading || !!pending || !!conflict} refresh={async () => {
                const latest = await readLatest(chapterId)
                if (!canWrite()) return
                if (sameAnalysisSource(base, latest)) setBase(latest)
                else setConflict(latest)
              }} />}
            {understanding && ownership.editable && chapterId && <ChapterDeletion canWrite={canWrite} chapterId={chapterId} title={chapterTitle}
              disabled={hasUnsavedChanges || saving || !!pending || analysisBusy || !!conflict}
              done={() => { onSaved?.({}); onClose() }} />}
            {understanding && chapterId && <ChapterProjectDifferences key={chapterId + base?.basis_version} chapterId={chapterId}
              confirmChapter={!pending && !saving && !saveDisabled ? () => void handleSave() : undefined} />}
            <Button id="script-tools" aria-pressed={area === 'script'} type={area === 'script' ? 'primary' : 'text'}
              onClick={() => setArea('script')}>{uiText('剧本')}</Button>
            {area === 'source' && returnIssue && <Button onClick={() => {
              setUnderstanding(true)
              switchPane('explanations')
            }}>{uiText('返回疑问')}</Button>}
            <Button type="link" aria-expanded={showHelp} onClick={() => setShowHelp(value => !value)}>
              {uiText("功能说明")}
            </Button>
            <span role="status">{saveStatus}</span>
            {localScope && <span role="status">
              {protectedLocally ? uiText('本机已暂存') : uiText('可能无法恢复')} · {localScope}
            </span>}
            {understanding && undoFacts && (changedSinceFacts
              ? <span role="status">{uiText('依据或人工决定已有修改，请先核对后再撤销。')}</span>
              : <Space wrap>
                <span>{uiText('撤销本轮剧情事实分析，恢复此前的事件、关系和待查事项。')}</span>
                {Object.entries({ events: '事件', relations: '关系', fact_waits: '待查事项' }).map(([key, label]) =>
                  <span key={key}>{uiText(label)} {base?.understanding?.[key]?.length ?? 0} → {undoFacts.previous?.[key]?.length ?? 0}</span>)}
              </Space>)}
            {understanding && undoChange && <Button disabled={!ownership.editable || !!(undoFacts && changedSinceFacts) || actionsLoading || analysisBusy || !!conflict || !!pending} onClick={async () => {
              if (!canWrite()) return
              if (undoChange.kind === 'classification') {
                // 仅核对并还原本次改动的分类，保留其他条目的新增、删除和手改。
                const previous = new Map(undoChange.before.map(row => [row.id, row]))
                const affected = undoChange.after.filter(row => previous.get(row.id) !== row)
                const ids = new Set(affected.map(row => row.id))
                if (rawText !== undoChange.raw || !sameClassifications(classifications.filter(row => ids.has(row.id)), affected)) {
                  message.warning(uiText('原文或分类已有修改，已保留当前分类。请逐项纠正。'))
                  return
                }
                setClassifications(classifications.map(row => ids.has(row.id) ? previous.get(row.id) ?? row : row))
              } else if (undoChange.kind !== 'references') {
                if (rawText !== undoChange.raw || !sameClassifications(classifications, undoChange.after)) {
                  message.warning(uiText('原文或分类已有修改，已保留当前分类。请逐项纠正。'))
                  return
                }
                if (undoChange.facts) {
                  if (!chapterId || !base || changedSinceFacts) {
                    message.warning(uiText('依据或人工决定已有修改，请先核对后再撤销。'))
                    return
                  }
                  setSaving(true)
                  try {
                    const { data } = await StudioChaptersService.updateChapterApiV1StudioChaptersChapterIdPatch({
                      chapterId, requestBody: { expected_basis_version: base.basis_version,
                        request_id: undoChange.facts.requestId, undo_fact_task_id: undoChange.facts.taskId },
                    })
                    if (!data || !canWrite()) return
                    setBase(data)
                    setProgress(undefined)
                  } catch (cause) {
                    if (cause instanceof ApiError && cause.status === 409) {
                      try {
                        const latest = await readLatest(chapterId)
                        if (canWrite()) setConflict(latest)
                      } catch (error) {
                        message.warning(apiErrorMessage(error))
                        return
                      }
                    }
                    message.warning(apiErrorMessage(cause))
                    return
                  } finally {
                    setSaving(false)
                  }
                }
                setDraftReading(undefined)
                setClassifications(undoChange.before)
              } else {
                const restored = rawText === undoChange.raw && undoReferenceBatch(undoChange.before, undoChange.after, identities)
                if (!restored) {
                  message.warning(uiText('后续修改涉及身份或指向，已保留当前决定。请逐项纠正。'))
                  return
                }
                setIdentities(restored)
              }
              setUndoChange(undefined)
            }}>{uiText(undoChange.kind === 'analysis' ? '撤销分析结果'
              : undoChange.kind === 'classification' ? '撤销批量分类' : '撤销指向调整')}</Button>}
            {understanding && <Checkbox checked={showMarks} onChange={event => setShowMarks(event.target.checked)}>
              {uiText("显示分类标记")}
            </Checkbox>}
          </Space>
          {changedDraftBasis && <Alert type="warning" message={uiText('原文或理解已变化，剧本保留原有内容。请核对起稿依据或先创建章节。')} />}
          {area === 'script' && !restore && base?.structured_script && onReviewCanvases &&
            <ScriptShooting chapter={base} dirty={hasUnsavedChanges || !!base.understanding_unsaved}
              disabled={editingLocked || !!conflict || actionsLoading || analysisBusy || !!pending}
              save={afterSave => void handleSave(false, undefined, afterSave)} canvases={() => onReviewCanvases({ readingScene: readingScene.current, cursor: scriptCursor.current, top: drawerBody?.scrollTop ?? 0 })} />}
          {area === 'script' && base && !restore && <ScriptBasis chapter={base}
            disabled={editingLocked || !!conflict || actionsLoading || hasUnsavedChanges || !!base.understanding_unsaved || analysisBusy}
            story={() => setArea('story')} confirm={() => void handleSave(false, 'identities')} />}
          {area === 'script' && script && !restore && !pending && !sourceChanged && !base?.understanding_unsaved && chapterId &&
            <Button disabled={editingLocked || analysisBusy || actionsLoading || !!conflict}
              onClick={() => void handleSave(false, 'script')}>{uiText('保存剧本')}</Button>}
          {area === 'script' && script && <details>
            <summary>{uiText('保存剧本所用依据')}</summary>
            <p>{script.conversion ? uiText('保留转换时的原文、解释、指代和剧情事实。')
              : uiText('人工创作，按保存范围采用正式原文或本次一并保存的原文。')}</p>
            {script.scenes.map((scene, index) => <p key={scene.id}>
              {uiText('第 {{count}} 场', { count: index + 1 })} · {scene.heading}
              {scene.participants?.map(member => {
                const person = [...scriptChapter?.source_identities ?? [],
                  ...scriptChapter?.understanding?.identity_reading?.identities ?? []]
                  .find(row => row.id === member.identity_id)
                return <span key={member.id}> · {member.name} → {member.object_id ? uiText('人工创作')
                  : person ? person.name + ' · ' + person.excerpt : uiText('待核对')}</span>
              })}
            </p>)}
          </details>}
          {area === 'script' && script && <Popconfirm placement="bottomLeft" title={uiText('仅放弃剧本修改')}
            description={uiText('清除本机剧本修改。保留原文、故事理解、生成建议及所有正式内容。')}
            cancelText={uiText('取消')} okText={uiText('确认放弃剧本修改')} okButtonProps={{ danger: true }}
            onConfirm={() => {
              if (!canWrite() || pending || actionsLoading || conflict || analysisBusy) return
              setScript(undefined)
              closeRewrite()
              setSaveError('')
            }}>
            <Button danger disabled={!ownership.editable || !!pending || actionsLoading || !!conflict || analysisBusy}>
              {uiText('仅放弃剧本修改')}
            </Button>
          </Popconfirm>}
          {area === 'script' && script && scriptStart && latestStory && <details style={{ maxHeight: '30vh', overflow: 'auto' }}>
            <summary>{!storyChanged
              ? uiText('本机剧本起稿依据') : creating ? uiText('本机剧本依据与当前新建稿不同') : uiText('本机剧本依据与最新正式资料不同')}</summary>
            {([
              ['raw', uiText('章节原文')], ['notes', uiText('补充解释')], ['identities', uiText('故事身份')],
              ['classifications', uiText('选段分类')], ['decisions', uiText('人工决定')], ['reading', uiText('原文理解')],
            ] as const).map(([key, title]) => <TextComparison key={key} title={title}
              beforeLabel={uiText('本机剧本起稿依据')} afterLabel={uiText('最新')}
              state={{ before: scriptStart[key], after: latestStory[key] }} />)}
          </details>}
          {area === 'script' && restore && <Alert type="info" message={uiText('历史剧本随整章恢复到本机，保存后可编辑。')} />}
          {area === 'script' && !creating && <ScriptGuidanceEditor rows={guidanceRows} current={once} setCurrent={setOnce}
            previous={previousOnce || adoptedScript?.conversion?.guidance?.find(row => row.scope === 'once')?.text}
            disabled={!ownership.editable || actionsLoading || !!conflict}
            change={rows => { if (canWrite()) setGuidance(JSON.stringify(rows) === JSON.stringify((restore ?? base)?.script_guidance ?? []) ? undefined : rows) }}
            draft={script ?? adoptedScript ?? undefined} raw={rawText} selection={selectedRaw?.span} />}
          {area === 'script' && adoptedScript && <ScriptUpstream original={adoptedScript.source_text}
            raw={rawText} version={rawVersion} draft={script ?? adoptedScript} identities={identities} reading={reading} locate={span => { setArea('source'); selectInRaw(span) }} />}
          {area === 'script' && !restore && base && (script ?? adoptedScript) && <ScriptRewritePanel
            original={adoptedScript?.source_text ?? rawText} version={rawVersion}
            draft={(script ?? adoptedScript)!} guidance={guidanceRows} once={once}
            raw={rawText} selection={selectedRaw?.span} report={reviewReport} update={closeRewrite}
            disabled={!ownership.editable || actionsLoading || analysisBusy || !!conflict || rawText !== base.raw_text}
            basis={rewriteBasis} locate={selectInRaw}
            apply={next => { if (canWrite()) { setScript(next); closeRewrite(); setSaveError('') } }}
            submit={rewrite => void startAnalysis({ scope: 'script', rewrite })} />}
          {area === 'script' ? <ChapterScriptEditor readingScene={readingScene} cursor={scriptCursor} semantic={semantic} chapter={scriptChapter} draft={script ?? adoptedScript ?? undefined}
            adopted={adoptedScript} editing={!!script || !!restore} disabled={!!restore || editingLocked || !!conflict}
            change={next => { if (!restore && canWrite()) {
              setSaveError('')
              const saved = adoptedScript
              setScript(!pending && saved && saved.notes === next.notes && saved.requirements === next.requirements &&
                JSON.stringify(next.objects ?? []) === JSON.stringify(saved.objects ?? []) &&
                JSON.stringify(next.recipient_edits ?? []) === JSON.stringify(saved.recipient_edits ?? []) &&
                JSON.stringify(next.removals ?? []) === JSON.stringify(saved.removals ?? []) &&
                JSON.stringify(next.scenes) === JSON.stringify(saved.scenes) ? undefined : next)
            } }} hasSource={!!rawText.trim()}
            prepare={() => { setPreparing(!!rawText.trim()); setUnderstanding(!!rawText.trim()); switchPane(rawText.trim() ? 'explanations' : 'body') }} /> : <>
          {preparing && understanding && (!!scriptCandidate || scriptWaits.length > 0) && (previewScript ?
            <section className="chapter-source-card" aria-label={uiText('剧本候选')}>
              <strong>{uiText('剧本候选')}</strong>
              {staleScript && <p role="alert">{uiText('输入已变化，旧候选仅供对照。')}</p>}
              {scriptWaits.length > 0 && <p>{uiText('转换未完成。仅展示可独立使用的内容，核对后由你决定是否重新生成。')}</p>}
              {scriptCandidate?.conversion?.guidance?.map((row, index) =>
                <p key={index}>{uiText('随任务提供的建议')} · {row.text} {row.spans?.map(([start, end]: number[]) => '[' + start + ',' + end + ')').join(' ')}</p>)}
              {scriptRepairs.map(({ original, corrected, excerpt }) => <p key={corrected}>
                {uiText('地点起点已按本句唯一原文修正')} · {excerpt} · {original} → {corrected}
              </p>)}
              {scriptWaits.map(({ reference, reference_gap, structural, excerpt, start, end, boundary_question, segment }, index) => boundary_question ?
                <article tabIndex={-1} id={`wait-${index}`} key={start}>
                  <strong>{uiText('场界与后续叙事层次待核对')} [{start},{end})</strong>
                  <p>{boundary_question}</p>
                  <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '15vh', overflowY: 'auto' }}>{excerpt}</blockquote>
                  <Button disabled={sourceSlice(rawText, { start, end }) !== excerpt}
                    onClick={() => selectInRaw({ start, end })}>{uiText('核对场界原文')}</Button>
                  {segment && scriptCandidate?.conversion && <fieldset disabled={staleScript || actionsLoading || analysisBusy || !!conflict ||
                    hasUnsavedChanges || !ownership.editable || scriptCandidate.conversion.basis_version !== base?.basis_version}>
                    <legend>{uiText('只补入此段，不重新分析或正式采用')}</legend>
                    <Button onClick={() => resumeBoundary(start, 'continue')}>{uiText('留在本场并续做')}</Button>
                    <Button onClick={() => resumeBoundary(start, 'split')}>{uiText('另起一场并续做')}</Button>
                  </fieldset>}
                </article> : !reference ?
                <article tabIndex={-1} id={`wait-${index}`} key={start}>
                  <strong>{reference_gap ? uiText('参与者未定，暂停此项') : uiText('原稿格式待核对')} [{start},{end})</strong>
                  {reference_gap && <Button onClick={() => selectInRaw(reference_gap)}>{uiText('待核对')} · {reference_gap.excerpt}</Button>}
                  <blockquote>{excerpt}</blockquote>
                </article> :
                <article tabIndex={-1} id={`wait-${index}`} key={start + '-' + reference.start + '-' + reference.end}>
                  <strong>{structural ? uiText('场界与后续叙事层次待核对') : uiText('参与者未定，暂停此项')} [{start},{end})</strong>
                  <blockquote style={{ whiteSpace: 'pre-wrap', maxHeight: '15vh', overflowY: 'auto' }}>{excerpt}</blockquote>
                  <p>{uiText(reference.certainty ?? '待核对')} · {reference.reason}</p>
                  <ReferenceReader raw={rawText} identities={identities} reading={base?.understanding} focus={reference} />
                </article>)}
              {scriptCandidate?.scenes.map((scene, index) => <article key={scene.id} id={`candidate-${scene.id}`} tabIndex={-1}>
                <h3>{uiText('第 {{count}} 场', { count: index + 1 })}
                  {scene.source_number && ' · ' + scene.source_number}{scene.heading && ' · ' + scene.heading}</h3>
                {scene.items.map(item => <p key={item.id} id={`candidate-${item.id}`} tabIndex={-1}>
                  <small>{uiText(scriptKinds[item.kind])} · </small>
                  <strong>{item.attributes?.speaker}{item.attributes?.performance}</strong>
                  <span>{item.text}</span>
                  {scene.participants?.filter(person => item.participant_ids?.includes(person.id))
                    .map(person => <small key={person.id}> · {person.name}</small>)}
                </p>)}
              </article>)}
              {scriptCandidate && <ScriptOrigins semantic={semantic} draft={scriptCandidate} raw={rawText} waits={scriptWaits}
                classifications={classifications} locateSource={selectInRaw} />}
              <Space wrap>
                {deferredScript && <Button disabled={staleScript || actionsLoading || analysisBusy || !!conflict || (!creating && hasUnsavedChanges) ||
                  !ownership.editable || !!base?.structured_script || deferredScript.conversion?.basis_version !== scriptVersion}
                  onClick={() => {
                    if (!canWrite()) return
                    setScript(deferredScript)
                    setScriptTask(undefined)
                    setScriptResult(undefined)
                    setPreparing(false)
                    setArea('script')
                  }}>{uiText('按原文保留参与者未决并应用到本机稿')}</Button>}
                {scriptCandidate && <Button type="primary" disabled={staleScript || actionsLoading || analysisBusy || !!conflict || (!creating && hasUnsavedChanges) ||
                  !ownership.editable || !!base?.structured_script || scriptCandidate.conversion?.basis_version !== scriptVersion}
                  onClick={() => {
                    if (!canWrite()) return
                    setScript(scriptCandidate)
                    setScriptTask(undefined)
                    setScriptResult(undefined)
                    setPreparing(false)
                    setArea('script')
                  }}>{uiText('应用到本机稿')}</Button>}
                <Button onClick={() => setPreviewScript(false)}>{uiText('暂不应用')}</Button>
              </Space>
            </section> : <Button onClick={() => setPreviewScript(true)}>{uiText('查看剧本候选')}</Button>)}
          {preparing && understanding && <ScriptPreparation once={once} error={preparationError} suggestion={analysisSuggestion} raw={rawText} version={rawVersion}
            selection={selectedRaw?.span} notes={explanations} classifications={classifications} identities={identities}
            reading={creating ? reading : base?.understanding} changed={(!creating && hasUnsavedChanges) || !rawText.trim()} pending={!!base?.understanding_unsaved}
            reason={admission.reason} disabled={actionsLoading || analysisBusy || !!conflict || !ownership.editable}
            analyze={submitAnalysis} cancel={() => { setPreparing(false); setArea('script') }}
            locate={span => { setPreparing(false); selectInRaw(span) }} />}
          {showHelp && <div className="chapter-editor-meta">
            <p>{uiText("分析原文会标注内容用途、故事身份和指代，不改写正文。")}</p>
            <p>{uiText("一致性检查会查找原文中的矛盾。异常修复会为选中的问题生成修改建议。")}</p>
            <p>{uiText("智能精简会生成更短的候选稿。修复稿和精简稿都要由你决定是否应用。")}</p>
          </div>}
          <div ref={layout} className="chapter-editor-layout" data-pane={pane}>
            {understanding && <div className="chapter-editor-pane-switch">
              <Button aria-label={uiText("原文")} aria-pressed={pane === 'body'} onClick={() => switchPane('body')}>{uiText("原文")}</Button>
              <Button aria-label={uiText("结果")} aria-pressed={pane === 'explanations'} onClick={() => switchPane('explanations')}>{uiText("结果")}</Button>
            </div>}
            {!understanding && <div className="chapter-editor-pane-switch" role="group" aria-label={uiText("章节内容")}>
              <Button aria-pressed={pane === 'body'} onClick={() => switchPane('body')}>{uiText("正文")}</Button>
              <Button aria-pressed={pane === 'explanations'} onClick={() => switchPane('explanations')}>{uiText("解释（{{count}}）", { count: explanations.length })}</Button>
            </div>}
            <section className="chapter-editor-body-pane chapter-source-card"
              aria-label={uiText("正文编辑")}>
              <div ref={tools} className="chapter-source-tools chapter-source-heading">
                <h2 className="chapter-editor-label">{uiText("原文")}</h2>
                {understanding && returnPoint?.raw === rawText && <Button size="small" onClick={() => {
                  switchPane(returnPoint.pane)
                  returnPoint.restore()
                  setReturnPoint(undefined)
                }}>{uiText('返回判断')}</Button>}
                {!understanding && <span className="chapter-editor-meta">
                  {selectingFor ? uiText("请选择新的原文范围") : selectedRaw?.whole ? uiText("已选中全文，可添加全章解释") : uiText("选中文本后可添加解释")}
                </span>}
              </div>
              <div ref={setTextFields} className="chapter-editor-texts">
                <label>
                  <span className="chapter-editor-input" data-text={rawText}>
                    {understanding && showMarks && <span aria-hidden ref={marks} className="chapter-classification-marks">
                      <ClassificationMarks raw={rawText} items={classifications} />
                    </span>}
                    <Input.TextArea ref={rawInput} onScroll={syncMarks} aria-label={uiText("章节原文")}
                      value={rawText} onChange={event => {
                        setRawSelection(undefined)
                        setReturnPoint(undefined)
                        setLocationTrigger(undefined)
                        editRaw(event.target.value)
                      }} onSelect={event => captureRawSelection(event.currentTarget)} {...textAccess(rawLocked)}
                      placeholder={uiText("编辑章节原文…")} className="chapter-editor-text" />
                  </span>
                </label>
              </div>
              {!understanding && <div className="chapter-source-actions">
                {locationTrigger && !selectingFor && <Button type="text" onClick={() => {
                  returnToLocation.current = locationTrigger
                  setLocationTrigger(undefined)
                  switchPane('explanations')
                }}>{uiText("返回解释")}</Button>}
                {selectingFor ? <Space wrap>
                  {selectedRaw && <Button disabled={actionsLoading || !rawVersion} onPointerDown={event => event.preventDefault()}
                    onClick={() => finishReselect(true)}>{uiText("使用所选原文")}</Button>}
                  <Button type="text" onClick={() => finishReselect(false)}>{uiText("取消选段")}</Button>
                </Space> : selectedRaw && <Tooltip title={uiText("为所选原文添加解释")} trigger={['hover', 'focus']}>
                  <Button type="text" className="chapter-editor-icon" aria-label={uiText("选段添加解释")} icon={<CommentOutlined aria-hidden />}
                    disabled={actionsLoading || !rawVersion} onPointerDown={event => event.preventDefault()}
                    onClick={() => addExplanation(selectedRaw.whole ? undefined : selectedRaw.span)} />
                </Tooltip>}
              </div>}
              <div ref={textStats} className="chapter-editor-meta chapter-editor-stats">
                <span>{plainWordCount} {uiText("字 ·")} {paragraphCount} {uiText("段")}</span>
                {protectedLocally && <span role="status"> · {uiText("已暂存到本浏览器，清除数据或换设备后无法恢复。")}</span>}
              </div>
            </section>
            {understanding && <SourceClassifications initialIdentities={showIdentities} readOnly={!ownership.editable} returnIssue={returnIssue}
              editSource={(issue, explain) => {
                if (!canWrite() || issue.subject.needs_review || sourceSlice(rawText, issue.subject) !== issue.subject.excerpt) return
                setReturnIssue(issue)
                setReturnPoint(undefined)
                setUnderstanding(false)
                if (explain) addExplanation(issue.subject)
                else selectInRaw(issue.subject)
              }}
              relationActions={{
                unsubmitted, updateReasons: next => { if (canWrite()) updateReasons(next) }, drafts: relationDrafts,
                stage: next => { if (canWrite()) setRelationDrafts(next) },
                allowNotes: !!analysis.task && outlineStart?.taskId === analysis.task.taskId && ownership.editable
                  && !actionsLoading && !conflict && !identityDraft && !roleDraft && !pending && !previewRevision,
                disabled: !ownership.editable || actionsLoading || analysisBusy || !!conflict || !!identityDraft || !!roleDraft || !!pending || previewRevision,
                explain: row => { if (canWrite()) { setUnderstanding(false); addExplanation(row) } },
              }}
              previousFacts={classificationsChanged && !readingTextChanged ? (restore ?? base)?.understanding : undefined}
              factReceipt={factReceipt}
              classificationReceipt={progress?.raw === rawText && progress?.rows === classifications ? progress.report : undefined}
              identityActions={{
              restored: !!identityDraft && identityDraft === local?.identityDraft,
              draft: identityDraft, changed: changedAfterAdjustment,
              stage: draft => { setAdjustmentSource(draft && analysisSource); setUndoChange(undefined); setIdentityDraft(draft) },
              disabled: !ownership.editable || actionsLoading || analysisBusy || !!conflict || !!roleDraft || !!pending,
              preview: (change, expected) => previewAdjustment({ identity_changes: [change] }, expected),
            }} checks={checks} reading={currentReadingForReview} background={text => {
              const id = crypto.randomUUID()
              setExplanations(items => [...items, { id, text, ...explanationBinding() }])
              setExpandedExplanation(id)
            }} identities={identityDraft?.impact.understanding.identities ?? identities} onIdentities={(next, batch) => {
              if (!canWrite() || (batch && (conflict || pending || analysisBusy || identityDraft || roleDraft))) return
              if (batch) setUndoChange({ kind: 'references', raw: rawText, before: identities, after: next })
              setIdentities(next)
            }} items={classifications} raw={rawText} span={selectedRaw?.span}
              disabled={actionsLoading} onChange={(next, batch) => {
                if (!canWrite() || (batch && (conflict || pending || analysisBusy))) return
                if (batch) setUndoChange({ kind: 'classification', raw: rawText, before: classifications, after: next })
                setClassifications(next)
              }} locate={locateJudgment} />}
            {!understanding && <aside className="chapter-editor-explanations" aria-label={uiText("原文补充解释")}>
              <SourceExplanationsEditor editing={editingExplanation} onEdit={setEditingExplanation} items={explanations} savedItems={savedExplanations} version={rawVersion} rawText={rawText} disabled={actionsLoading}
                onChange={setExplanations} expanded={expandedExplanation} onExpand={(id, focus) => {
                  setLocationTrigger(undefined)
                  if (selectingFor && id !== selectingFor) {
                    setSelectingFor(undefined)
                    setRawSelection(undefined)
                  }
                  if (focus) {
                    const input = layout.current?.querySelector<HTMLTextAreaElement>('textarea[data-explanation-editor]')
                    if (editingExplanation === id && expandedExplanation === id) input?.focus()
                    else focusExplanation.current = true
                  }
                  setExpandedExplanation(id)
                }}
                onLocate={(trigger, span) => {
                  setLocationTrigger(trigger)
                  setSelectingFor(undefined)
                  selectInRaw(span, true)
                }}
                onReselect={(id, span) => { setLocationTrigger(undefined); setSelectingFor(id); selectInRaw(span, true) }} />
            </aside>}
            {!!relationDrafts.length && <>
              {!reading && <span role="status">{uiText('依据已变化，请重新核对待保存决定。')}</span>}
              {/* 依据或此后决定变化时收起旧预览。即使依据失效，也可核对后仅放弃暂存意见。 */}
              <details key={JSON.stringify([analysisSource, relationDrafts, base?.basis_version, receipt])}>
                <summary>{uiText('核对待撤回的事实决定')}</summary>
                <p>{uiText('仅撤回以下待保存决定，已保存的判断和未采用的理由不变。')}</p>
                {relationDrafts.map((change, index) => <div key={index}>
                  {[uiText(change.action), change.reason, ...change.evidence.map(row => row.excerpt)].join(' · ')}
                </div>)}
                <Button disabled={actionsLoading || analysisBusy || !!conflict || !!pending || !ownership.editable}
                  onClick={() => { if (canWrite()) setRelationDrafts(current => current === relationDrafts ? [] : current) }}>
                  {uiText('撤回全部待保存事实决定')}
                </Button>
              </details>
            </>}
          </div>
          </>}
          </>
        )}
      </ResourceEditorFrame>

      <Modal open={confirmCreation} title={uiText("确认创建")} okButtonProps={{ disabled: !!incompleteScript }} okText={uiText("确认创建")} cancelText={uiText("返回编辑")}
        onCancel={() => setConfirmCreation(false)} onOk={() => {
          setConfirmCreation(false)
          void createChapter(true)
        }}>
        <p>{ideaWarning}</p>
        {script && <>
          <p>{incompleteScript
            ? uiText('当前剧本缺少有效依据或含空场，暂不能采用。')
            : uiText('确认后将原文、有效理解和当前剧本一并保存并采用。')}</p>
          <Button disabled={actionsLoading || analysisBusy} onClick={() => {
            setConfirmCreation(false)
            void createChapter(true, false, true)
          }}>{uiText('只创建章节，保留本机剧本')}</Button>
        </>}
        <strong>{chapterTitle}</strong>
        <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '40vh', overflowY: 'auto' }}>
          {rawText || uiText("章节原文为空")}
        </div>
      </Modal>
      <Modal className="chapter-editor-result" title={consistencyResult && consistencyResult.check_scope !== 'source_consistency'
        ? uiText("角色混淆检查结果（旧版）") : uiText("原文一致性检查结果")}
        afterOpenChange={visible => {
          if (visible && issueNumber && sourceTask === reportId && /^[1-9]\d*$/.test(issueNumber)) {
            checkContent.current?.querySelector<HTMLElement>(`[data-issue="${issueNumber}"]`)?.focus()
          }
        }}
        open={open && checkOpen} width={960} zIndex={2100} maskClosable={false}
        onCancel={() => setCheckOpen(false)} focusTriggerAfterClose={false}
        modalRender={node => <div className="chapter-check-dialog-content" onKeyDown={event => {
          // Task notifications can sit above the dialog in Ant Design's Escape stack.
          if (!actionsLoading || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
          event.stopPropagation()
          setCheckOpen(false)
        }}>{node}</div>}
        afterClose={() => {
          if (issueLocation.current) {
            selectInRaw(issueLocation.current)
            issueLocation.current = undefined
            return
          }
          restoreResultFocus(checkTrigger.current)
        }}
        footer={<div className="chapter-result-actions">
          {consistencyTask ? <Button danger disabled={!ownership.editable || consistencyTask.cancelRequested} onClick={() => void handleCancelConsistencyTask()}>
            {consistencyTask.cancelRequested ? uiText("正在取消") : uiText("取消检查")}
          </Button> : <Popconfirm title={uiText("重查成功后将替换原报告、问题选择、处理意见和未应用的修复稿")} okText={uiText("重新检查")} cancelText={uiText("取消")}
            onConfirm={() => void handleCheckConsistency()}>
            <Button loading={consistencyBusy} disabled={actionsLoading || !rawText.trim()}>
              {consistencyBusy ? uiText("检查中") : uiText("重新检查")}
            </Button>
          </Popconfirm>}
          {displayedRepair && consistencyResult && <Button onClick={() => setShowRepairPreview(false)}>{uiText("返回报告")}</Button>}
          {displayedRepair && <Button disabled={actionsLoading} onClick={() => {
            setReceipts(old => displayedRepair.rejected ? { ...old, rejection: undefined } : { ...old, repair: undefined })
            if (displayedRepair.rejected) setRejectedRepair(undefined)
            else setRepairPreview(undefined)
            setShowRepairPreview(false)
            if (!consistencyResult) setCheckOpen(false)
          }}>{uiText("放弃建议")}</Button>}
          {!displayedRepair && rejectedRepair && repairPreview && <Button onClick={() => {
            setViewValid(true)
            setShowRepairPreview(true)
          }}>{uiText("查看另一份修复稿")}</Button>}
          {!displayedRepair && (repairPreview || rejectedRepair) && <Button onClick={() => {
            setViewValid(false)
            setShowRepairPreview(true)
          }}>{uiText(repairPreview && rejectedRepair ? "查看被拒稿" : "查看修复预览")}</Button>}
          {optimizeTask && <Button danger disabled={!ownership.editable || optimizeTask.cancelRequested} onClick={() => void handleCancelOptimizeTask()}>
            {optimizeTask.cancelRequested ? uiText("正在取消") : uiText("取消优化")}
          </Button>}
          <Button onClick={() => setCheckOpen(false)}>{uiText("关闭")}</Button>
          {displayedRepair ? !displayedRepair.rejected && <Button type="primary" loading={applyingRepair}
            disabled={actionsLoading || repairOutdated || !!conflict || !!pending} onClick={() => void applyRepair()}>{uiText("应用修复稿")}</Button> : consistencyIssues.some(item => item.target !== 'explanation') && (
            <Button type="primary" icon={<ThunderboltOutlined aria-hidden />} loading={repairBusy}
              disabled={actionsLoading || reportOutdated || !consistencyIssues.some((item, index) => item.target !== 'explanation' && decisions[index] === 'repair')}
              onClick={() => void handleOneClickOptimize()}>
              {repairBusy ? uiText("生成中") : uiText("生成修复建议")}
            </Button>
          )}
        </div>}
      >
        {rejectionUnavailable && <Alert type="error" showIcon message={uiText("无法读取完整修复稿，建议未应用。请返回原检查报告核对。")} />}
        {sourceTaskError && <Alert type="error" showIcon message={sourceTaskError} />}
        {(reportOutdated || (displayedRepair && repairOutdated)) && <Alert type="warning" showIcon message={uiText("原文、解释、处理意见或检查规则已变化，请重新检查后修复")} />}
        {preview?.rejected && <Alert type="warning" showIcon message={uiText("修改超出所选范围，整份建议未应用且不可应用")} />}
        {preview && <div hidden={!showingRepair} ref={showingRepair ? checkContent : undefined} tabIndex={-1}>
          {!preview.rejected && repairOutdated ? <GenerationComparison targetId={chapterId || "new"} subject={chapterTitle.trim() || uiText("原文异常修复预览")}
            basis={preview.source || null} current={rawText} result={preview.text} /> : <TextComparison navigate title={uiText("原文异常修复预览")} subject={chapterTitle.trim() || chapterId}
            beforeLabel={uiText("修改前")} afterLabel={uiText("修改后")}
            initialChange={preview.rejected ? receipts.rejection?.position : undefined}
            onLocate={preview.rejected ? position => setReceipts(old => old.rejection
              ? { ...old, rejection: { ...old.rejection, position } } : old) : undefined}
            selectedRanges={preview.rejected ? preview.selectedRanges : undefined}
            state={{ before: preview.source, after: preview.text }} />}
        </div>}
        {!showingRepair && consistencyResult && <div ref={checkContent} tabIndex={-1} className="space-y-3">
          <Space wrap>
            <Tag color={consistencyIssues.length ? 'red' : cleared ? 'green' : 'default'}>
              {consistencyIssues.length ? uiText("发现问题") : cleared ? uiText("已核清") : uiText("未核清")}
            </Tag>
            <span>{uiText("问题：")}{consistencyIssues.length}</span>
          </Space>
          {reviewOnly.length > 0 && <div>
            <strong>{uiText("未采用的解释，仅供检查")}</strong>
            <ul>{reviewOnly.map(item => <li key={item.id}>{item.text}</li>)}</ul>
          </div>}
          {checkBasis && checkBasis.taskId === reportId && <details>
            <summary>{uiText("查看检查依据")}</summary>
            <p>{uiText("检查规则版本")} {consistencyResult.policy_version}</p>
            <div aria-label={uiText("检查时原文")} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{checkBasis.raw}</div>
            {checkBasis.notes.map(note => <blockquote key={note.id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              <Tag>{note.source_version === consistencyResult.source_version && note.policy_version === consistencyResult.policy_version
                ? uiText("已确认") : uiText("待复核")}</Tag>
              {note.excerpt && <div>{note.excerpt}</div>}
              <div>{note.text}</div>
            </blockquote>)}
          </details>}
          {consistencyResult.summary && <p>{consistencyResult.summary}</p>}
          {consistencyIssues.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={cleared ? uiText("未发现原文一致性问题") : uiText("无法确认当前稿已完整检查，请重新检查")} />
          ) : (
            <List
              size="small"
              dataSource={consistencyIssues}
              renderItem={(it, idx) => it.target === 'explanation' ? (
                <List.Item data-issue={idx + 1} tabIndex={-1}><Space direction="vertical">
                  <Tag>{uiText("补充解释问题")}</Tag>
                  <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{explanations.find(item => item.id === it.explanation_id)?.text ?? uiText("条目已移除")}</div>
                  <div>{it.description}</div><div>{uiText("建议：")}{it.suggestion}</div>
                  <Button disabled={actionsLoading || reportOutdated} onClick={() => {
                    if (reportOutdated || !canWrite()) return
                    setExplanations(previous => previous.map(item => item.id === it.explanation_id ? { ...item, policy_version: undefined } : item))
                    message.info(uiText("已退出采用，解释内容保留待调整"))
                  }}>{uiText("确认越界，退出采用")}</Button>
                  <div>{uiText("若判断不成立，可保留解释；AI 疑点不会自动作废解释。需要修改时请在解释条目中编辑。")}</div>
                </Space></List.Item>
              ) : (
                <List.Item data-issue={idx + 1} tabIndex={-1}>
                  <div className="min-w-0">
                    <div className="font-medium">
                      {uiText(({ language: '语言表达', semantics: '语义表达', character_confusion: '身份指代', spatial: '文字空间关系', action_time: '文字时序', prop_state: '道具描述', fact: '文本事实' } as Record<string, string>)[it.issue_type ?? ''] ?? "文字问题")} {uiText("· 问题")} {idx + 1}
                    </div>
                    <div className="text-sm">{it?.description}</div>
                    <Tag>{uiText(({ contradiction: it.issue_type === 'language' ? '明确问题' : '明确矛盾', ambiguity: '待确认歧义', optional: '可选补充' } as Record<string, string>)[it.classification ?? ''] ?? "待确认")}</Tag>
                    {it.excerpt && <>
                      <blockquote style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{it.excerpt}</blockquote>
                      <Button disabled={actionsLoading || consistencyResult.source_version !== rawVersion}
                        onClick={() => {
                          const excerpt = it.excerpt ?? ''
                          const anchor = it.evidence?.[0]
                          const start = rawText.indexOf(excerpt)
                          const span = anchor?.chunk_id === 'source' && typeof anchor.start_char === 'number' && typeof anchor.end_char === 'number'
                            ? { start: anchor.start_char, end: anchor.end_char }
                            : start >= 0 && start === rawText.lastIndexOf(excerpt)
                              ? selectionSpan(rawText, start, start + excerpt.length) : undefined
                          if (!span || span.start < 0 || span.end !== span.start + Array.from(excerpt).length
                            || sourceSlice(rawText, span) !== excerpt) {
                            message.warning(uiText("无法定位原位置。问题所指的正文片段已不可用。"))
                            return
                          }
                          issueLocation.current = span
                          setCheckOpen(false)
                        }}>{uiText("定位原文")}</Button>
                    </>}
                    <Select aria-label={uiText("问题{{value1}}性质", { value1: idx + 1 })} placeholder={uiText("确认问题性质")} disabled={actionsLoading || reportOutdated} value={decisions[idx]} style={{ width: 210, maxWidth: '100%' }} onChange={value => {
                        setDecisions(previous => ({ ...previous, [idx]: value }))
                      }}
                      options={[{ value: 'repair', label: uiText("原文异常，需要修复") }, { value: 'explain', label: uiText("正常表述，需要解释") }, { value: 'normal', label: uiText("正常，无需处理") }, { value: 'unknown', label: uiText("暂不确定") }]} />
                    {decisions[idx] === 'normal' && it.excerpt && !explanations.some(item =>
                      item.kind === 'normal' && item.excerpt === it.excerpt && item.source_version === rawVersion
                    ) && <Button disabled={actionsLoading || reportOutdated} onClick={() => {
                      if (reportOutdated || !canWrite()) return
                      const excerpt = it.excerpt ?? ''
                      setExplanations(previous => [...previous, { id: crypto.randomUUID(), policy_version: SOURCE_POLICY_VERSION,
                        kind: 'normal', excerpt, text: '用户确认此处表述正常，无需处理。',
                        source_version: uniqueExcerpt(rawText, excerpt) ? rawVersion : '' }])
                    }}>{uiText("将正常表述确认加入解释")}</Button>}
                    {(decisions[idx] === 'repair' || decisions[idx] === 'explain') && <>
                      {!!it.candidates?.length && <Select value={it.candidates.find(text => text === intent[opinionKey(idx)])} aria-label={uiText("问题{{value1}}候选解释", { value1: idx + 1 })} placeholder={uiText("选择解释或填写处理意见")} disabled={actionsLoading || reportOutdated} style={{ width: '100%' }} options={it.candidates.map((text: string) => ({ value: text, label: text }))} onChange={value => setIntent(previous => ({ ...previous, [opinionKey(idx)]: value }))} />}
                      <Input.TextArea aria-label={uiText("问题{{value1}}处理意见", { value1: idx + 1 })} placeholder={uiText("处理意见或原意解释；有多种解释时请明确意图")} disabled={actionsLoading || reportOutdated} value={intent[opinionKey(idx)] ?? ''} onChange={event => setIntent(previous => ({ ...previous, [opinionKey(idx)]: event.target.value }))} />
                    </>}
                    {decisions[idx] === 'explain' && <Button disabled={actionsLoading || !intent[opinionKey(idx)]?.trim() || reportOutdated} onClick={() => {
                      if (reportOutdated || !canWrite()) return
                      setExplanations(previous => [...previous, { id: crypto.randomUUID(), policy_version: SOURCE_POLICY_VERSION, excerpt: it.excerpt ?? '', text: intent[opinionKey(idx)], source_version: !it.excerpt || uniqueExcerpt(rawText, it.excerpt) ? rawVersion : '' }])
                      setDecisions(previous => ({ ...previous, [idx]: 'normal' }))
                    }}>{uiText("确认并添加解释")}</Button>}

                    {it?.character_candidates?.length ? (
                      <div className="text-xs text-gray-500 mt-1">{uiText("候选角色：")}{it.character_candidates.join('、')}</div>
                    ) : null}
                    {it?.suggestion ? (
                      <div className="text-xs text-gray-500 mt-1">{uiText("建议：")}{it.suggestion}</div>
                    ) : null}
                    {it?.affected_lines ? (
                      <div className="text-xs text-gray-400 mt-1">
                        {uiText("影响范围：")}{it.affected_lines.start_line ?? '-'}–{it.affected_lines.end_line ?? '-'}
                      </div>
                    ) : null}
                  </div>
                </List.Item>
              )}
            />
          )}
        </div>}
      </Modal>

      <Modal className="chapter-editor-result" title={uiText("精简结果")} open={simplifyOpen}
        width={960} onCancel={() => setSimplifyOpen(false)} maskClosable={false}
        focusTriggerAfterClose={false} afterClose={() => restoreResultFocus(simplifyTrigger.current)}
        footer={<div className="chapter-result-actions">
          <Button danger disabled={simplifyBusy} onClick={() => {
            setCondensedText('')
            setReceipts(old => ({ ...old, simplify: undefined }))
            setSimplifyResult(undefined)
            setSimplifyOpen(false)
          }}>{uiText("放弃精简结果")}</Button>
          {simplifyTask ? <Button danger disabled={!ownership.editable || simplifyTask.cancelRequested} onClick={() => void handleCancelSimplifyTask()}>
            {simplifyTask.cancelRequested ? uiText("正在取消") : uiText("取消精简")}
          </Button> : <Popconfirm title={uiText("重新精简将替换右侧精简内容")} okText={uiText("再次发起")} cancelText={uiText("取消")}
            disabled={!condensedText.trim()} onConfirm={() => void submitSimplification()}>
            <Button loading={simplifyBusy} disabled={actionsLoading || !!unverifiedSimplify || !rawText.trim()}
              onClick={() => { if (!condensedText.trim()) void submitSimplification() }}>{uiText("再次发起")}</Button>
          </Popconfirm>}
          {unverifiedSimplify && !simplifyBusy && <Button disabled={actionsLoading}
            onClick={() => void submitSimplification(unverifiedSimplify)}>{uiText("核实提交")}</Button>}
          <Button aria-label={uiText("关闭")} onClick={() => setSimplifyOpen(false)}>{uiText("关闭")}</Button>
          <Popconfirm title={uiText("确认用精简稿替换当前原文？")} okText={uiText("确认替换")} cancelText={uiText("取消")}
            disabled={!sourceChangedSinceSimplify} onConfirm={replaceSourceWithSimplified}>
            <Button type="primary" disabled={actionsLoading || !condensedText.trim()} onClick={() => { if (!sourceChangedSinceSimplify) replaceSourceWithSimplified() }}>{uiText("用精简稿替换原文")}</Button>
          </Popconfirm>
        </div>}
      >
        {!rawText.trim() && <p>{uiText("请先输入原文")}</p>}
        {simplifyResult?.summary && <p><strong>{uiText("精简说明")}</strong> <span>{simplifyResult.summary}</span></p>}
        {sourceChangedSinceSimplify && <Alert type="warning" showIcon message={uiText("原文已变更")} />}
        {sourceChangedSinceSimplify && <GenerationComparison targetId={chapterId || "new"} subject={chapterTitle.trim() || uiText("精简结果")}
          basis={simplifyResult?.source ?? null} current={rawText} result={condensedText} />}
        <div className="chapter-result-compare">
          <label><span className="chapter-editor-label">{uiText("当前原文")}</span>
            <Input.TextArea aria-label={uiText("当前原文")} className="chapter-editor-text" value={rawText} readOnly />
          </label>
          <label><span className="chapter-editor-label">{uiText("精简内容")}</span>
            <Input.TextArea aria-label={uiText("精简内容")} className="chapter-editor-text" value={condensedText} {...textAccess(rawLocked || simplifyBusy)}
              onChange={event => setCondensedText(event.target.value)} />
          </label>
        </div>
      </Modal>

      <Modal title={uiText('依据已变化，旧分析仅供查看')} open={showOldAnalysis} footer={<Button onClick={() => setShowOldAnalysis(false)}>{uiText('关闭旧分析')}</Button>}
        onCancel={() => setShowOldAnalysis(false)}>
        {oldAnalysis?.outline && <>
          {outlineStart?.taskId === analysisId && outlineStart && <>
            <TextComparison compact title={uiText('章节原文')} beforeLabel={uiText('发起依据')} afterLabel={uiText('当前输入')}
              state={{ before: outlineStart.raw, after: rawText }} />
            <TextComparison compact title={uiText('决定理由')} beforeLabel={uiText('发起依据')} afterLabel={uiText('当前输入')}
              state={{ before: outlineStart.opinions, after: opinions }} />
            {outlineStart.suggestion && <p>{uiText('本次生成建议')} · {outlineStart.suggestion}</p>}
            <TextComparison compact title={uiText('大纲概述')} beforeLabel={uiText('发起依据')} afterLabel={uiText('当前输入')}
              state={{ before: outlineStart.wording, after: outlineDraft ? outlineWording(outlineDraft) : outlineStart.wording }} />
          </>}
          <strong>{uiText('返回大纲')}</strong>
          <p style={{ whiteSpace: 'pre-wrap' }}>{outlineWording(oldAnalysis.outline, true)}</p>
        </>}
        {oldAnalysis?.identity_reading?.identities.map(row =>
          <p key={row.id}>{row.name} · 「{row.excerpt}」 · {row.reason}</p>)}
        {oldAnalysis?.identity_reading?.questions?.map(row =>
          <p key={row.start}>{uiText('待核对')} · 「{row.excerpt}」 · {row.reason}</p>)}
        {oldAnalysis?.references?.map(row =>
          <p key={row.start}>「{row.excerpt}」 · {row.certainty} · {row.reason}</p>)}
        {oldAnalysis?.events?.map((row, index) =>
          <p key={index}>{[row.action, uiText(row.nature), uiText(row.layer), row.story_time,
            ...row.participants.map(person => person.name + '（' + person.role + '）'), '「' + row.excerpt + '」'].join(' · ')}</p>)}
        {oldAnalysis?.relations?.map((row, index) =>
          <p key={index}>{[row.forward, row.scope, row.restriction, row.review_reason, '「' + row.excerpt + '」'].filter(Boolean).join(' · ')}</p>)}
        {oldAnalysis?.features?.map((row, index) =>
          <p key={index}>{[row.kind, row.detail, row.condition, row.exception, '「' + row.excerpt + '」'].filter(Boolean).join(' · ')}</p>)}
        {oldAnalysis?.fact_waits?.map((row, index) =>
          <p key={index}>{uiText(row.status)} · {uiText(row.need)} · 「{row.excerpt}」 · {row.reason}</p>)}
        {oldAnalysis?.classifications.map(row => <section key={row.id}>
          <blockquote>{row.excerpt}</blockquote>
          <p>{row.category}</p><p>{row.question}</p>
          <p>{row.keep?.join('、')}</p>
        </section>)}
      </Modal>
      <Modal className="chapter-editor-history"
        title={
          <div className="flex items-center gap-2">
            <HistoryOutlined aria-hidden /> {uiText("历史版本")}
          </div>
        }
        open={historyOpen}
        focusTriggerAfterClose={false}
        afterClose={() => historyTrigger.current?.focus({ preventScroll: true })}
        closable={!saving}
        onCancel={() => { if (!saving) setHistoryOpen(false) }}
        width={920}
        footer={<>
          {selected && impact && <Alert type="warning" message={impact} />}
          {selected && saveError && <Alert type="error" message={saveError} />}
          {selected && conflict && <Alert type="warning" message={uiText("正式章节已更新")} />}
          <Space wrap>
            <Button disabled={saving} onClick={() => setHistoryOpen(false)}>{uiText(selected ? "取消恢复" : "关闭")}</Button>
            {selected && <Button danger={hasUnsavedChanges} disabled={actionsLoading || !!conflict || !!pending}
              onClick={() => restoreDraft(selected)}>
              {uiText(hasUnsavedChanges ? "放弃修改并恢复到草稿" : "整条恢复到草稿")}
            </Button>}
            {selected && hasUnsavedChanges && <Button type="primary" disabled={analysisBusy || actionsLoading || !!conflict} loading={saving}
              onClick={async () => {
                if (await handleSave(true)) restoreDraft(selected)
              }}>{uiText(pending ? "核实保存结果并恢复到草稿" : "先保存再恢复到草稿")}</Button>}
          </Space>
        </>}
        styles={{ body: { maxHeight: '65vh', overflow: 'auto' } }}
      >
        {historyError ? <Alert type="error" message={uiText("历史版本读取失败")} /> : !records ? <Spin /> :
          !records.length ? <Empty description={uiText("暂无保存记录")} /> :
          <Space wrap style={{ maxHeight: '15vh', overflow: 'auto' }}>
            {records.map(item => <Button key={item.id} disabled={saving} aria-pressed={selected === item}
              type={selected === item ? 'primary' : 'default'} onClick={() => {
                if (recordId === item.id) return
                setRecords(undefined)
                setLocateHistory(false)
                setRecordId(item.id)
              }}>
              {uiText("比较记录")} #{item.id} · {new Date(item.saved_at).toLocaleString(currentLanguage())}
            </Button>)}
          </Space>}
        {selected && <>
          <Space wrap>
            <span>{uiText('保存人')} · {selected.saved_by ?? uiText('未记录')}</span>
            {selected.decided_by && <span>{uiText('决定人')} · {selected.decided_by}</span>}
            {!!selected.initiated_by?.length && <span>{uiText('发起人')} · {selected.initiated_by.join(', ')}</span>}
            {selected.restored_from !== null && selected.restored_from !== undefined && <span>{uiText('恢复来源')} #{selected.restored_from}</span>}
          </Space>
          <Alert type="info" message={uiText("可选中文字复制。整条恢复将替换本机的标题、原文、精简稿、补充解释、原文理解、人工决定、建议、剧本与映射。再次保存才更新章节，不会回滚项目资料、画布或文件。")} />
          {rawText !== selected.raw_text && <Button aria-pressed={locateHistory}
            onClick={() => setLocateHistory(value => !value)}>
            {uiText(locateHistory ? "返回全文" : "定位原文变化")}
          </Button>}
          {locateHistory && <TextComparison navigate title={uiText("章节原文")}
            beforeLabel={uiText("记录")} afterLabel={uiText("当前")}
            state={{ before: selected.raw_text, after: rawText }} />}
          {([
            [uiText("章节名称"), chapterTitle, selected.title],
            ...locateHistory ? [] : [[uiText("章节原文"), rawText, selected.raw_text] as const],
            [uiText("精简内容"), condensedText, selected.condensed_text],
            [uiText("补充解释"), explanations, selected.source_explanations],
            [uiText("故事身份"), comparedIdentities, selected.understanding?.identities ?? []],
            [uiText("选段分类"), classifications, selected.understanding?.classifications ?? []],
            [uiText("原文理解"), outlineDraft ? { ...historyReading, outline: outlineDraft } : historyReading, selected.understanding],
            [uiText("剧本生成建议"), guidanceRows, selected.script_guidance],
            [uiText("剧本"), script ?? adoptedScript, selected.structured_script],
            [uiText("人工决定"), comparedDecisions, selected.manual_decisions],
          ] as const).map(([name, mine, theirs]) => (
            <section key={name}>
              <strong>{name}</strong>
              {JSON.stringify(mine) !== JSON.stringify(theirs) && <Tag color="orange">{uiText("有差异")}</Tag>}
              <div className="chapter-compare grid grid-cols-2 gap-4">
                {([ [uiText("当前"), mine], [uiText("记录"), theirs] ] as const).map(([label, value]) =>
                  <label key={label}>{label}
                    <Input.TextArea readOnly aria-label={label + ' · ' + name} className="chapter-editor-text"
                      autoSize={{ minRows: 1, maxRows: 8 }}
                      value={typeof value === 'string' ? value : JSON.stringify(value, null, 2)} />
                  </label>)}
              </div>
            </section>
          ))}
        </>}
      </Modal>
    </>
  )
}
