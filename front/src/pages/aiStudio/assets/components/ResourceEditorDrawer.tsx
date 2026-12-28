import { useActorNameConflict } from './useActorNameConflict'
import { useActorCopyName } from './useActorCopyName'
import { photoAngles } from './ActorPhotoComparison'
import { useLookSettings } from './useLookSettings'
import { ActorLibraryReview, type ActorReviewEntry } from './ActorLibraryReview'
import { ActorCopyPhotos, ActorCopyReview, useActorCopyReview } from './ActorCopyReview'
import { ActorRelation } from './ActorRelation'
import { ActorDerivation } from './ActorDerivation'
import { personChanges, personDrafts, personDraftScope, type PersonDraft, type Fields } from './personDraft'
import { readWorkDraft, removeWorkDraft, writeWorkDraft } from '../../../../store/workDraft'
import { useUiText } from '../../../../uiText'
import { PageAccessUnavailable } from '../../../../store/usePageAccess'
import { useContext, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { PlusOutlined, ReloadOutlined, CloseOutlined } from '@ant-design/icons'
import { Link, useSearchParams } from 'react-router-dom'
import type { InputRef } from 'antd'
import { Alert, Button, Collapse, Input, Image, Checkbox, Tag, Space, Tabs, Modal, Select, Dropdown, Tooltip, message } from 'antd'
import { ApiError, StudioCharacterLooksService, LlmService, FilmService, StudioProjectsService, StudioEntitiesService, StudioGenerationPromptsService, type AssetViewAngle, type BorrowedLookRead, type CharacterLookRead, type DraftAssetPromptRenderBody, type RenderedPromptSnapshot, type AssetPromptReference, type AssetImagePromptRenderBody, type TaskOutputHistoryRead } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { ProjectVisualStyleAndStyleFields } from '../../project/ProjectVisualStyleAndStyleFields'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { AssetDetailLeaveGuard } from './AssetDetailLeaveGuard'
import { ASSET_FIELDS, OVERVIEW_FIELDS, AssetFactsFields, pickAssetFacts, type AssetFacts } from './AssetFactsFields'
import { ResourceReferencePage } from './ResourceReferencePage'
import { buildFileDownloadUrl } from '../utils'
import { resolveReferencePictures } from '../referenceSelection'
import { profileSnapshot, readResourceImages, type ResourcePicture as Picture } from '../resourceImages'
import { assetAdapters } from '../assetAdapters'
import { useWorkspaceDraft, useWorkspaceDraftStatus } from '../../directing/WorkspaceDrafts'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { ResourceAnalysis } from './ResourceAnalysis'
import { useTaskUiStore } from '../../components/taskUiStore'
import { ResourceImage } from './ResourceImage'
import { ResourceEditorFrame } from './ResourceEditorFrame'
import { AssetGenerationDialog } from './AssetGenerationDialog'
import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import { useActorTrial } from './useActorTrial'
import { ActorPortraitUpload } from './ActorPortraitUpload'
import { CharacterLooks } from './CharacterLooks'
import { views, AssetFields, AssetPictures, AssetDetailLayout, CharacterFields } from './AssetDetailPanels'
import { ActingRoles } from './ActingRoles'
import { DefaultActor } from './DefaultActor'
import './resourceEditor.css'

export type ResourceKind = 'actor' | 'character' | 'scene' | 'prop' | 'costume'
const angles = [{ value: 'FRONT', label: '正面' }, { value: 'LEFT', label: '侧面' }, { value: 'TOP', label: '俯视' }, { value: 'BACK', label: '背面' }] as const
type Angle = AssetViewAngle
const labels: Record<ResourceKind, string> = { actor: '演员', character: '制作角色', scene: '场景', prop: '道具', costume: '服装' }
const displayFields = [
  ['framing_instruction', '构图'], ['background_instruction', '背景'], ['lighting_instruction', '灯光'],
  ['visible_detail_instruction', '细节强调'], ['negative_prompt', '排除内容'],
] as const


function SavedReferenceImage({ fileId }: { fileId: string }) {
  const uiText = useUiText()
  const [failed, setFailed] = useState(false)
  if (failed) return <span role="alert" className="resource-load-error">{uiText("参考图不可用，请核对或重新选择")}</span>
  return <Image width={64} height={64} src={buildFileDownloadUrl(fileId)} onError={() => setFailed(true)} />
}

type GenerationState = { taskId?: string; status: string; error?: string; slotId?: number; candidate?: boolean; originalFile?: string }
export type Resource = AssetFacts & { can_update_actor?: boolean; can_publish_actor?: boolean; can_derive_actor?: boolean; derived_from_id?: string; derived_from_name?: string; visual_style?: '现实' | '动漫' | null; style?: string | null; tags?: string[]; default_actor_id?: string | null; id: string; name: string; description?: string; references?: AssetPromptReference[]; project_id?: string | null; source_character_id?: string | null; details_editable?: boolean; library_copy_id?: string | null; origin?: string; source_kind?: string | null; source_id?: string | null }
type Props = {
  initialLook?: CharacterLookRead
  initialEditImage?: CharacterLookRead['images'][number]
  initialRemakeSource?: CharacterLookRead
  initialTrialActorId?: string
  generationContext?: (defaultActorId?: string | null, count?: number) => ReactNode
  forCasting?: boolean; drawer?: boolean; inline?: boolean; fullDetails?: boolean; renderToolbar?: (children: ReactNode) => ReactNode
  open: boolean; kind: ResourceKind; projectId?: string; assetId?: string; initialPage?: 'editor' | 'publish'
  seed?: { actorId?: string; name?: string; description?: string; visual_style?: '现实' | '动漫'; style?: string }
  onClose: () => void; onSaved?: (resource: Resource) => void | Promise<void>
  onMainImageSaved?: () => void
  objectKind?: 'character' | 'scene' | 'prop'
  onKindChange?: (kind: 'character' | 'scene' | 'prop', name: string, description: string) => void
}

function needsDetailConfirmation(value?: Resource) {
  return !!value?.origin && value.origin !== 'created' && !value.details_editable
}

/** 核权中断时卸载人物编辑器及其弹层，恢复后重读正式资料，由本人决定是否恢复本机稿。 */
export function ResourceEditorDrawer(props: Props) {
  const unavailable = useContext(PageAccessUnavailable)
  if (unavailable && (props.kind === 'actor' || props.kind === 'character')) return null
  return <ResourceEditor {...props} />
}

/** 新建和详情共用对象草稿，定妆照生成设置与角色设定分别暂存。 */
function ResourceEditor({ initialLook, initialEditImage, initialRemakeSource, initialTrialActorId, generationContext, forCasting, open, kind, projectId, assetId, seed, onClose, onSaved, onMainImageSaved, objectKind, onKindChange, initialPage = 'editor', drawer, inline, fullDetails = false, renderToolbar }: Props) {
  const uiText = useUiText()
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const changed = () => setMobile(query.matches)
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  const { options, defaultVisualStyle, getDefaultStyle } = useProjectStyleOptions()
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadRetry, setLoadRetry] = useState(0)
  const initialOptions = useRef({ seed, defaultVisualStyle, getDefaultStyle })
  initialOptions.current = { seed, defaultVisualStyle, getDefaultStyle }
  const serverTasks = useTaskUiStore(state => state.serverItems)
  const [deriving, setDeriving] = useState(false)
  const [managedActor, setManagedActor] = useState<string>()
  const [castUnavailable, setCastUnavailable] = useState(false)
  const [actorEditor, setActorEditor] = useState<{ id?: string }>()
  const [actingRole, setActingRole] = useState<string>()
  const [creatingRole, setCreatingRole] = useState(false)
  const [draftActor, setDraftActor] = useState<string | null>(null)
  const [resource, setResource] = useState<Resource>()
  const [openingDetails, setOpeningDetails] = useState(false)
  const openingUnsaved = openingDetails && !resource?.details_editable
  const converted = resource?.origin === 'project' && resource.source_kind === 'character'
  const [sourceRole, setSourceRole] = useState<Resource>()
  useEffect(() => {
    setSourceRole(undefined)
    const id = resource?.source_character_id
    if (!id || !open) return
    let active = true
    void StudioEntitiesApi.get('character', id).then(({ data }) => {
      if (active && data?.id === id && data.library_copy_id === resource.id) setSourceRole(data as Resource)
    }).catch(() => { /* 原项目无法读取时仍可维护库演员。 */ })
    return () => { active = false }
  }, [open, resource?.id, resource?.source_character_id])
  const imageBased = needsDetailConfirmation(resource) && !openingDetails
  const detailsLocked = imageBased && (resource?.origin === 'upload' || kind === 'actor')
  const [name, setName] = useState('')
  const nameConflict = useActorNameConflict(name, setName, resource?.project_id ?? projectId, resource?.id)
  const [description, setDescription] = useState('')
  const [facts, setFacts] = useState<AssetFacts>({})
  const [tags, setTags] = useState<string[]>([])
  const [visualStyle, setVisualStyle] = useState<'现实' | '动漫' | null>('现实')
  const [style, setStyle] = useState<string | null>('真人都市')
  const nameInput = useRef<InputRef>(null)
  const sectionScroll = useRef<Record<string, number>>({})
  const [section, setSection] = useState('settings')
  const [page, setPage] = useState<'editor' | 'generation' | 'references' | 'adopt' | 'publish'>(initialPage)
  const isDrawer = drawer || !assetId || initialPage === 'publish' && page === 'publish'
  const showingEditor = open && !managedActor && !castUnavailable
  const drawerId = useId()
  const fullDetail = (!assetId || !inline || fullDetails) && initialPage === 'editor'
  const [drawerBody, setDrawerBody] = useState<HTMLElement | null>(null)
  const [detailCompact, setDetailCompact] = useState(() => window.matchMedia('(max-width:1199px), (max-height:739px)').matches)
  useEffect(() => {
    if (!fullDetail || !showingEditor || page === 'publish') return
    const body = isDrawer ? drawerBody : document.getElementById(drawerId)?.querySelector<HTMLElement>('.resource-editor-body')
    if (!body) return
    const container = isDrawer ? null : body.closest<HTMLElement>('.project-workbench-content, .management-panel')
    const update = () => {
      if (container) {
        const available = Math.max(0, container.getBoundingClientRect().bottom - body.getBoundingClientRect().top - container.scrollTop - parseFloat(getComputedStyle(container).paddingBottom))
        body.style.height = `${available}px`
        setDetailCompact(container.clientWidth < 960 || available < 600)
      } else setDetailCompact(window.innerWidth < 1200 || window.innerHeight < 740 || isDrawer && (body.clientWidth < 960 || body.clientHeight < 600))
    }
    const observer = new ResizeObserver(update)
    observer.observe(container ?? (isDrawer ? body : document.documentElement))
    const toolbar = body.parentElement?.querySelector('.app-page-toolbar') ?? document.querySelector('.project-content-toolbar')
    if (toolbar) observer.observe(toolbar)
    window.addEventListener('resize', update); update()
    return () => { observer.disconnect(); window.removeEventListener('resize', update); body.style.height = '' }
  }, [fullDetail, showingEditor, drawerId, assetId, kind, page, isDrawer, drawerBody])
  const [imageModels, setImageModels] = useState<{id:string;name:string}[]>([])
  const lookReceipts = useRef(new Map<string, string>())
  const [batchActor, setBatchActor] = useState<string | null>(null)
  const [generationLook, setGenerationLook] = useState<CharacterLookRead>()
  const defaultModel = useRef<string>()
  const [selectedModel, setSelectedModel] = useState<string>()
  const [modelsFailed, setModelsFailed] = useState(false)
  const [references, setReferences] = useState<AssetPromptReference[]>([])
  const [purpose, setPurpose] = useState<'subject' | 'costume' | 'prop'>('subject')
  const [pickerReturn, setPickerReturn] = useState<'editor' | 'generation'>('editor')
  const [resourcePublishName, setPublishName] = useState('')
  const [adoptionIndex, setAdoptionIndex] = useState<number>()
  const [generation, setGeneration] = useState<AssetImagePromptRenderBody>({})
  const acceptedAngles = useRef(new Set<Angle>())
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const normalGenerationConfig = useRef<AssetImagePromptRenderBody>({})
  const [editingGeneration, setEditingGeneration] = useState<AssetImagePromptRenderBody>({})
  const [editingAngles, setEditingAngles] = useState<Angle[]>(['FRONT'])
  useEffect(() => { if (fullDetail && editingGeneration.mode !== 'edit') normalGenerationConfig.current = editingGeneration }, [fullDetail, editingGeneration])
  const loadEpoch = useRef(0)
  const [selectedAngles, setSelectedAngles] = useState<Angle[]>(['FRONT'])
  const [modelName, setModelName] = useState<{ name: string } | '读取中' | '尚未配置' | '读取失败' | '模型名称不可用'>('读取中')
  const [modelRetry, setModelRetry] = useState(0)
  const [newLook, setNewLook] = useState(false)
  const [remakeImages, setRemakeImages] = useState<CharacterLookRead['images']>([])
  const [loans, setLoans] = useState<BorrowedLookRead[]>([])
  const loanCharacter = generationLook?.character_id
  useEffect(() => {
    setLoans([])
    if (!open || !loanCharacter) return
    const request = StudioCharacterLooksService.listBorrowedLookImages({ characterId: loanCharacter })
    request.then(({ data }) => setLoans(data ?? [])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [open, loanCharacter])
  const [borrowedPurposes, setBorrowedPurposes] = useState(new Map<AssetPromptReference, string>())
  const [roleNote, setRoleNote] = useState('')
  const [lookNote, setLookNote] = useState('')
  const [appearance, setAppearance] = useState('')
  const [supplementSources, setSupplementSources] = useState<CharacterLookRead['images']>()
  const [actorDecided, setActorDecided] = useState(false)
  const [trialActorId, setTrialActorId] = useState<string>()
  const remakeActor = trialActorId || (generationLook && !generationLook.images.length && generationLook.derived_from?.remake_actor_id)
  const identities = editingGeneration.references?.filter(ref => ref.role === 'identity')
  const missingProfile = !!remakeActor && (batchActor !== remakeActor || !identities?.length ||
    identities.some(ref => ref.source_kind !== 'actor' || ref.source_id !== remakeActor || !ref.source_image_id))
  const needsDecision = !!supplementSources && !actorDecided
  const lookDecision = useMemo(() => ({
    actual_actor_id: batchActor,
    in_place_trial: trialActorId ? true : undefined,
    supplement_sources: supplementSources?.map(image => ({ image_id: image.id, actor_id: image.actual_actor?.id ?? null })),
  }), [batchActor, trialActorId, supplementSources])
  const generationInputs = useMemo(() => {
    const ordered = [
      ...(supplementSources ?? []).map(image => ({ file_id: image.file_id, role: 'design' as const })),
      ...(editingGeneration.references ?? []),
    ]
    const files = [...new Set(ordered.map(item => item.file_id))]
    const purposes = ordered.flatMap(ref => borrowedPurposes.has(ref)
      ? ['图 ' + (files.indexOf(ref.file_id) + 1) + ' 造型参考：' + borrowedPurposes.get(ref)] : [])
    return {
      ...editingGeneration,
      ...(supplementSources?.length && { references: ordered }),
      ...((appearance || roleNote || lookNote || purposes.length) && {
        additional_instruction: [
          ...purposes,
          appearance && '演员外貌：' + appearance,
          roleNote && '本次角色要求：' + roleNote,
          lookNote && '本次造型说明：' + lookNote,
          editingGeneration.additional_instruction,
        ].filter(Boolean).join('\n'),
      }),
    }
  }, [borrowedPurposes, appearance, roleNote, lookNote, editingGeneration, supplementSources])
  const [profileBusy, setProfileBusy] = useState(false)
  const [originalActor, setOriginalActor] = useState<string>()
  const recommendProfile = newLook || !!originalActor || (!!trialActorId && page !== 'editor')
  const pendingLookId = recommendProfile ? generationLook?.id : undefined
  // 为首图和明确原演员的补图推荐一次档案照，手动移除或改图后不随重渲染补回。
  useEffect(() => {
    if (!open || !pendingLookId || !batchActor) {
      setProfileBusy(false)
      return
    }
    let active = true
    setProfileBusy(true)
    readResourceImages('actor', batchActor).then(rows => {
      if (!active) return
      const [photo] = resolveReferencePictures(rows, ['FRONT'])
      if (!photo?.file_id) return
      const ref: AssetPromptReference = { file_id: photo.file_id, role: 'identity', source_kind: 'actor',
        source_id: batchActor, source_image_id: photo.id, view_angle: photo.view_angle === 'UNKNOWN' ? undefined : photo.view_angle }
      setEditingGeneration(value => ({ ...value, references: [ref, ...(value.references ?? []).filter(item => item.file_id !== ref.file_id)] }))
    }).catch(reason => { if (active) setError(apiErrorMessage(reason)) })
      .finally(() => { if (active) setProfileBusy(false) })
    return () => { active = false }
  }, [batchActor, pendingLookId, open])
  const [showPreview, setShowPreview] = useState(false)
  const [previews, setPreviews] = useState<Partial<Record<Angle, RenderedPromptSnapshot>>>({})
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [previewRetry, setPreviewRetry] = useState(0)
  const [editingImage, setEditingImage] = useState<Picture | CharacterLookRead['images'][number]>()
  const [candidates, setCandidates] = useState<{ fileId: string; angle: Angle; originalFile?: string }[]>([])
  const [images, setImages] = useState<Picture[]>([])
  const [imageError, setImageError] = useState('')
  const [browsingAngle, setBrowsingAngle] = useState('FRONT')
  const [tasks, setTasks] = useState<Partial<Record<Angle, GenerationState>>>({})
  const [generating, setGenerating] = useState(false)
  const generationLock = useRef(false)
  const [savedActions, setSavedActions] = useState<string[]>([])
  const rememberSave = (action: string) => setSavedActions(current => current.includes(action) ? current : [...current, action])
  const recordSave = (action: string) => {
    rememberSave(action)
    void message.success(uiText("{{action}}已保存", { action }))
  }
  const savedResource = useRef<Resource>()
  const [baseline, setBaseline] = useState('')
  const [analysisRequest, setAnalysisRequest] = useState(0)
  const [analysisError, setAnalysisError] = useState('')
  const [analysisCompleted, setAnalysisCompleted] = useState(false)
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const [analysisCancelling, setAnalysisCancelling] = useState(false)
  const analysisCancel = useRef<() => Promise<boolean>>(async () => false)
  const onAnalysisState = useCallback((state: { busy: boolean; cancelling: boolean; cancel: () => Promise<boolean>; completed: boolean; error: string }) => {
    setAnalysisError(state.error); setAnalysisCompleted(state.completed); setAnalysisBusy(state.busy); setAnalysisCancelling(state.cancelling); analysisCancel.current = state.cancel
  }, [])
  const [busy, setBusy] = useState(false)
  const [followupPending, setFollowupPending] = useState(false)
  const [error, setError] = useState('')
  const [closeRequested, setCloseRequested] = useState(false)
  const lock = useRef(false)
  const draftId = useRef(crypto.randomUUID())
  const title = resource?.name ?? (assetId ? uiText("{{label}}详情", { label: uiText(labels[kind]) }) : uiText("新建{{label}}", { label: uiText(labels[kind]) }))
  // 当前 rc-drawer 版本不透传 aria-label，给实际 dialog 补齐可访问名称。
  useEffect(() => { document.getElementById(drawerId)?.setAttribute('aria-label', title) }, [drawerId, title])
  const payload = useMemo(() => imageBased ? { name: name.trim() } : ({ name: name.trim(), ...(kind === 'character' ? { description } : { ...facts, supplementary_info: description }),
    ...(kind === 'actor' ? { tags } : {}), visual_style: visualStyle, style, references }), [tags, name, description, facts, visualStyle, style, kind, references, imageBased])
  useEffect(() => {
    if (!open || page !== 'generation' || !showPreview) return
    let active = true
    setPreviewBusy(true); setPreviewError('')
    const timer = window.setTimeout(() => {
      const requested = editingGeneration.mode === 'edit' && editingImage ? [editingImage.view_angle as Angle] : editingAngles.length ? editingAngles : ['FRONT'] as Angle[]
      // 套内任务始终以正式角色为底稿。本次明确带入的文字通过角色要求传递。
      const preview = generationLook && resource ? {
        name: resource.name, description: resource.description ?? undefined,
        style: resource.style, visual_style: resource.visual_style,
      } : payload
      const draftStyles = 'style' in preview
        ? { visual_style: preview.visual_style ?? undefined, style: preview.style ?? undefined }
        : {}
      void Promise.all(requested.map(async angle => {
        const response = await StudioGenerationPromptsService.renderDraftAssetImagePromptApiV1StudioGenerationPromptsAssetsDraftRenderPost({ requestBody: {
          ...generationInputs, asset_type: kind, view_angle: angle,
          ...(kind === 'character' && fullDetail ? { look_id: generationLook?.id, model_id: selectedModel, ...lookDecision } : {}),
          ...(editingGeneration.mode === 'edit' && editingImage ? typeof editingImage.id === 'string' ? { look_image_id: editingImage.id } : { image_id: editingImage.id } : {}),
          resource: { id: resource?.id ?? draftId.current, ...preview, ...draftStyles, ...((resource ? resource.project_id : projectId) ? { project_id: resource ? resource.project_id : projectId } : {}) } as DraftAssetPromptRenderBody['resource'],
        } })
        if (!response.data) throw new Error(uiText("预览结果缺失"))
        return [angle, response.data] as const
      })).then(entries => { if (active) setPreviews(Object.fromEntries(entries)) })
        .catch(cause => { if (active) setPreviewError(uiText(apiErrorMessage(cause))) })
        .finally(() => { if (active) setPreviewBusy(false) })
    }, 300)
    return () => { active = false; window.clearTimeout(timer) }
  }, [uiText, open, page, showPreview, payload, generationInputs, editingGeneration, editingAngles, editingImage, previewRetry, kind, projectId, resource, fullDetail, selectedModel, generationLook, lookDecision])
  useEffect(() => {
    if (!open || page !== 'generation') return
    let active = true
    setModelName('读取中')
    void LlmService.getModelSettingsApiV1LlmModelSettingsGet().then(async response => {
      const id = response.data?.default_image_model_id
      if (!id) { if (active) setModelName('尚未配置'); return }
      const model = await LlmService.getModelApiV1LlmModelsModelIdGet({ modelId: id })
      if (active) setModelName(typeof model.data?.name === 'string' ? { name: model.data.name } : '模型名称不可用')
    }).catch(() => { if (active) setModelName('读取失败') })
    return () => { active = false }
  }, [open, page, modelRetry])
  useEffect(() => {
    if (!fullDetail || !open) return
    let active = true
    setSelectedModel(undefined); setImageModels([]); setModelsFailed(false)
    void Promise.all([LlmService.getModelSettingsApiV1LlmModelSettingsGet(), LlmService.listModelsApiV1LlmModelsGet({ category: 'image', page: 1, pageSize: 100 })])
      .then(([settings, models]) => { if (active) { setImageModels(models.data?.items ?? []); defaultModel.current = settings.data?.default_image_model_id ?? undefined; setSelectedModel(defaultModel.current) } })
      .catch(() => { if (active) setModelsFailed(true) })
    return () => { active = false }
  }, [fullDetail, open, projectId, kind, assetId, modelRetry])
  const serialized = JSON.stringify(payload)
  const creatingWithActor = kind === 'character' && !resource && !!draftActor
  const reviewDrafts = useRef(new Map<string, ActorReviewEntry[]>())
  const [reviewDirty, setReviewDirty] = useState(false)
  const trackReview = useCallback((key: string, entries: ActorReviewEntry[]) => {
    if (entries.length) reviewDrafts.current.set(key, entries)
    else reviewDrafts.current.delete(key)
    setReviewDirty(reviewDrafts.current.size > 0)
  }, [])
  const discardEditing = () => {
    for (const key of reviewDrafts.current.keys()) removeWorkDraft(key)
    reviewDrafts.current.clear()
    setReviewDirty(false)
    clearDraft()
  }
  const dirty = creatingWithActor || openingDetails && !resource?.details_editable || !!baseline && serialized !== baseline

  const [lookId, setLookId] = useState('')
  const [draftScope, setDraftScope] = useState('')
  const [recoverable, setRecoverable] = useState<PersonDraft[]>([])
  const [conflicts, setConflicts] = useState<Fields>({})
  const [refreshVersion, setRefreshVersion] = useState(0)
  const personSettings = (value: Resource & Fields): Fields & { references: AssetPromptReference[] } => ({
    name: value.name.trim(),
    ...(kind === 'character' ? { description: value.description ?? '' } :
      { ...pickAssetFacts('actor', value), supplementary_info: value.supplementary_info ?? '', tags: value.tags ?? [] }),
    visual_style: value.visual_style, style: value.style, references: value.references ?? [],
  })
  const comparison = openingUnsaved && resource ? JSON.stringify(personSettings(resource)) : baseline
  const applyFields = (fields: Fields) => {
    setName(fields.name ?? '')
    if (!('style' in fields)) return
    setDescription((kind === 'character' ? fields.description : fields.supplementary_info) ?? '')
    setTags(fields.tags ?? [])
    if (kind === 'actor') setFacts(pickAssetFacts('actor', fields))
    setVisualStyle(fields.visual_style ?? null)
    setStyle(fields.style ?? null)
  }
  // 未核对的字段保留修改前的依据，刷新后仍须明确选择。
  const pending = () => {
    const diff = personChanges(comparison, serialized)
    return { ...diff, original: { ...diff.original, ...conflicts } }
  }
  const reconcile = (latest: Resource | undefined, draft: Pick<PersonDraft, 'changes' | 'original' | 'reselect'>) => {
    const saved = latest ? personSettings(latest) : JSON.parse(baseline)
    if (latest) {
      savedResource.current = latest
      setResource(latest)
      setReferences(saved.references)
      setReferenceNames({})
      setRefreshVersion(version => version + 1)
      setBaseline(JSON.stringify(needsDetailConfirmation(latest)
        ? { name: latest.name } : saved))
    }
    const disputed = Object.entries(draft.changes).filter(([key, value]) => {
      const current = JSON.stringify(saved[key])
      return current !== JSON.stringify(value) && current !== JSON.stringify(draft.original[key as keyof Fields])
    })
    setConflicts(Object.fromEntries(disputed.map(([key]) => [key, draft.original[key as keyof Fields]])))
    applyFields({ ...saved, ...draft.changes })
    if (draft.reselect) void message.warning(uiText('未保存的图片需重新选择'))
  }
  const decide = (key: string, useSaved: boolean) => {
    setError('')
    if (useSaved && resource) applyFields({ ...payload, [key]: personSettings(resource)[key as keyof Fields] })
    setConflicts(previous => Object.fromEntries(Object.entries(previous).filter(([field]) => field !== key)))
  }
  const activeDraft = useRef('')
  const clearDraft = useCallback(() => {
    if (!activeDraft.current) return
    try { removeWorkDraft(activeDraft.current) }
    catch { void message.warning(uiText('无法清理本机草稿')) }
    activeDraft.current = ''
  }, [uiText])
  useEffect(() => {
    if (!open || !baseline || !draftScope || loadFailed) return
    if (!dirty) { clearDraft(); return }
    const diff = personChanges(comparison, serialized)
    Object.assign(diff.original, conflicts)
    if (!Object.keys(diff.changes).length && !creatingWithActor && !openingUnsaved && !diff.reselect) { clearDraft(); return }
    activeDraft.current ||= draftScope + draftId.current
    try {
      writeWorkDraft(activeDraft.current, { ...diff, lookId, actorId: creatingWithActor ? draftActor : null, opening: openingUnsaved, updated: Date.now() })
    } catch { void message.warning(uiText('无法暂存到本机，请及时保存')) }
  }, [open, baseline, comparison, conflicts, clearDraft, serialized, lookId, draftScope, loadFailed, dirty, creatingWithActor, draftActor, openingUnsaved, uiText])

  const recover = async (entry: PersonDraft) => {
    if (busy || lock.current || dirty) return
    const epoch = loadEpoch.current
    lock.current = true
    setBusy(true)
    try {
      let latest: Resource | undefined
      if (resource) {
        const current = await StudioEntitiesApi.get(kind, resource.id)
        if (!current.data || current.data.project_id !== resource.project_id) throw new Error()
        latest = current.data as Resource
      }
      const scope = await personDraftScope(kind, resource?.project_id ?? projectId, resource?.id)
      if (epoch !== loadEpoch.current) return
      if (scope !== draftScope) throw new Error()
      const draft: PersonDraft = readWorkDraft(entry.draftKey)
      if (!draft || draft.updated !== entry.updated) throw new Error()
      let actorId = draft.actorId
      if (actorId) {
        try {
          const { data } = await StudioEntitiesApi.get('actor', actorId)
          if (!data || data.project_id !== projectId) actorId = null
        } catch (reason) {
          if (!(reason instanceof ApiError && [403, 404].includes(reason.status))) throw reason
          actorId = null
        }
      }
      if (epoch !== loadEpoch.current) return
      if (draft.actorId && !actorId) void message.warning(uiText('原待选演员已不可用，请重新选择'))
      activeDraft.current = draft.draftKey
      if (!assetId) {
        draftId.current = draft.draftKey.slice(scope.length) as ReturnType<typeof crypto.randomUUID>
        setDraftActor(actorId)
      }
      if (kind === 'character' && latest && draft.lookId) setProfileLook({ id: draft.lookId, character_id: latest.id })
      setOpeningDetails(draft.opening)
      reconcile(latest, draft)
      if (latest && kind === 'actor') void reloadImages(latest.id)
      setRecoverable(previous => previous.filter(item => item.draftKey !== draft.draftKey))
    } catch {
      if (epoch === loadEpoch.current) {
        setRecoverable([])
        setDraftScope('')
        setError(uiText('暂时无法恢复本机草稿，请重新打开核实'))
      }
    } finally {
      if (epoch === loadEpoch.current) { lock.current = false; setBusy(false) }
    }
  }

  useEffect(() => {
    if (!open) return
    let active = true
    const epoch = ++loadEpoch.current
    const { seed, defaultVisualStyle, getDefaultStyle } = initialOptions.current
    setBusy(true); lock.current = true; setLoadFailed(false); setFollowupPending(false)
    setProfileLook(undefined)
    setLookId('')
    draftId.current = crypto.randomUUID()
    activeDraft.current = ''
    setDraftScope('')
    setConflicts({})
    setRecoverable([])
    setDeriving(false)
    setActorEditor(undefined)
    setCreatingRole(false)
    setActingRole(undefined)
    setManagedActor(undefined)
    setRelation(undefined)
    setCastUnavailable(false)
    setDraftActor(kind === 'character' && !assetId ? seed?.actorId ?? null : null)
    normalGenerationConfig.current = {}
    setGenerationLook(undefined)
    setTrialActorId(undefined)
    setNewLook(false)
    setRoleNote('')
    setLookNote('')
    setBorrowedPurposes(new Map())
    setOriginalActor(undefined)
    setSupplementSources(undefined)
    setAppearance('')
    setBatchActor(null)
    acceptedAngles.current.clear()
    setOpeningDetails(false)
    setAnalysisRequest(0); setAnalysisError(''); setAnalysisCompleted(false)
    setAnalysisOpen(false)
    setReferenceNames({}); setBaseline(''); setName(''); setDescription(''); setFacts({}); setReferences([]);
    setNewTrial(false)
    setSavedActions([])
    reviewDrafts.current.clear()
    setReviewDirty(false)
    setUpdatingCopy(undefined)
    setResource(undefined); savedResource.current = undefined; setImages([]); setCandidates([]); setEditingImage(undefined); setTasks({}); setGeneration({}); setEditingGeneration({}); setEditingAngles(['FRONT']); setShowPreview(false); setSelectedAngles(['FRONT']); setPage(initialPage); setError(''); setCloseRequested(false)
    const initialVisual = seed?.visual_style ?? defaultVisualStyle as '现实' | '动漫'
    const initial = { name: seed?.name ?? '', description: seed?.description ?? '', visualStyle: initialVisual as '现实' | '动漫' | null,
      style: (seed?.style ?? getDefaultStyle(initialVisual)) as string | null, facts: {} as AssetFacts, tags: [] as string[], references: [] as AssetPromptReference[] }
    const load = async () => {
      if (projectId) {
        try {
          const response = await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
          if (response.data) {
            initial.visualStyle = seed?.visual_style ?? response.data.visual_style ?? initial.visualStyle
            initial.style = seed?.style ?? response.data.style
          }
        } catch { /* 项目默认值不可读时保留可编辑的当前默认值，保存仍会验证项目。 */ }
      }
      if (assetId) {
        const response = await StudioEntitiesApi.get(kind, assetId)
        if (!active) return
        const value = response.data as Resource & { visual_style: '现实' | '动漫' | null; style: string | null }
        if (projectId && value.project_id !== projectId) {
          setLoadFailed(true); setError(uiText("请先导入独立项目副本")); return
        }
        setResource(value); savedResource.current = value
        initial.references = value.references ?? []
        initial.tags = value.tags ?? []
        initial.name = value.name; initial.description = String(kind === 'character' ? value.description ?? '' : value.supplementary_info ?? '')
        if (!needsDetailConfirmation(value)) { initial.visualStyle = value.visual_style; initial.style = value.style }
        initial.facts = kind === 'character' ? {} : pickAssetFacts(kind, value)
      }
      if (!active) return
      if (initialPage === 'editor' && (kind === 'actor' || kind === 'character')) {
        try {
          const scope = await personDraftScope(kind, savedResource.current?.project_id ?? projectId, assetId)
          if (!active) return
          setRecoverable(personDrafts(scope))
          setDraftScope(scope)
        } catch (reason) {
          if (!active) return
          if (!(reason instanceof ApiError && reason.status === 403)) {
            setError(uiText('暂时无法核实本机草稿，重新打开后可重试'))
          }
        }
      }
      setTags(initial.tags)
      setReferences(initial.references)
      setPublishName(initial.name)
      setName(initial.name); setDescription(initial.description); setFacts(initial.facts)
      setVisualStyle(initial.visualStyle); setStyle(initial.style)
      setBaseline(JSON.stringify(assetId && needsDetailConfirmation(savedResource.current) ? { name: initial.name.trim() } : { name: initial.name.trim(), ...(kind === 'character' ? { description: initial.description }
        : { ...initial.facts, supplementary_info: initial.description }), ...(kind === 'actor' ? { tags: initial.tags } : {}), visual_style: initial.visualStyle, style: initial.style, references: initial.references }))
    }
    void load().catch(reason => {
      if (!active) return
      setLoadFailed(true)
      setError(kind === 'actor' && reason instanceof ApiError && reason.status === 403
        ? uiText("无权查看演员档案") : uiText("读取对象失败，输入已保留，请重试"))
    })
      .finally(() => { if (active) { setBusy(false); lock.current = false } })
    return () => { active = false; loadEpoch.current = epoch + 1 }
  }, [uiText, open, assetId, kind, initialPage, projectId, loadRetry])

  const save = async (adoptReference?: AssetPromptReference) => {
    if (lock.current || loadFailed || castUnavailable || analysisBusy) return false
    if (Object.keys(conflicts).length) { setError(uiText('请先核对冲突的设定')); return false }
    if (!payload.name) { setSection('settings'); setError(uiText("请输入名称")); requestAnimationFrame(() => nameInput.current?.focus()); return false }
    lock.current = true; setBusy(true); setError('')
    nameConflict.clear()
    try {
      let response
      if (resource) {
        const diff = personChanges(comparison, serialized, kind === 'actor' && openingUnsaved)
        const update = kind === 'actor' || kind === 'character'
          ? { ...diff.changes, expected_settings: diff.original, ...(!lasting && diff.reselect ? { references, expected_references: JSON.parse(comparison).references ?? [] } : {}) }
          : payload
        response = await StudioEntitiesApi.update(kind, resource.id, {
          ...update, ...(openingDetails ? { details_editable: true } : {}),
        })
      }
      else {
        try { response = await StudioEntitiesApi.create(kind, { id: draftId.current, ...payload,
          ...(kind === 'character' && draftActor ? { default_actor_id: draftActor } : {}),
          ...(projectId ? { project_id: projectId } : {}), ...(adoptReference ? { adopt_reference: adoptReference } : {}) }) }
        catch (cause) {
          if (kind === 'character' || kind === 'actor') throw cause
          let existing
          try { existing = await StudioEntitiesApi.get(kind, draftId.current) } catch { throw cause }
          if (!existing.data || (existing.data.project_id ?? undefined) !== projectId) throw cause
          response = await StudioEntitiesApi.update(kind, draftId.current, payload)
          if (adoptReference) await StudioEntitiesService.adoptEntityReferenceMainApiV1StudioEntitiesEntityTypeEntityIdAdoptReferenceMainPost({
            entityType: kind, entityId: draftId.current, requestBody: { reference: adoptReference },
          })
        }
      }
      if (resource && adoptReference) {
        await StudioEntitiesService.adoptEntityReferenceMainApiV1StudioEntitiesEntityTypeEntityIdAdoptReferenceMainPost({
          entityType: kind, entityId: resource.id, requestBody: { reference: adoptReference },
        })
        onMainImageSaved?.()
        await reloadImages(resource.id)
      }
      if (!response.data) throw new Error(uiText("对象保存失败"))
      const next = response.data as Resource
      clearDraft()
      if (!resource && draftScope) {
        setDraftScope('')
        setRecoverable([])
        try {
          setDraftScope(await personDraftScope(kind, next.project_id ?? undefined, next.id))
        } catch { void message.warning(uiText('暂时无法核实本机草稿，重新打开后可重试')) }
      }
      if (resource && (kind === 'actor' || kind === 'character')) reconcile(next, { changes: {}, original: {} })
      else { setResource(next); savedResource.current = next; setBaseline(serialized) }
      setPage('editor')
      try { await onSaved?.(next); setFollowupPending(false) }
      catch { setFollowupPending(true); setError(uiText("对象已保存，但场次关联或列表刷新未完成；请重试保存，不会重复创建对象")); return false }
      return true
    } catch (cause) {
      if (kind === 'actor' && await nameConflict.check(cause)) return false
      if (resource && cause instanceof ApiError && cause.status === 409 && (kind === 'actor' || kind === 'character')) {
        const current = await StudioEntitiesApi.get(kind, resource.id).catch(() => null)
        if (current?.data && savedResource.current?.id === resource.id && current.data.project_id === resource.project_id) {
          reconcile(current.data as Resource, pending())
        }
      }
      setError(uiText(apiErrorMessage(cause)))
      return false
    }
    finally { lock.current = false; setBusy(false) }
  }
  // 定妆照独立保存，离开页面时与角色档案共用一个路由拦截器。
  const [locationParams] = useSearchParams()
  const requestedLook = kind === 'character' && fullDetail && locationParams.has('file') ? locationParams.get('look') : null
  const [lookPanel, setLookPanel] = useState<HTMLDivElement | null>(null)
  const [profileLook, setProfileLook] = useState<Pick<CharacterLookRead, 'id' | 'character_id'>>()
  const [looksOpen, setLooksOpen] = useState(false)
  useEffect(() => {
    if (open && requestedLook && resource?.id === assetId) setLooksOpen(true)
  }, [open, requestedLook, resource?.id, assetId])
  const [lookState, setLookState] = useState({ dirty: false, busy: false })
  const saveLook = useRef<() => Promise<boolean>>(null)
  const saveBeforeLeaving = async () => {
    if (lookState.dirty && !await saveLook.current?.()) return false
    return !dirty || await save()
  }
  const draftHost = useWorkspaceDraftStatus()
  useWorkspaceDraft({ name: `${labels[kind]}档案`, dirty: open && (dirty || reviewDirty),
    busy: open && (busy || generating || analysisBusy), save,
    saveBlockedReason: creatingWithActor ? uiText("请返回角色设定确认创建并选用，或解除待选演员。") : undefined,
    discard: () => {
      discardEditing()
      if (!baseline) return
      setDraftActor(null)
      setConflicts({})
      const saved = JSON.parse(baseline)
      if (imageBased) { setName(saved.name); return }
      setName(saved.name); setDescription(kind === 'character' ? saved.description : saved.supplementary_info)
      setFacts(kind === 'character' ? {} : pickAssetFacts(kind, saved)); setReferences(saved.references ?? [])
      setTags(saved.tags ?? [])
      setVisualStyle(saved.visual_style); setStyle(saved.style)
    },
  })
  const reloadImages = useCallback(async (id: string) => {
    const epoch = loadEpoch.current
    try {
      const rows = await readResourceImages(kind, id)
      if (epoch === loadEpoch.current && savedResource.current?.id === id) { setImages(rows); setImageError('') }
    } catch (reason) {
      if (epoch !== loadEpoch.current || savedResource.current?.id !== id) return
      if (kind === 'actor' && reason instanceof ApiError && [403, 404].includes(reason.status)) {
        setImages([])
        setImageError(reason.status === 403 ? uiText("无权查看演员档案") : uiText("档案照不可用，请重新选择图片"))
      } else setImageError(uiText("读取图片失败，档案输入已保留"))
    }
  }, [uiText, kind])
  useEffect(() => { if (open && resource?.id) void reloadImages(resource.id) }, [open, resource?.id, reloadImages])
  useEffect(() => {
    if (!open || !resource?.id || !images.length) return
    const matching = Object.values(serverTasks).filter(task => ['queued', 'running'].includes(task.status)
      && task.target_type === `${kind}_image_slot` && images.some(image => String(image.id) === task.target_id))
    if (!matching.length) return
    setTasks(current => {
      const next = { ...current }
      for (const task of matching) {
        const image = images.find(image => String(image.id) === task.target_id)!
        const angle = image.view_angle as Angle
        if (!next[angle]?.taskId) next[angle] = { taskId: task.task_id, status: task.status, slotId: image.id, candidate: true, originalFile: image.file_id ?? undefined }
      }
      return next
    })
  }, [open, resource?.id, images, serverTasks, kind])
  const loadCandidates = useCallback(async (id: string, slotId: number, angle: Angle, originalFile?: string, taskId?: string) => {
    try {
      const entries: TaskOutputHistoryRead[] = []
      let cursor: string | undefined
      do {
        const response = await FilmService.listTaskOutputsApiV1FilmTasksOutputsGet({ targetType: `${kind}_image_slot`, targetId: String(slotId), cursor })
        entries.push(...(response.data?.items ?? []).filter(output => output.file_id && (!taskId || output.task_id === taskId)))
        const next = response.data?.next_cursor ?? undefined
        if (next === cursor) break
        cursor = next
      } while (cursor)
      if (savedResource.current?.id !== id) return
      setImageError('')
      setCandidates(current => [...current, ...entries.filter(entry => !current.some(candidate => candidate.fileId === entry.file_id))
        .map(entry => ({ fileId: entry.file_id!, angle, originalFile }))])
    } catch { setImageError(fullDetail ? uiText("读取候选图片失败，请重试查看候选") : uiText("读取候选图片失败，请从图片历史重试")) }
  }, [uiText, kind, fullDetail])
  const taskState = useRef(tasks)
  taskState.current = tasks
  const activeTasks = Object.entries(tasks).filter(([, task]) => task?.taskId && ['queued', 'running'].includes(task.status))
  const activeTaskKey = activeTasks.map(([angle, task]) => `${angle}:${task!.taskId}`).join(',')
  useEffect(() => {
    if (!open || !activeTaskKey) return
    let active = true
    let polling = false
    const poll = async () => {
      if (polling) return
      polling = true
      try {
        await Promise.all(activeTaskKey.split(',').map(async entry => {
          const [angle, taskId] = entry.split(':')
          try {
            const canonical = useTaskUiStore.getState().serverItems[taskId]
            const status = canonical && !['queued', 'running'].includes(canonical.status) ? canonical.status
              : (await FilmService.getTaskStatusApiV1FilmTasksTaskIdStatusGet({ taskId })).data?.status
            if (!active || !status) return
            if (status === 'failed' || status === 'cancelled') acceptedAngles.current.delete(angle as Angle)
            setTasks(current => ({ ...current, [angle]: { ...current[angle as Angle], taskId, status, error: undefined } }))
            if (status === 'succeeded' && savedResource.current) {
              const info = taskState.current[angle as Angle]
              if (info?.candidate && info.slotId) await loadCandidates(savedResource.current.id, info.slotId, angle as Angle, info.originalFile, taskId)
              await reloadImages(savedResource.current.id)
            }
          } catch {
            if (active) setTasks(current => ({ ...current, [angle]: { ...current[angle as Angle]!, error: '读取任务状态失败，正在重试' } }))
          }
        }))
      } finally { polling = false }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [open, activeTaskKey, reloadImages, loadCandidates])
  const editSource = generationLook && editingGeneration.mode === 'edit' && editingImage && 'look_id' in editingImage
    ? editingImage : undefined
  const lookSettings = useLookSettings(draftScope, resource?.project_id ?? undefined,
    open && (page === 'generation' || page === 'references') ? generationLook : undefined, batchActor, editSource,
    { config: editingGeneration, appearance, roleNote, lookNote, angles: editingAngles, model: selectedModel }, setError)
  const generate = async (requested?: Angle[], config = generation) => {
    if (needsDecision || missingProfile || generationLock.current || analysisBusy || kind === 'actor' || (kind === 'character' && !generationLook)) return
    generationLock.current = true; setGenerating(true); setError('')
    try {
      if (!generationLook && (!resource || dirty || followupPending) && !await save()) return
      const target = savedResource.current
      if (!target) return
      const editing = config.mode === 'edit'
      if (editing && (!editingImage?.file_id || !config.edit_instruction?.trim())) { setError(uiText("请选择一张图片并填写修改要求")); return }
      const desired = editing ? [editingImage!.view_angle as Angle] : requested?.length ? requested : requested ? ['FRONT'] as Angle[] : selectedAngles.length ? selectedAngles : ['FRONT'] as Angle[]
      const selected = fullDetail ? desired.filter(angle => !acceptedAngles.current.has(angle)) : desired
      if (generationLook) {
        if (!selectedModel || !selected.length) return
        const failed: Angle[] = []
        let unconfirmed = false
        const errors: string[] = []
        // 每个角度独立受理。回执不明时保留原请求编号，避免重复生成。
        for (const view_angle of selected) {
          const input = { ...config, expected_render_id: previews[view_angle]?.render_id, model_id: selectedModel, view_angle, ...lookDecision,
            look_image_id: editing && typeof editingImage?.id === 'string' ? editingImage.id : undefined }
          const key = JSON.stringify([target.id, generationLook.id, input])
          const request_id = lookReceipts.current.get(key) ?? crypto.randomUUID()
          lookReceipts.current.set(key, request_id)
          try {
            const { data } = await StudioCharacterLooksService.generateCharacterLook({
              characterId: target.id, lookId: generationLook.id, requestBody: { ...input, request_id },
            })
            if (!data) throw new Error(uiText('任务未受理'))
            rememberSave(uiText('定妆照生成任务'))
            acceptedAngles.current.add(view_angle)
            lookReceipts.current.delete(key)
          } catch (cause) {
            if (!(cause instanceof ApiError) || cause.status >= 500) unconfirmed = true
            failed.push(view_angle)
            errors.push(uiText(angles.find(angle => angle.value === view_angle)?.label ?? view_angle) + ' · ' + apiErrorMessage(cause))
          }
        }
        if (failed.length) {
          setEditingAngles(failed)
          const notice = initialLook && unconfirmed ? '提交结果未确认，请先返回原套核对生成记录'
            : dirty ? '生成提交失败，请核对详情后重试' : '设定已保存，生成提交失败，可重试'
          setError(uiText(notice) + ' · ' + errors.join(' / '))
        } else {
          lookSettings.clear()
          setGenerationLook(undefined)
          setPage('editor')
          setLooksOpen(true)
        }
        return
      }
      if (kind === 'character') return
      let accepted = 0
      for (const angle of selected) {
        setTasks(current => ({ ...current, [angle]: { status: 'submitting' } }))
        try {
          const slot = await StudioEntitiesApi.createImage(kind, target.id, { view_angle: angle })
          const slotId = Number(slot?.data?.id)
          if (!slotId) throw new Error(uiText("图片记录创建失败"))
          const adapter = assetAdapters[kind]
          const rendered = await adapter.renderPrompt(target.id, slotId, config)
          const taskId = await adapter.createGenerationTask(target.id, slotId, { ...rendered,
            modelId: fullDetail ? selectedModel : undefined, references: config.references ?? defaultReferences(), saveAsCandidate: false })
          if (!taskId) throw new Error(uiText("任务未受理"))
          accepted++
          if (fullDetail) acceptedAngles.current.add(angle)
          setTasks(current => ({ ...current, [angle]: { taskId, slotId, status: 'queued', candidate: false, originalFile: editingImage?.file_id ?? undefined } }))
        } catch { setTasks(current => ({ ...current, [angle]: { status: 'failed', error: '生成提交失败，设定已保存，可单独重试' } })) }
      }
      await reloadImages(target.id)
      if (fullDetail && accepted === selected.length) setPage('editor')
    } finally { generationLock.current = false; setGenerating(false) }
  }
  const blockImageChoice = kind === 'actor' ? openingUnsaved : dirty
  const imageChoice = (image: Picture, primary: boolean) => {
    const choice = primary ? { is_primary: true } : { is_view_default: true }
    if (kind !== 'actor') return choice
    const previous = primary
      ? { primary: images.find(row => row.is_primary)?.id ?? null }
      : { view_default: images.find(row => row.view_angle === image.view_angle && row.is_view_default)?.id ?? null }
    return { ...choice, expected_choice: { file_id: image.file_id, view_angle: image.view_angle, ...previous } }
  }
  const setPrimary = async (image: Picture) => {
    if ((!resource || blockImageChoice || busy || generating) || analysisBusy) return false
    setBusy(true); setImageError('')
    try {
      await StudioEntitiesApi.updateImage(kind, resource.id, image.id, imageChoice(image, true))
      if (kind === 'actor') recordSave(uiText("主图"))
      onMainImageSaved?.()
      await reloadImages(resource.id)
      return true
    }
    catch { setImageError(uiText("设置主图失败，请重新读取图片后重试")); return false }
    finally { setBusy(false) }
  }
  const [savingViewDefault, setSavingViewDefault] = useState<number>()
  const correctAngle = async (image: Picture, angle: string, targetDefault?: number) => {
    if (!resource || kind !== 'actor' || blockImageChoice || busy || generating || analysisBusy) return false
    const epoch = loadEpoch.current
    const selected = (value?: string) => images.find(row => row.view_angle === value && row.is_view_default)?.id ?? null
    setBusy(true); setImageError('')
    let saved = false
    try {
      await StudioEntitiesService.updateEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdPatch({
        entityType: kind, entityId: resource.id, imageId: image.id,
        requestBody: { view_angle: angle, expected: {
          file_id: image.file_id, view_angle: image.view_angle,
          source_default: selected(image.view_angle), target_default: targetDefault ?? selected(angle),
        } },
      })
      saved = true
      if (epoch === loadEpoch.current) recordSave(uiText("视角校正"))
    } catch {
      if (epoch === loadEpoch.current) setImageError(uiText("视角校正未能确认，请核对原图和视角默认图"))
    }
    try {
      const rows = await readResourceImages(kind, resource.id)
      if (epoch !== loadEpoch.current) return false
      setImages(rows)
      return saved
    } catch {
      if (epoch === loadEpoch.current) setImageError(uiText("图片列表刷新失败，请重试读取"))
      return false
    } finally { if (epoch === loadEpoch.current) setBusy(false) }
  }
  const setViewDefault = async (image: Picture) => {
    if ((!resource || blockImageChoice || busy || generating) || analysisBusy) return
    const epoch = loadEpoch.current
    setBusy(true); setSavingViewDefault(image.id); setImageError('')
    try {
      await StudioEntitiesService.updateEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdPatch({
        entityType: kind, entityId: resource.id, imageId: image.id, requestBody: imageChoice(image, false),
      })
      if (epoch !== loadEpoch.current) return
      if (kind === 'actor') recordSave(uiText("视角默认图"))
      setImages(current => current.map(item => item.view_angle === image.view_angle ? { ...item, is_view_default: item.id === image.id } : item))
      try { const rows = await readResourceImages(kind, resource.id); if (epoch === loadEpoch.current) setImages(rows) } catch { if (epoch === loadEpoch.current) setImageError(uiText("已保存视角默认图，图片列表刷新失败，请重试读取")) }
    } catch { if (epoch === loadEpoch.current) setImageError(uiText("设置视角默认图未能确认，请重新读取图片后重试")) }
    finally { if (epoch === loadEpoch.current) { setBusy(false); setSavingViewDefault(undefined) } }
  }
  const actorCopy = kind === 'actor'
  const naming = useActorCopyName(actorCopy && page === 'publish' ? resourcePublishName : undefined)
  const publishName = actorCopy ? naming.name : resourcePublishName
  const review = useActorCopyReview(actorCopy ? resource : undefined, actorCopy ? images : [])
  const actorMenu = useRef<HTMLButtonElement>(null)
  const [updatingCopy, setUpdatingCopy] = useState<{ libraryId: string; reverse: boolean }>()
  const previousScroll = useRef<number[]>()
  const editorPanels = useCallback(() => document.getElementById(drawerId)?.querySelectorAll<HTMLElement>(
    '.resource-editor-body, .ant-drawer-body, .actor-detail-layout > section, .actor-detail-tabs .ant-tabs-tabpane-active'), [drawerId])
  const rememberScroll = useCallback(() => {
    previousScroll.current = Array.from(editorPanels() ?? [], panel => panel.scrollTop)
  }, [editorPanels])
  const manageActor = useCallback((id: string) => {
    rememberScroll()
    setManagedActor(id)
  }, [rememberScroll])
  useEffect(() => {
    if (!showingEditor || !previousScroll.current || updatingCopy || page !== 'editor') return
    const frame = requestAnimationFrame(() => {
      editorPanels()?.forEach((panel, i) => { panel.scrollTop = previousScroll.current?.[i] ?? 0 })
      previousScroll.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [page, updatingCopy, editorPanels, showingEditor])
  const publishReceipts = useRef(new Map<string, string>())
  const enterLibrary = () => {
    if (!resource) return
    rememberScroll()
    naming.setName(undefined)
    publishReceipts.current.clear()
    review.reset()
    setPublishName(resource.name)
    setPage('publish')
  }

  const [relation, setRelation] = useState<{ id: string; title: string }>()
  const viewActor = (key: string, id: string, label: string) => ({
    key, label, onClick: () => setRelation({ id, title: label }),
  })
  const importedActor = actorCopy && resource?.origin === 'library' && resource.source_kind === 'actor' && !!resource.source_id
  const updateActions = (libraryId: string | null | undefined, imported: boolean) => {
    if (!actorCopy || !resource?.project_id || !libraryId) return []
    return [
      ...(resource.can_publish_actor ? [{
        key: 'push-' + libraryId, label: imported ? uiText('更新导入来源') : uiText('更新入库副本'),
        onClick: () => { rememberScroll(); setUpdatingCopy({ libraryId, reverse: false }) },
      }] : []),
      ...(resource.can_update_actor ? [{
        key: 'pull-' + libraryId, label: imported ? uiText('从导入来源更新项目') : uiText('从入库副本更新项目'),
        onClick: () => { rememberScroll(); setUpdatingCopy({ libraryId, reverse: true }) },
      }] : []),
    ]
  }
  const actorActions = [
    ...updateActions(resource?.library_copy_id, false),
    ...updateActions(importedActor ? resource?.source_id : undefined, true),
    ...(resource?.library_copy_id ? [viewActor('copy', resource.library_copy_id, uiText('查看直接入库副本'))] : []),
    ...(resource?.source_kind === 'actor' && resource.source_id && ['library', 'project'].includes(resource.origin ?? '')
      ? [viewActor('source', resource.source_id, resource.origin === 'library' ? uiText('查看导入来源') : uiText('查看入库来源'))] : []),
    ...(resource?.derived_from_id ? [viewActor('derived', resource.derived_from_id, uiText('查看衍生出处'))] : []),
    ...(!forCasting && resource?.can_derive_actor ? [{ key: 'derive', disabled: dirty, label: uiText('衍生演员'), onClick: () => setDeriving(true) }] : []),
    ...(actorCopy && resource?.can_publish_actor && !resource.library_copy_id ? [{ key: 'publish', label: importedActor ? uiText('另建库演员') : uiText('进入资产库'), onClick: enterLibrary }] : []),
  ]
  const publish = async () => {
    if (!resource?.project_id || busy || (dirty && !actorCopy)) return
    setBusy(true); setError('')
    try {
      const reviewed = actorCopy ? review.photos : kind === 'character' ? profileSnapshot(images) : undefined
      if (reviewed && !actorCopy) {
        const epoch = loadEpoch.current
        const latest = await readResourceImages(kind, resource.id)
        if (epoch !== loadEpoch.current) return
        if (JSON.stringify(profileSnapshot(latest)) !== JSON.stringify(reviewed)) {
          setImages(latest)
          setError(uiText("档案照已变化，请重新核对后再入库。"))
          return
        }
      }
      const input = { name: publishName.trim(), expected_profile_images: reviewed,
        expected_actor_fields: actorCopy ? review.selected : undefined }
      const key = JSON.stringify([resource.id, input])
      const request_id = actorCopy ? publishReceipts.current.get(key) ?? crypto.randomUUID() : undefined
      if (request_id) publishReceipts.current.set(key, request_id)
      const response = await StudioEntitiesService.publishEntityToLibraryApiV1StudioEntitiesEntityTypeEntityIdPublishToLibraryPost({
        entityType: kind, entityId: resource.id, requestBody: { ...input, request_id },
      })
      if (!response.data?.id) throw new Error(uiText("未能确认入库结果，请重试"))
      if (actorCopy) recordSave(uiText('演员入库'))
      const next = { ...resource, library_copy_id: String(response.data.id) }
      setResource(next); savedResource.current = next; setPage('editor'); await onSaved?.(next)
    } catch (cause) {
      const reason = apiErrorMessage(cause)
      if (actorCopy && cause instanceof ApiError && [401, 403].includes(cause.status)) {
        void message.error(reason)
        setLoadRetry(value => value + 1)
        return
      }
      if (actorCopy) naming.recheck(cause)
      if (actorCopy) await review.refresh(resource.id, cause).catch(() => undefined)
      setError(reason)
    } finally { setBusy(false) }
  }
  const [referenceToolbar, setReferenceToolbar] = useState<HTMLDivElement | null>(null)
  const closing = useRef(false)
  const closeEditor = async () => {
    if (closing.current) return
    const id = resource?.id
    const content = document.getElementById(drawerId)
    const wrapper = isDrawer ? content?.closest<HTMLElement>('.ant-drawer-content-wrapper') : null
    if (wrapper && content && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      closing.current = true
      content.inert = true
      try {
        await wrapper.animate([{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(24px)', opacity: 0 }],
          { duration: 180, easing: 'ease-in', fill: 'forwards' }).finished
      } catch { /* 路由切换会卸载面板并取消动画。 */ }
      finally { closing.current = false; content.inert = false }
      if (!wrapper.isConnected) return
    }
    onClose()
    if (id) requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(`[data-project-asset-id="${CSS.escape(id)}"], a[href="${resourceAssetUrl(kind, id)}"]`)
      target?.focus({ preventScroll: true })
    }))
  }
  const [copyPreview, setCopyPreview] = useState(false)
  const close = () => {
    if (copyPreview) { setCopyPreview(false); return }
    if (page === 'publish') { setPage('editor'); return }
    if (page === 'adopt') { setPage('editor'); return }
    if (page === 'references') { setPage(pickerReturn); return }
    if (page === 'generation') { setPage('editor'); return }
    if (busy || generating || analysisBusy || dirty || reviewDirty) setCloseRequested(true)
    else closeEditor()
  }
  const actorTags = kind === 'actor' && <label>{uiText("标签")}
    <Select mode="tags" aria-label={uiText("标签")} placeholder={uiText("输入后按回车添加")}
      disabled={detailsLocked || imageBased || busy || generating || analysisBusy || loadFailed}
      value={tags} onChange={values => setTags([...new Set(values.map(value => value.trim()).filter(Boolean))])} />
  </label>
  const settings = <div className="resource-editor-fields">
    <label>{uiText("名称")}<Input ref={nameInput} disabled={busy || generating || analysisBusy || loadFailed} aria-label={uiText("名称")} value={name} onChange={event => setName(event.target.value)} /></label>
    {kind !== 'character' && <AssetFactsFields section={!assetId ? 'overview' : 'all'} type={kind} disabled={imageBased || busy || generating || analysisBusy || loadFailed} value={facts} onChange={setFacts} supplementaryInfo={description} />}
    <label>{kind === 'character' ? uiText("角色设定") : uiText("补充信息")}<Input.TextArea disabled={imageBased || busy || generating || analysisBusy || loadFailed} aria-label={kind === 'character' ? uiText("角色设定") : uiText("补充信息")} rows={4}
      maxLength={8000} value={description} onChange={event => setDescription(event.target.value)} /></label>
    {resource && !imageBased && kind !== 'character' && <ResourceAnalysis key={`${kind}:${resource.id}`} kind={kind} id={resource.id} name={name} facts={facts} supplement={description} disabled={busy || generating}
      onApply={(nextFacts, nextDescription) => { setFacts(nextFacts); setDescription(nextDescription) }} onState={onAnalysisState} />}
    {!assetId && kind !== 'character' && <Collapse ghost items={[{ key: 'details', label: uiText("详细设定 · {{length}} 项已填写", { length: ASSET_FIELDS[kind].filter(field => !OVERVIEW_FIELDS[kind].includes(field.key) && facts[field.key]?.trim()).length }), children: <AssetFactsFields section="details" type={kind} disabled={imageBased || busy || generating || analysisBusy || loadFailed} value={facts} onChange={setFacts} supplementaryInfo={description} /> }]} />}
    {actorTags}
    {assetId && <ProjectVisualStyleAndStyleFields disabled={imageBased || busy || generating || analysisBusy || loadFailed} visual_style={visualStyle} style={style} options={options}
      onChange={next => { setVisualStyle(next.visual_style); setStyle(next.style) }} />}
  </div>
  const [referenceNames, setReferenceNames] = useState<Record<string, string>>({})
  const defaultReferences = (): AssetPromptReference[] => {
    if (imageBased || converted || resource?.origin === 'upload') {
      const main = images.find(image => image.is_primary && image.file_id)
      return main ? [{ file_id: main.file_id!, role: 'design' }] : []
    }
    return kind === 'character' ? [] : references
  }
  const differentCast = originalActor && batchActor === originalActor && originalActor !== resource?.default_actor_id
    ? resource?.default_actor_id : undefined
  const currentReferences = page === 'generation' ? editingGeneration.references ?? references : references
  useEffect(() => {
    let active = true
    const sources = new Map<string, Pick<AssetPromptReference, 'source_kind' | 'source_id'>>(currentReferences.filter(reference => reference.source_kind && reference.source_id).map(reference => [`${reference.source_kind}:${reference.source_id}`, reference]))
    if (differentCast) sources.set('actor:' + differentCast, { source_kind: 'actor', source_id: differentCast })
    for (const [key, reference] of sources) {
      void StudioEntitiesApi.get(reference.source_kind!, reference.source_id!).then(response => {
        if (active && response.data) setReferenceNames(current => ({ ...current, [key]: response.data!.name }))
      }).catch(() => { /* Missing sources retain the unnamed reference label. */ })
    }
    return () => { active = false }
  }, [currentReferences, differentCast])
  // 保存确切参考时只提交图片，不连带保存角色设定草稿或本次生成参数。
  const saveReferences = async (items: AssetPromptReference[]) => {
    if (!resource || lock.current) return
    const epoch = loadEpoch.current
    lock.current = true
    setBusy(true)
    try {
      const response = await StudioEntitiesApi.update(kind, resource.id, { references: items, expected_references: references })
      if (epoch !== loadEpoch.current) return
      if (!response.data) throw new Error(uiText("对象保存失败"))
      const saved = response.data as Resource
      setResource(saved)
      savedResource.current = saved
      setReferences(items)
      setBaseline(previous => JSON.stringify({ ...JSON.parse(previous), references: items }))
      setPage('editor')
      recordSave(uiText("长期参考"))
    } catch (cause) {
      if (epoch === loadEpoch.current) void message.error(apiErrorMessage(cause))
    } finally {
      if (epoch === loadEpoch.current) { lock.current = false; setBusy(false) }
    }
  }
  const lasting = fullDetail && kind === 'character' && !!resource
  const referenceSection = (temporary = false) => {
    const current = temporary ? editingGeneration.references ?? references : references
    const purposeLabel = (value: 'subject' | 'costume' | 'prop') =>
      uiText("选择参考{{value1}}", { value1: value === 'subject' ? uiText("主体") : value === 'costume' ? uiText("服装") : uiText("道具") })
    if (temporary) {
      const disabled = profileBusy || busy || generating || analysisBusy || loadFailed
      const defaults = generationLook?.references ?? defaultReferences()
      const resetDisabled = JSON.stringify(current) === JSON.stringify(defaults)
      return <>
        <div className="asset-reference-heading">
          <h3>{uiText("本次参考 ·")} {current.length} {uiText("张")}</h3>
          <Space wrap>
            <Tooltip title={uiText("恢复默认参考")}><Button type="text" aria-label={uiText("重置")} icon={<ReloadOutlined />} disabled={disabled || resetDisabled} onClick={() => setEditingGeneration(value => ({ ...value, references: defaults }))}>{uiText("重置")}</Button></Tooltip>
          </Space>
        </div>
        {generationLook && (remakeImages.length > 0 || loans.length > 0 || references.length > 0) && <Space wrap>
          <strong>{uiText(remakeImages.length ? "可选参考" : "长期参考")}</strong>
          {[...references.map(ref => ({ ref, purpose: '', label: '', name: referenceNames[ref.source_kind + ':' + ref.source_id] ?? uiText("长期参考") })),
            ...remakeImages.map(image => ({
              ref: { file_id: image.file_id, role: 'design' as const, view_angle: image.view_angle === 'UNKNOWN' ? undefined : image.view_angle },
              name: image.actual_actor?.name ?? '', label: uiText('仅作造型参考'), purpose: '仅参考造型，不沿用原演员外貌',
            })),
            ...loans.map(item => ({
              ref: { file_id: item.file_id, role: 'design' as const, view_angle: item.view_angle === 'UNKNOWN' ? undefined : item.view_angle },
              name: item.source_name + ' · ' + item.look_name, label: item.purpose, purpose: item.purpose,
            }))].map(({ ref, name, purpose, label }, index) => {
            const selected = current.find(item => item.file_id === ref.file_id && item.role === ref.role)
            return <Space key={index}>
              <Image width={48} src={buildFileDownloadUrl(ref.file_id)} alt={name} />
              <Checkbox disabled={disabled} checked={!!selected} onChange={() => {
                if (!selected && purpose) {
                  setBorrowedPurposes(value => new Map(value).set(ref, purpose))
                  setReferenceNames(value => ({ ...value, [ref.file_id]: name }))
                }
                setEditingGeneration(value => ({ ...value, references: selected
                  ? current.filter(item => item !== selected) : [...current, ref] }))
              }}>{name} {label}</Checkbox>
            </Space>
          })}
        </Space>}
        <div className="asset-reference-row">
          <Dropdown trigger={['click']} menu={{ items: (['subject', ...(kind === 'character' ? ['costume', 'prop'] : [])] as ('subject' | 'costume' | 'prop')[]).map(value => ({ key: value, label: purposeLabel(value) })), onClick: ({ key }) => { setPurpose(key as 'subject' | 'costume' | 'prop'); setPickerReturn('generation'); setPage('references') } }}><Button className="asset-reference-add" aria-label={uiText("添加参考图片")} icon={<PlusOutlined />} disabled={disabled} /></Dropdown>
          <div className="asset-reference-strip">{!current.length && <span className="asset-reference-empty">{uiText("添加参考图片")}</span>}{current.map((reference, index) => {
            const referenceName = referenceNames[`${reference.source_kind}:${reference.source_id}`] ?? referenceNames[reference.file_id] ?? (images.some(image => image.file_id === reference.file_id) ? name : uiText("未命名参考"))
            return <div className="asset-reference-item" key={`${reference.file_id}:${reference.role}:${index}`}>
              {generationLook && current.length > 1 && <Button size="small" type="text" disabled={disabled || index === 0}
                aria-label={uiText("前移 {{value1}}", { value1: index + 1 })} onClick={() => {
                  const next = [...current]
                  next.splice(index - 1, 2, current[index], current[index - 1])
                  setEditingGeneration(value => ({ ...value, references: next }))
                }}>{uiText("前移")}</Button>}
              <Image width={88} height={88} src={buildFileDownloadUrl(reference.file_id)} alt={referenceName} />
              <span className="asset-reference-type">{reference.role === 'costume' ? uiText("服装") : reference.role === 'prop' ? uiText("道具") : reference.role === 'design' ? uiText("造型参考") : uiText("主体")}{reference.view_angle ? ` · ${angleLabel(reference.view_angle)}` : ''}</span>
              <div className="asset-reference-name"><Tooltip title={referenceName}><span>{referenceName}</span></Tooltip><Button type="text" size="small" icon={<CloseOutlined />} aria-label={uiText("移除参考：{{referenceName}}", { referenceName })} disabled={disabled} onClick={() => setEditingGeneration(value => ({ ...value, references: current.filter((_, i) => i !== index) }))} /></div>
            </div>
          })}</div>
        </div>
      </>
    }
    return <div className="resource-editor-fields">{<Space wrap>
      {(['subject', ...(kind === 'character' ? ['costume', 'prop'] : [])] as ('subject' | 'costume' | 'prop')[]).map(value =>
        <Button key={value} disabled={busy || generating || analysisBusy || loadFailed} onClick={() => { setPurpose(value); setPickerReturn('editor'); setPage('references') }}>
          {purposeLabel(value)}
        </Button>)}
    </Space>}{current.map((reference, index) => <Space key={`${reference.file_id}:${reference.role}:${index}`} wrap>
      {lasting ? <SavedReferenceImage fileId={reference.file_id} /> : <Image width={64} height={64} src={buildFileDownloadUrl(reference.file_id)} />}
      <span>{reference.role === 'costume' ? uiText("参考服装") : reference.role === 'prop' ? uiText("参考道具") : uiText("参考主体")}{reference.view_angle ? ` · ${angleLabel(reference.view_angle)}` : uiText(" · 未标注视角")}</span>
      {lasting && <span>{referenceNames[`${reference.source_kind}:${reference.source_id}`] ?? referenceNames[reference.file_id] ?? uiText("未命名参考")} {reference.source_image_id && `#${reference.source_image_id}`}</span>}
      {!lasting && <Button onClick={() => { const next = current.filter((_, i) => i !== index)
        setReferences(next)
      }}>{uiText("移除参考图")}</Button>}
    </Space>)}{kind !== 'character' && resource && references.some(reference => !['costume', 'prop'].includes(reference.role)) && <Button disabled={dirty || busy || generating || analysisBusy} onClick={() => {
      const subjects = references.filter(reference => !['costume', 'prop'].includes(reference.role))
      setAdoptionIndex(subjects.length === 1 ? 0 : undefined); setPage('adopt')
    }}>{uiText("不生成，采用主体图片")}</Button>}</div>
  }
  const subjectImages = references.filter(reference => !['costume', 'prop'].includes(reference.role))
  const saveAndClose = async (reference?: AssetPromptReference) => {
    if (await save(reference)) await closeEditor()
  }
  const createOnly = () => {
    if (kind !== 'character' && subjectImages.length && (!resource || JSON.stringify(references) !== JSON.stringify(JSON.parse(baseline || '{}').references ?? []))) {
      setAdoptionIndex(subjectImages.length === 1 ? 0 : undefined); setPage('adopt')
    } else if (!assetId) void saveAndClose()
    else void save()
  }
  const folderAngles = [...new Set([...angles.map(angle => angle.value), ...images.map(image => image.view_angle ?? 'FRONT')])]
  const angleLabel = (angle: string) => uiText(angles.find(value => value.value === angle)?.label ?? photoAngles[angle] ?? ({ THREE_QUARTER: '3/4 侧面', DETAIL: '细节' } as Record<string, string>)[angle] ?? angle)
  const [newTrial, setNewTrial] = useState(false)
  const trialActor = open && kind === 'actor' && (!assetId || resource?.id === assetId) ? resource : undefined
  const actorTrial = useActorTrial(trialActor,
    openingUnsaved || busy || generating || analysisBusy || loadFailed,
    () => { onMainImageSaved?.(); if (resource) void reloadImages(resource.id) })
  const pictures = kind === 'character' ? <Button onClick={() => setLooksOpen(true)}>{uiText("定妆照")}</Button> : <div className="resource-editor-fields">
    {imageError && <Alert type="error" message={imageError} action={resource && <Button onClick={() => void reloadImages(resource.id)}>{uiText("重试读取图片")}</Button>} />}
    <Tabs activeKey={browsingAngle} onChange={setBrowsingAngle} items={folderAngles.map(angle => ({ key: angle, label: angleLabel(angle),
      children: <div className="resource-reference-grid">{images.filter(image => image.view_angle === angle && image.file_id).sort((a, b) => Number(!!b.is_view_default) - Number(!!a.is_view_default) || b.id - a.id).map((image, index) => <div key={image.id}>
        <ResourceImage key={image.file_id} src={buildFileDownloadUrl(image.file_id!)!} alt={uiText("{{value1}}图片 {{value2}}", { value1: angleLabel(angle), value2: index + 1 })} />
        {<Space wrap><Button aria-label={uiText("局部修改{{value1}}图片 {{value2}}", { value1: angleLabel(angle), value2: index + 1 })} disabled={busy || generating || analysisBusy || loadFailed} onClick={() => {
          if (kind === 'actor') return actorTrial.edit(image)
          setEditingImage(image); setEditingGeneration({ ...generation, mode: 'edit', references: [{ file_id: image.file_id!, role: 'design' }], edit_instruction: '' }); setPage('generation')
        }}>{uiText("局部修改")}</Button><Button onClick={() => resource && void loadCandidates(resource.id, image.id, angle as Angle, image.file_id!)}>{uiText("图片历史")}</Button></Space>}
        {image.is_view_default ? <Tag>{uiText("视角默认")}</Tag> : <Button loading={savingViewDefault === image.id} disabled={dirty || busy || generating || analysisBusy} onClick={() => void setViewDefault(image)}>{uiText("设为")}{angleLabel(angle)}{uiText("默认图")}</Button>}
        {image.is_primary ? <Tag>{uiText("主图")}</Tag> : <Button disabled={dirty || busy || generating} onClick={() => void setPrimary(image)}>{uiText("设为主图")}</Button>}
      </div>)}{!images.some(image => image.view_angle === angle && image.file_id) && <p>{uiText("当前视角暂无图片")}</p>}</div>,
    }))} />
    {candidates.filter(candidate => !images.some(image => image.file_id === candidate.fileId)).map(candidate => <div key={candidate.fileId} className="resource-editor-fields"><h3>{uiText("修改候选 ·")} {angleLabel(candidate.angle)}</h3><Space wrap>
      {candidate.originalFile && <Image width={160} src={buildFileDownloadUrl(candidate.originalFile)} alt={uiText("原图")} />}
      <Image width={160} src={buildFileDownloadUrl(candidate.fileId)} alt={uiText("候选图片")} />
      <Button disabled={(busy || !resource)} onClick={async () => {
        if (!resource) return
        setBusy(true)
        try { await StudioEntitiesApi.createImage(kind, resource.id, { file_id: candidate.fileId, view_angle: candidate.angle }); await reloadImages(resource.id)
          setCandidates(current => current.filter(value => value.fileId !== candidate.fileId))
        } catch { setImageError(uiText("采用候选失败，请重试")) } finally { setBusy(false) }
      }}>{uiText("加入视角文件夹")}</Button>
    </Space></div>)}
    {dirty && resource && <p>{uiText("对象设定尚未保存，请先保存再调整图片选择。")}</p>}
    {<div role="group" aria-label={uiText("本次生成角度")}>{uiText("本次生成角度")}<Checkbox.Group options={angles.map(angle => ({ ...angle, label: uiText(angle.label), disabled: selectedAngles.length === 1 && selectedAngles[0] === angle.value }))} value={selectedAngles} onChange={values => { if (values.length) setSelectedAngles(values as Angle[]) }} /></div>}

    {Object.entries(tasks).map(([angle, task]) => task && <div key={angle} role="status">{angleLabel(angle)} · {task.status === 'queued' ? uiText("排队中") : task.status === 'running' ? uiText("生成中") : task.status === 'submitting' ? uiText("正在提交") : task.status === 'succeeded' ? uiText("生成成功") : uiText("生成失败")}
      {task.error && <span>{task.error}</span>}{task.status === 'failed' && <Button disabled={generating} onClick={() => void generate([angle as Angle])}>{uiText("重试")}{angleLabel(angle)}</Button>}
    </div>)}
  </div>
  const [referencePreview, setReferencePreview] = useState(false)
  const [referenceUploading, setReferenceUploading] = useState(false)
  const savingReference = lasting && pickerReturn === 'editor'
  const referencePicker = <ResourceReferencePage key={purpose} explicitPictures={savingReference} newLookSubject={newLook && pickerReturn === 'generation' && purpose === 'subject'} lasting={savingReference} saving={busy} generationAngles={pickerReturn === 'generation' ? editingAngles : selectedAngles} referenceNames={referenceNames} returnLabel={uiText(pickerReturn === 'generation' ? '返回生成' : '返回表单')} onPreview={setReferencePreview} onUploading={setReferenceUploading} toolbarTarget={fullDetail ? null : referenceToolbar} kind={kind} projectId={resource ? resource.project_id : projectId} purpose={purpose}
        onNames={names => setReferenceNames(current => ({ ...current, ...names }))}
        value={pickerReturn === 'generation' ? editingGeneration.references ?? references : references}
        onCancel={() => setPage(pickerReturn)} onApply={next => {
          if (savingReference) { void saveReferences(next); return }
          if (pickerReturn === 'generation') setEditingGeneration(value => ({ ...value, references: next })); else setReferences(next)
          setPage(pickerReturn)
        }} />
  const generationPanel = <div className="resource-editor-fields asset-generation-fields">
        {fullDetail && kind === 'character' && <strong className="break-all">{generationLook ? resource?.name : name} · {generationLook ? uiText("定妆照") + ' · ' + generationLook.name : uiText("档案照")}</strong>}
        {generationLook && generationContext?.(resource?.default_actor_id, editingAngles.length)}
        {generationLook && dirty && <Alert type="info" message={uiText('按已保存角色制作。本次生成不会保存角色修改。')}
          action={!editSource && description.trim() && description !== resource?.description && <Button
            disabled={generating || roleNote.includes(description)} onClick={() => setRoleNote(current =>
              [current, description].filter(Boolean).join('\n'))}>{uiText('带入未存角色设定')}</Button>} />}
        {lookSettings.entries.map(entry => <Alert key={entry.draftKey} type="info"
          message={uiText('恢复文字、模型和角度，图片请按当前资料核对。')}
          description={new Date(entry.updated).toLocaleString()}
          action={<Button disabled={generating} onClick={async () => {
            const saved = await lookSettings.restore(entry)
            if (!saved) return
            setEditingGeneration(current => ({ ...current, ...saved.config }))
            setRoleNote(saved.roleNote)
            setLookNote(saved.lookNote)
            setAppearance(saved.appearance)
            if (!editSource) {
              const valid = saved.angles.every(value => angles.some(angle => angle.value === value))
              setEditingAngles(valid ? saved.angles : [])
            }
            if (imageModels.some(item => item.id === saved.model)) setSelectedModel(saved.model)
          }}>{uiText('恢复生成设置')}</Button>} />)}
        {editSource &&
          <div><Image width={90} src={buildFileDownloadUrl(editSource.file_id)} /> <span>{angleLabel(editSource.view_angle)}</span>
            <Tag>{editSource.actual_actor ? uiText('实际演员 · {{name}}', { name: editSource.actual_actor.name }) : uiText('实际演员未记录')}</Tag>
          </div>}
        {supplementSources && generationLook && <section>
          <div>{uiText('补图来源')}</div>
          <Space wrap>
            {generationLook.images.map((image, index) => {
              const actor = image.actual_actor?.name ?? uiText('实际演员未记录')
              return <Space key={image.id}>
                <Image width={54} src={buildFileDownloadUrl(image.file_id)} />
                <Checkbox disabled={busy || generating} checked={supplementSources.includes(image)}
                  aria-label={uiText('补图来源 · {{name}}', { name: actor }) + ' ' + (index + 1)}
                  onChange={event => {
                    const chosen = event.target.checked ? [...supplementSources, image] : supplementSources.filter(item => item !== image)
                    const first = chosen[0]?.actual_actor?.id
                    const actorId = first && chosen.every(item => item.actual_actor?.id === first) ? first : null
                    setSupplementSources(chosen)
                    setBatchActor(actorId)
                    setActorDecided(!!actorId)
                  }}>{actor} · {angleLabel(image.view_angle)}</Checkbox>
              </Space>
            })}
          </Space>
          {needsDecision && <Alert type="warning" message={uiText('请选择补图来源或明确本次演员')}
            action={<Button onClick={() => setActorDecided(true)}>{uiText('本次留空')}</Button>} />}
        </section>}
        {trialActorId && <Tag>{uiText('在原套试做')}</Tag>}
        {missingProfile && !profileBusy && <Alert type="warning" message={uiText("请确认新人及其档案照")} />}
        {differentCast && <div>{uiText('沿用整套演员 · 当前选角为{{name}}', {
          name: referenceNames['actor:' + differentCast] ?? differentCast,
        })}</div>}
        {generationLook && editingGeneration.mode !== 'edit' && resource?.project_id && <DefaultActor projectId={resource.project_id} batch
          onBorrow={newLook && !remakeActor ? photo => {
            setBatchActor(null)
            setAppearance('')
            setEditingGeneration(value => ({ ...value, references: [photo, ...(value.references ?? []).filter(ref =>
              ['costume', 'prop', 'style'].includes(ref.role))] }))
          } : undefined}
          actorId={batchActor} disabled={busy || generating || !!remakeActor}
          appearance={appearance} onAppearance={recommendProfile ? setAppearance : undefined}
          onSaved={next => {
            setActorDecided(true)
            if (batchActor === next) return
            if (recommendProfile) {
              setAppearance('')
              setEditingGeneration(value => ({ ...value, references: value.references?.filter(ref =>
                !(ref.role === 'identity' && ref.source_kind === 'actor' && ref.source_id === batchActor)) }))
            }
            setBatchActor(next)
          }} />}
        <div className="asset-generation-basics">
          {fullDetail && <label>{uiText("图片模型")}<Select className="w-full" aria-label={uiText("图片模型")} value={selectedModel} options={imageModels.map(model => ({ value: model.id, label: model.name }))} onChange={setSelectedModel} />{modelsFailed && <Alert type="error" message={uiText("读取图片模型失败")} action={<Button onClick={() => setModelRetry(value => value + 1)}>{uiText("重试模型列表")}</Button>} />}</label>}
          {generationLook && !editSource && !editingAngles.length && <Alert type="warning" message={uiText('旧视角已不可用，请重新选择。')} />}
          {editingGeneration.mode !== 'edit' && <div className="asset-generation-angles" role="group" aria-label={uiText("本次生成角度")}><span>{uiText("本次生成角度")}</span><Checkbox.Group options={angles.map(angle => ({ ...angle, label: uiText(angle.label), disabled: (!!generationLook && acceptedAngles.current.has(angle.value)) || (editingAngles.length === 1 && editingAngles[0] === angle.value) }))} value={editingAngles} onChange={values => {
            if (!values.length) return
            if (generationLook && Object.keys(previews).length) setShowPreview(true)
            setEditingAngles(values as Angle[])
          }} /></div>}
        </div>
        {editingGeneration.mode === 'edit' && <><p>{uiText("局部修改仅处理当前一张图片，原图保留。")}</p><label>{uiText("修改要求")}<Input.TextArea aria-label={uiText("修改要求")} value={editingGeneration.edit_instruction ?? ''}
          onChange={event => setEditingGeneration(value => ({ ...value, edit_instruction: event.target.value }))} /></label><label>{uiText("保持内容")}<Input.TextArea aria-label={uiText("保持内容")} value={editingGeneration.preserve_instruction ?? ''}
          onChange={event => setEditingGeneration(value => ({ ...value, preserve_instruction: event.target.value }))} /></label></>}
        {(imageBased || (fullDetail && kind === 'character')) && <ProjectVisualStyleAndStyleFields layout="horizontal" disabled={generating} visual_style={editingGeneration.visual_style ?? (generationLook ? resource?.visual_style ?? null : visualStyle)} style={editingGeneration.style ?? (generationLook ? resource?.style ?? null : style)} options={options} onChange={next => setEditingGeneration(value => ({ ...value, visual_style: next.visual_style as AssetImagePromptRenderBody['visual_style'], style: next.style as AssetImagePromptRenderBody['style'] }))} />}
        {generationLook && editingGeneration.mode !== 'edit' && <>
          <label>{uiText("本次演员外貌")}<Input.TextArea value={appearance} onChange={event => setAppearance(event.target.value)} /></label>
          <label>{uiText("本次角色要求")}<Input.TextArea placeholder={resource?.description} value={roleNote} onChange={event => setRoleNote(event.target.value)} /></label>
          <label>{uiText("本次造型说明")}<Input.TextArea placeholder={generationLook.description ?? generationLook.name} value={lookNote} onChange={event => setLookNote(event.target.value)} /></label>
        </>}
        <label>{uiText("本次附加要求")}<Input.TextArea aria-label={uiText("本次附加要求")} value={editingGeneration.additional_instruction ?? ''} rows={3}
          onChange={event => setEditingGeneration(value => ({ ...value, additional_instruction: event.target.value }))} /></label>
        {editingGeneration.mode !== 'edit' && <section className="asset-generation-references">{referenceSection(true)}{imageBased && !editingGeneration.references?.some(reference => !['costume', 'prop', 'style'].includes(reference.role)) && <Alert type="warning" message={uiText("请选择有效主体参考图后生成")} />}</section>}
        <Collapse items={[{ key: 'display', label: uiText("展示设置"), children: <div className={fullDetail ? 'actor-generation-display' : undefined}>{displayFields.map(([key, label]) => <label key={key}>{label}
          <Input.TextArea aria-label={label} value={editingGeneration[key] ?? ''} onChange={event => setEditingGeneration(value => ({ ...value, [key]: event.target.value }))} />
        </label>)}</div> }]} />

        <Button onClick={() => setShowPreview(value => !value)}>{showPreview ? uiText("收起提示词预览") : uiText("预览提示词")}</Button>
        {showPreview && <>
          {previewBusy && <p role="status">{uiText("提示词正在更新，当前预览尚未生效")}</p>}
          {previewError && <Alert type="error" message={previewError} action={<Button onClick={() => setPreviewRetry(value => value + 1)}>{uiText("重试预览")}</Button>} />}
          {!previewBusy && !previewError && <Tabs items={Object.entries(previews).map(([angle, snapshot]) => ({ key: angle,
            label: angleLabel(angle),
            children: <>
              <Input.TextArea aria-label={uiText("最终提示词")} readOnly value={snapshot.execution_prompt} rows={10} />
              {generationLook && <details>
                <summary>{uiText("生成参数")}</summary>
                <section aria-label={uiText("生成参数")}>
                  <div>{imageModels.find(model => model.id === selectedModel)?.name} · {angleLabel(angle)} · 1 {uiText("张")}</div>
                  {displayFields.map(([key, label]) => snapshot.variables_snapshot[key]
                    ? <div key={key}>{uiText(label)} · {String(snapshot.variables_snapshot[key])}</div> : null)}
                </section>
              </details>}
            </>,
          }))} />}
        </>}
        {!fullDetail && <p>{uiText("默认图片模型：")}{typeof modelName === 'object' ? modelName.name : uiText(modelName)}{uiText("。生成设置在关闭对象后恢复默认。")}{modelName === '读取失败' && <Button onClick={() => setModelRetry(value => value + 1)}>{uiText("重试模型信息")}</Button>}</p>}

      </div>
  const openGeneration = (look?: CharacterLookRead, source?: CharacterLookRead['images'][number], originalLook?: CharacterLookRead, trial?: string) => {
    if (source?.view_angle === 'UNKNOWN') return
    setTrialActorId(trial)
    const remake = trial || (!look?.images.length && look?.derived_from?.remake_actor_id)
    setRemakeImages(remake ? originalLook?.images.filter(image =>
      image.actual_actor && image.actual_actor.id !== remake) ?? [] : [])
    const changed = look?.id !== generationLook?.id
    setError('')
    const firstImage = !!look && !look.images.length && !source
    // 仅普通补图沿用全套一致的人选。局改和未知成员不参与推断。
    const actor = !trial && !source ? look?.images[0]?.actual_actor?.id : undefined
    const original = actor && look?.images.every(image => image.actual_actor?.id === actor) ? actor : undefined
    const reset = !!trial || !!trialActorId || changed || firstImage !== newLook || original !== originalActor
    const mixed = !trial && !source && !!look?.images.length && !original
    setSupplementSources(mixed ? [] : undefined)
    setActorDecided(false)
    setOriginalActor(original)
    setNewLook(firstImage)
    if (reset || mixed || source) {
      setBorrowedPurposes(new Map())
      setRoleNote('')
      setLookNote('')
    }
    if (source) {
      setAppearance('')
      setBatchActor(source.actual_actor?.id ?? null)
    } else if (reset || mixed) {
      setAppearance('')
      setBatchActor(trial ?? (firstImage ? look.derived_from?.remake_actor_id ?? resource?.default_actor_id ?? null : original ?? null))
    }
    setGenerationLook(look)
    if (changed || trial) setShowPreview(false)
    setPreviews({})
    setPreviewError('')
    if (reset) {
      normalGenerationConfig.current = {}
      setEditingAngles(['FRONT'])
      setSelectedModel(defaultModel.current)
    }
    acceptedAngles.current.clear()
    setEditingImage(source)
    if (source) {
      setEditingAngles([source.view_angle])
      setEditingGeneration({ mode: 'edit', references: [{ file_id: source.file_id, role: 'design' }], edit_instruction: '' })
      setPage('generation')
      return
    }
    const config: AssetImagePromptRenderBody = { ...normalGenerationConfig.current, mode: undefined }
    if (!imageBased && kind !== 'character') { delete config.style; delete config.visual_style }
    if (config.references === undefined) config.references = look?.references ?? defaultReferences()
    if (imageBased) {
      const defaultVisual = resource?.project_id ? visualStyle ?? defaultVisualStyle : defaultVisualStyle
      config.style ??= (resource?.project_id ? style : getDefaultStyle(defaultVisual)) as AssetImagePromptRenderBody['style']
      config.visual_style ??= defaultVisual as AssetImagePromptRenderBody['visual_style']

    }
    setEditingGeneration(config)
    setPage('generation')
  }

  // 场次入口只在角色首次加载完成时进入指定套，返回时不重复打开。
  const enteredLook = useRef(false)
  useEffect(() => {
    if (!initialLook || enteredLook.current || busy || loadFailed || resource?.id !== initialLook.character_id) return
    enteredLook.current = true
    openGeneration(initialLook, initialEditImage, initialRemakeSource, initialTrialActorId)
  })

  const analysis = <ResourceAnalysis key={`${kind}:${resource?.id}`} request={analysisRequest} kind={kind === 'character' ? 'actor' : kind} id={resource?.id ?? ''} name={name} facts={facts} supplement={description} disabled={busy || generating}
    onApply={(nextFacts, nextDescription) => { setFacts(nextFacts); setDescription(nextDescription) }} onState={onAnalysisState} />
  const detailStyles = detailsLocked ? <div className="grid grid-cols-2 gap-3"><label>{uiText("视觉风格")}<Input disabled value={(resource as Resource & { visual_style?: string })?.visual_style ?? ''} placeholder={uiText("未提供")} /></label><label>{uiText("视频风格")}<Input disabled value={(resource as Resource & { style?: string })?.style ?? ''} placeholder={uiText("未提供")} /></label></div> : imageBased ? <div className="grid grid-cols-2 gap-3"><label>{uiText("视觉风格")}<Input disabled placeholder={uiText("未提供")} /></label><label>{uiText("视频风格")}<Input disabled placeholder={uiText("未提供")} /></label></div> : <ProjectVisualStyleAndStyleFields layout="horizontal" disabled={detailsLocked || imageBased || busy || generating || analysisBusy || loadFailed} visual_style={visualStyle} style={style} options={options} onChange={next => { setVisualStyle(next.visual_style); setStyle(next.style) }} />
  // 返回先核对读取资格和主体，再合并人物设定并刷新选角、档案照。
  const refreshCast = async () => {
    if (!resource) return
    const epoch = loadEpoch.current
    setCastUnavailable(true)
    setError('')
    setBusy(true)
    setManagedActor(undefined)
    try {
      const { data } = await StudioEntitiesApi.get('character', resource.id)
      if (epoch !== loadEpoch.current) return
      if (!data || data.project_id !== resource.project_id || savedResource.current?.id !== resource.id) throw new Error()
      if (dirty && !draftScope) throw new Error()
      if (draftScope && await personDraftScope(kind, resource.project_id ?? undefined, resource.id) !== draftScope) throw new Error()
      if (epoch !== loadEpoch.current) return
      reconcile(data as Resource, pending())
      if (data.default_actor_id !== resource.default_actor_id) {
        void message.warning(uiText('默认演员已变更，请核对当前选角。'))
      }
      setCastUnavailable(false)
    } catch {
      if (epoch === loadEpoch.current) setError(uiText('暂时无法核对资料，请重新打开'))
    } finally {
      if (epoch === loadEpoch.current) setBusy(false)
    }
  }
  const controlsBusy = busy || generating || analysisBusy || loadFailed
  const detailFields = (kind === 'character' ? <CharacterFields factsReadOnly={imageBased} key={`${projectId}:${kind}:${assetId}`} name={name} onName={setName} description={description} onDescription={setDescription} disabled={busy || generating || analysisBusy || loadFailed} styles={<>
    {!assetId && !resource && projectId && <DefaultActor characterDescription={description} characterStyle={[visualStyle, style].filter(Boolean).join(' · ')} projectId={projectId} actorId={draftActor}
      disabled={busy || generating || loadFailed} onSaved={setDraftActor} onConfirmed={() => recordSave(uiText('项目演员'))} />}
    {!assetId && !resource && projectId && <>
      <Button block disabled={controlsBusy} onClick={() => setActorEditor({})}>{uiText("新建项目演员并待选")}</Button>
      {creatingWithActor && <Alert type="info" message={uiText("演员已独立保存。选角在创建角色后生效，放弃角色会保留演员和档案照。")} />}
    </>}
    {resource?.project_id && (!assetId || resource.id === assetId) && (
      <DefaultActor characterDescription={description} characterStyle={[visualStyle, style].filter(Boolean).join(' · ')} onLookCreated={look => { setProfileLook(look); rememberSave(uiText('档案照建套')) }} onManage={manageActor} key={resource.id + refreshVersion} characterName={resource.name} characterId={resource.id} projectId={resource.project_id} actorId={resource.default_actor_id ?? null}
      renderActorEditor={(select, closeActor) => <ResourceEditorDrawer open drawer forCasting kind="actor" projectId={resource.project_id!}
        onSaved={actor => { recordSave(uiText("项目演员")); select({ id: actor.id, name: actor.name }); closeActor() }} onClose={closeActor} />}
      disabled={controlsBusy} onConfirmed={() => recordSave(uiText("选角"))} onSaved={actorId => {
        if (savedResource.current?.id !== resource.id) return
        const next = { ...savedResource.current, default_actor_id: actorId }
        setResource(next)
        savedResource.current = next
      }} />)}
    {detailStyles}
  </>} /> : <AssetFields factsReadOnly={imageBased} key={`${projectId}:${kind}:${assetId}`} type={kind} name={name} onName={setName} facts={facts} onFacts={setFacts} description={description} onDescription={setDescription}
    disabled={detailsLocked || busy || generating || analysisBusy || loadFailed} onAnalysis={resource && !detailsLocked ? () => { if (kind !== 'actor' || analysisCompleted || analysisError) setAnalysisOpen(true); else setAnalysisRequest(value => value + 1) } : undefined} analysisBusy={analysisBusy} analysisCancelling={analysisCancelling} analysisCompleted={analysisCompleted} analysisError={analysisError} onCancelAnalysis={() => void analysisCancel.current()}  styles={<>{actorTags}{detailStyles}</>} />)
  const detailPictures = <AssetPictures actorName={kind === 'actor' ? resource?.name : undefined} onPhotoRemoved={() => {
    if (resource) { onMainImageSaved?.(); void reloadImages(resource.id) }
  }} key={`${projectId}:${kind}:${assetId}`} type={kind} savingViewDefault={savingViewDefault} onCorrectAngle={correctAngle} onViewDefault={setViewDefault} assetId={resource?.id ?? assetId ?? ''} images={images} disabled={openingUnsaved || busy || generating || analysisBusy || loadFailed || !!activeTasks.length} primaryDisabled={blockImageChoice || controlsBusy}
    portraitUpload={kind === 'actor' && resource && (!assetId || resource.id === assetId) && <>
      {actorTrial.actions}
      <ActorPortraitUpload
        actorId={resource.id} projectId={resource.project_id} name={resource.name} views={[...views, ['RIGHT', photoAngles.RIGHT]]}
        disabled={busy || generating || analysisBusy || loadFailed}
        onSaved={() => { recordSave(uiText("档案照")); onMainImageSaved?.(); void reloadImages(resource.id) }} />
    </>}
    emptyMessage={kind === 'actor' ? (!resource || imageError || loadFailed ? '' : uiText('暂无档案照，请补充图片')) : kind !== 'character' ? undefined : !resource || imageError || loadFailed ? '' : uiText("请在演员详情维护档案照，在角色设定保存长期参考，或打开定妆照管理造型。")}
    onPrimary={setPrimary} onEdit={image => {
      if (kind === 'actor') return actorTrial.edit(image)
      if (generationLook) {
        setGenerationLook(undefined)
        setSelectedModel(defaultModel.current)
        setEditingAngles(['FRONT'])
        normalGenerationConfig.current = {}
      }
      acceptedAngles.current.clear(); setEditingImage(image); setEditingGeneration({ mode: 'edit', references: [{ file_id: image.file_id!, role: 'design' }], edit_instruction: '' });  setPage('generation') }}
    feedback={<>{openingUnsaved && <Alert type="info" message={uiText("请先保存详情，再生成或修改图片")} />}{imageError && <Alert type="error" message={imageError} action={resource && <Button onClick={() => void reloadImages(resource.id)}>{uiText("重试读取图片")}</Button>} />}</>}
    candidates={angle => kind !== 'character' && <>{imageError && <Alert type="error" message={imageError} />}{candidates.filter(candidate => candidate.angle === angle && !images.some(image => image.file_id === candidate.fileId)).map(candidate => <div key={candidate.fileId}>
      <Image width={112} src={buildFileDownloadUrl(candidate.fileId)} alt={uiText("待采用候选")} /><Button disabled={busy} onClick={async () => { if (!resource) return; setBusy(true); try { await StudioEntitiesApi.createImage(kind, resource.id, { file_id: candidate.fileId, view_angle: candidate.angle }); await reloadImages(resource.id) } catch { setImageError(uiText("采用候选失败，请重试")) } finally { setBusy(false) } }}>{uiText("加入视角文件夹")}</Button>
    </div>)}</>}
    status={angle => { if (kind === 'character') return null; const task = tasks[angle as Angle]; return task ? <>{task.error ?? uiText(({ queued: '排队中', running: '生成中', submitting: '正在提交', succeeded: '生成成功', failed: '生成失败', cancelled: '已取消' } as Record<string,string>)[task.status])}{(task.status === 'failed') && <Button size="small" onClick={() => { if (generationLook) {
        openGeneration()
        setEditingAngles([angle as Angle])
        return
      }
      acceptedAngles.current.delete(angle as Angle)
      void generate([angle as Angle], editingGeneration) }}>{uiText("重试")}</Button>}</> : null }} onGenerate={() => {
        if (kind !== 'actor') openGeneration()
        else if (trialActor) actorTrial.generate()
        else if (!assetId) setNewTrial(true)
      }} />
  const libraryAction = resource?.project_id && (kind === 'character' ? (
    resource.default_actor_id
      ? <Button disabled={controlsBusy} onClick={() => manageActor(resource.default_actor_id!)}>{uiText('从默认演员入库')}</Button>
      : <Button disabled={dirty || controlsBusy} href={`/projects/${encodeURIComponent(resource.project_id)}?tab=actors`}>{uiText('选择或新建项目演员入库')}</Button>
  ) : resource.library_copy_id
    ? <Button type="link" target="_blank" rel="noopener noreferrer" href={resourceAssetUrl(kind, resource.library_copy_id)}>{uiText("查看库中资产")}</Button>
    : actorCopy && fullDetail ? null : <Button disabled={dirty || controlsBusy} onClick={enterLibrary}>{uiText("进入资产库")}</Button>)
  const detailBody = <AssetDetailLayout compact={detailCompact} fields={<>
    {objectKind && onKindChange && !resource && <>
      <label>{uiText("资源类型")}
        <Select aria-label={uiText("资源类型")} value={kind === 'actor' || kind === 'costume' ? objectKind : kind} disabled={busy || generating || analysisBusy}
          options={(['character', 'scene', 'prop'] as const).map(value => ({ value, label: uiText(labels[value]) }))}
          onChange={value => onKindChange(value, name, description)} />
      </label>
      {objectKind !== kind && <Alert type="warning" message={uiText("资源类型与本场对象不同，创建后无法自动关联。改回同类即可自动关联。")} />}
    </>}
    {kind === "actor" && (detailsLocked || openingUnsaved) && <small>{uiText("外貌资料尚未生效，确认并保存后才会用于生成。")}</small>}
    {forCasting && resource?.project_id && resource.id === assetId &&
      <Alert type="info" message={uiText('正在修改项目演员「{{name}}」，所有选用该演员的角色都会看到已保存的变更。', { name: resource.name })} />}
    {open && kind === 'actor' && resource?.project_id && resource.id === assetId && !loadFailed && !creatingRole && !actingRole &&
      <ActingRoles key={resource.id} projectId={resource.project_id} actorId={resource.id} onOpen={setActingRole} />}
    {resource?.derived_from_name && <small>{uiText('衍生自「{{name}}」', { name: resource.derived_from_name })}</small>}
    {detailFields}
    {lasting && <section><h3>{uiText("长期参考")}</h3>{referenceSection()}</section>}
  </>} pictures={kind === 'character' && resource && (!assetId || resource.id === assetId)
    ? <div className="h-full overflow-y-auto">
        <div ref={setLookPanel} />
        {(!!images.length || imageError) && detailPictures}
      </div>
    : detailPictures} />
  const castCheck = castUnavailable && <ResourceEditorFrame id={drawerId} drawer={isDrawer} inline={inline}
    open={open} title={uiText('角色设定')} backLabel={uiText('返回')} onClose={onClose}
    actions={null} renderToolbar={renderToolbar}>
    <Alert type="info" message={busy ? uiText('正在核对资料') : error}
      action={!busy && <Button onClick={refreshCast}>{uiText('重新读取选角')}</Button>} />
  </ResourceEditorFrame>
  if (open && updatingCopy && resource) return <ResourceEditorFrame
    id={drawerId} open drawer={isDrawer} inline={inline} renderToolbar={renderToolbar}
    title={updatingCopy.reverse ? uiText('资料更新 · 资产库到项目') : uiText('资料更新 · 项目到资产库')} backLabel={uiText('返回编辑')} actions={null}
    onClose={() => {
      if (copyPreview) setCopyPreview(false)
      else if (!busy) {
        setUpdatingCopy(undefined)
        requestAnimationFrame(() => actorMenu.current?.focus({ preventScroll: true }))
      }
    }}>
    {dirty && <Alert message={uiText('未保存的修改仍留在编辑器。本次只核对已保存的资料。')} />}
    <ActorLibraryReview previewOpen={copyPreview} onPreview={setCopyPreview} onUpdated={() => recordSave(uiText('演员资料更新'))}
      onDraft={trackReview} drafts={reviewDrafts.current} key={resource.id + updatingCopy.libraryId + updatingCopy.reverse} projectActorId={resource.id} {...updatingCopy}
      onProjectUpdated={latest => { reconcile(latest, pending()); void reloadImages(latest.id) }}
      busy={busy} setBusy={setBusy} />
  </ResourceEditorFrame>
  return <>
    {castCheck}
    <ResourceEditorFrame onBodyReady={setDrawerBody} id={drawerId} className={fullDetail && page !== 'publish' ? 'actor-detail-page' : undefined} drawer={isDrawer} inline={inline} renderToolbar={renderToolbar} open={showingEditor} title={title} titleExtra={<>{resource?.origin && resource.origin !== 'created' && !converted && <Tag>{uiText(({ upload: '上传', project: '项目转化', library: '资产库导入' } as Record<string, string>)[resource!.origin!])}</Tag>}{fullDetail && (projectId || converted) ? <Tag>{converted ? resource.details_editable ? uiText("从角色转化") : uiText("从角色转化 · 详情只读") : kind === 'character' ? uiText("制作角色") : uiText("项目专属")}</Tag> : null}
      {sourceRole?.project_id && sourceRole.id === resource?.source_character_id && sourceRole.library_copy_id === resource.id &&
        <a target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(sourceRole.project_id)}/roles/${encodeURIComponent(sourceRole.id)}/edit`}>
          {uiText("原角色")} · {sourceRole.name}
        </a>}
    </>}
      escapeToParent={page !== 'editor' && (!fullDetail || page === 'publish')}
      backLabel={fullDetail && page !== 'publish' || page === 'editor' ? uiText("返回") : uiText("返回对象")} onClose={fullDetail && page !== 'publish' ? () => { if (busy || generating || analysisBusy || dirty || reviewDirty) setCloseRequested(true); else void closeEditor() } : close} actionsRef={setReferenceToolbar}
      actions={fullDetail && page !== 'publish' ? <Space>{(detailsLocked ? <Button disabled={busy || loadFailed} onClick={() => Modal.confirm({ title: uiText("为此{{value1}}添加详情？", { value1: uiText(labels[kind]) }), content: uiText("保存后，详情将参与后续生成，可能与现有图片不一致。现有图片不会自动更新，请根据创作需要决定是否继续。"), okText: uiText("继续编辑"), cancelText: uiText("取消"), onOk: () => {
        if (kind === 'actor') {
          if (resource?.visual_style) setVisualStyle(resource.visual_style)
          if (resource?.style) setStyle(resource.style)
        }
        setOpeningDetails(true)
      } })}>{description || Object.values(facts).some(Boolean) ? uiText("编辑详情") : uiText("添加详情")}</Button> : <Button disabled={busy || generating || analysisBusy || loadFailed} onClick={() => void save()}>{creatingWithActor ? uiText("创建并选用") : uiText("保存设定")}</Button>)}
        {kind === 'actor' && !forCasting && resource?.project_id && <Button disabled={dirty || controlsBusy}
          onClick={() => setCreatingRole(true)}>{uiText("用此演员新建制作角色")}</Button>}
        {kind === 'actor' && actorActions.length > 0 && <Dropdown trigger={['click']} menu={{ items: actorActions }}>
          <Button ref={actorMenu} disabled={controlsBusy}>{uiText('更多操作')}</Button>
        </Dropdown>}
        {libraryAction}</Space> : page === 'references' ? null : <Space wrap>{page === 'publish' ? <>{!isDrawer && <Button disabled={busy} onClick={() => setPage('editor')}>{uiText("返回编辑")}</Button>}
        <Button type="primary" loading={busy} disabled={!!imageError || !publishName.trim() || (actorCopy ? naming.blocked || !review.valid : !images.some(image => image.file_id))} onClick={() => void publish()}>{importedActor ? uiText('确认另建库演员') : uiText('确认入库')}</Button>
      </> : (page === 'adopt' ? <>
        {!isDrawer && <Button onClick={() => setPage('editor')}>{uiText("返回编辑")}</Button>}
        <Button loading={busy} onClick={() => void (!assetId ? saveAndClose() : save())}>{resource ? uiText("保存不采用") : uiText("仅创建不采用")}</Button>
        <Button type="primary" loading={busy} disabled={adoptionIndex === undefined} onClick={() => void (!assetId ? saveAndClose(subjectImages[adoptionIndex!]) : save(subjectImages[adoptionIndex!]))}>{resource ? uiText("采用为主图") : uiText("采用并创建")}</Button>
      </> : page === 'generation' ? <>
        {!isDrawer && <Button aria-label={uiText("取消")} onClick={() => setPage('editor')}>{uiText("取消")}</Button>}
        <Button type="primary" onClick={() => { setGeneration(editingGeneration); setSelectedAngles(editingAngles); setPage('editor') }}>{uiText("应用并返回")}</Button>
      </> : <>
        {kind === 'actor' && actorTrial.actions}
        {kind !== 'character' && kind !== 'actor' && <Button disabled={busy || generating || analysisBusy || loadFailed} onClick={() => { setEditingGeneration(generation); setEditingAngles(selectedAngles); setPage('generation') }}>{uiText("生成设置")}{!assetId && ` · ${(selectedAngles.length ? selectedAngles : ['FRONT']).map(angleLabel).join('、')}`}</Button>}
        <Button loading={busy} disabled={generating || analysisBusy || loadFailed} onClick={createOnly}>{resource || assetId ? uiText("保存设定") : uiText("仅创建")}</Button>
        {kind !== 'character' && kind !== 'actor' && <Button aria-label={generation.mode === 'edit' ? dirty ? uiText("保存并生成修改图片") : uiText("生成修改图片") : !resource ? uiText("创建并生成") : dirty ? uiText("保存并生成") : uiText("生成图片")} type="primary" loading={generating} disabled={busy || analysisBusy || loadFailed || !!activeTasks.length} onClick={() => void generate()}>{generation.mode === 'edit' ? dirty ? uiText("保存并生成修改图片") : uiText("生成修改图片") : !resource ? uiText("创建并生成") : dirty ? uiText("保存并生成") : uiText("生成图片")}{generation.mode !== 'edit' && ` · ${(selectedAngles.length ? selectedAngles : ['FRONT']).map(angleLabel).join('、')}`}</Button>}
      </>)}</Space>}>
      {(!fullDetail) && <p><Tag>{converted ? resource.details_editable ? uiText("从角色转化") : uiText("从角色转化 · 详情只读") : resource ? resource.project_id ? uiText("项目专属") : uiText("共享资产") : projectId ? uiText("项目专属") : uiText("共享资产")}</Tag></p>}
      {!fullDetail && resource?.project_id && page !== 'publish' && <Space wrap>
        {libraryAction}
        {kind !== 'character' && dirty && <span>{uiText("保存设定后可进入资产库。")}</span>}
      </Space>}
      {resource && page === 'editor' && Object.keys(conflicts).map(key => {
        const labels: Record<string, string> = { name: '名称', description: '角色设定', supplementary_info: '补充信息',
          tags: '标签', visual_style: '画面风格', style: '题材风格' }
        const label = labels[key] ?? ASSET_FIELDS.actor.find(field => field.key === key)?.label ?? key
        const current = personSettings(resource)[key as keyof Fields]
        const mine = (payload as Fields)[key as keyof Fields]
        return <Alert key={key} type="warning" showIcon message={uiText(label)}
          description={<><div>{uiText('最新资料')} {String(current ?? '') || uiText('空')}</div>
            <div>{uiText('我的修改')} {String(mine ?? '') || uiText('空')}</div></>}
          action={<Space wrap>
            <Button onClick={() => decide(key, true)}>{uiText('采用最新资料')}</Button>
            <Button onClick={() => decide(key, false)}>{uiText('保留我的修改')}</Button>
          </Space>} />
      })}
      {reviewDirty && <Alert message={uiText('有未提交的手改内容，请选择手改核对')} />}
      {!busy && !dirty && page === 'editor' && recoverable.map(entry =>
        <Alert key={entry.draftKey} type="info" showIcon message={uiText('本机未保存的设定')}
          description={[new Date(entry.updated).toLocaleString(), ...Object.values(entry.changes)].filter(Boolean).join(' · ')}
          action={<Button onClick={() => void recover(entry)}>{uiText('恢复本机草稿')}</Button>} />)}
      {kind === 'actor' && nameConflict.notice}
      {error && <Alert type="error" showIcon message={error} action={loadFailed && <Button onClick={() => setLoadRetry(value => value + 1)}>{uiText("重试读取对象")}</Button>} />}
      {fullDetail && page !== 'publish' ? detailBody : page === 'publish' ? <div className="resource-editor-fields"><h3>{uiText("进入资产库 · 独立副本")}</h3>
        <label>{uiText("副本名称")}<Input aria-label={uiText("副本名称")} maxLength={255} value={publishName} disabled={busy} onChange={event => actorCopy ? naming.setName(event.target.value) : setPublishName(event.target.value)} /></label>
        {actorCopy && naming.notice}
        {actorCopy ? <>
          {importedActor && <Alert type="info" message={uiText('另建后独立维护，不会修改原库演员。如需修正原档，请返回并查看导入来源。')} />}
          <p>{uiText("从项目演员 {{name}} 复制所选资料到资产库，原档保留，双方独立维护。", { name: resource?.name })}</p>
          {dirty && <Alert type="info" message={uiText('仅复制已保存内容，未保存的修改仍留在编辑器。')}
            description={Object.keys(pending().changes).map(key => uiText(ASSET_FIELDS.actor.find(field => field.key === key)?.label ??
              ({ name: '名称', tags: '标签', supplementary_info: '补充信息', visual_style: '画面风格', style: '题材风格', references: '参考图' } as Record<string, string>)[key] ?? key)).join('、')}
            action={<Button disabled={busy} onClick={async () => {
              if (await save()) {
                review.reset()
                naming.setName(undefined)
                setPublishName(savedResource.current?.name ?? '')
                setPage('publish')
              }
            }}>{uiText('先保存再核对')}</Button>} />}
          <ActorCopyPhotos review={review} disabled={busy} publish previewOpen={copyPreview} onPreview={setCopyPreview} />
          <ActorCopyReview review={review} disabled={busy} />
        </> : kind === 'character' ? <Alert type="info" message={uiText("将角色转为独立演员，只复制下列档案照并保留主图和各视角默认图。定妆照、角色设定、选角和生成记录留在项目中。")} />
          : <p>{uiText("原项目对象保留，副本后续分别维护。将复制名称和全部有效图片，保留主图及各视角默认图，不复制基础设定或生成历史。")}</p>}
        {!actorCopy && !busy && !imageError && !images.some(image => image.file_id) && <Alert type="warning" message={kind === 'character' ? uiText("角色档案照已停写，请前往演员详情维护档案照。") : uiText("请先添加或生成有效图片，再进入资产库。")} />}
        {imageError && <Alert type="error" message={imageError} action={resource && <Button onClick={() => void reloadImages(resource.id)}>{uiText("重试读取图片")}</Button>} />}
        {!actorCopy && <div className="resource-reference-grid">{images.filter(image => image.file_id).map(image => <div key={image.id}><Image src={buildFileDownloadUrl(image.file_id!)} alt={uiText("入库图片 {{id}}", { id: image.id })} />{image.view_angle && angleLabel(image.view_angle)}{image.is_primary && <Tag>{uiText("主图")}</Tag>}{image.is_view_default && <Tag>{uiText("视角默认")}</Tag>}</div>)}</div>}
      </div> : page === 'adopt' ? <div className="resource-editor-fields"><h3>{uiText("是否使用参考主体作为主图？")}</h3><p>{uiText("选择一张图片后将复制为当前对象的独立主图；当前已有图片继续保留。")}</p>
        <div className="resource-reference-grid">{subjectImages.map((reference, index) => <Button className="resource-reference-tile" key={`${reference.file_id}:${index}`} aria-pressed={adoptionIndex === index}
          onClick={() => setAdoptionIndex(index)}><Image preview={false} src={buildFileDownloadUrl(reference.file_id)} alt={uiText("参考主体图片 {{value1}}", { value1: index + 1 })} />{reference.view_angle ? angleLabel(reference.view_angle) : uiText("未标注视角（采用时归入正面）")} {uiText("· 图片")} {index + 1}</Button>)}</div>
      </div> : page === 'references' ? referencePicker : page === 'generation' ? generationPanel : <>
        {Object.keys(generation).length > 0 && <Alert type="info" message={uiText("已应用生成设置")} action={<Button onClick={() => { setGeneration({}); setSelectedAngles(['FRONT']) }}>{uiText("恢复默认")}</Button>} />}
        {!assetId ? <div className="resource-create-content">{settings}
          <Collapse ghost items={[
            { key: 'style', label: uiText("风格 · {{visualStyle}} · {{style}}", { visualStyle, style }), children: <ProjectVisualStyleAndStyleFields disabled={busy || generating || analysisBusy || loadFailed} visual_style={visualStyle} style={style} options={options} onChange={next => { setVisualStyle(next.visual_style); setStyle(next.style) }} /> },
            { key: 'references', label: uiText("参考图片 · {{value1}}", { value1: references.length ? `${references.length} 张` : '未选择' }), children: referenceSection() },
          ]} />

          {resource && <><Link to={kind === 'character' ? `/projects/${encodeURIComponent(resource.project_id ?? projectId!)}/roles/${encodeURIComponent(resource.id)}/edit` : resourceAssetUrl(kind, resource.id)}>{uiText("查看完整详情")}</Link>{pictures}</>}
        </div> : !mobile ? <div className="resource-editor-desktop"><div>{settings}<h3>{uiText("参考")}</h3>{referenceSection()}</div><div>{pictures}</div></div>
        : <Tabs className="resource-editor-mobile" activeKey={section} onChange={next => {
          const content = document.getElementById(drawerId)?.querySelector('.resource-editor-body, .ant-drawer-body')
          const body = content?.closest('.project-workbench-content, .management-panel') ?? content
          if (body) sectionScroll.current[section] = body.scrollTop
          setSection(next)
          requestAnimationFrame(() => { if (body) body.scrollTop = sectionScroll.current[next] ?? 0 })
        }} items={[
          { key: 'settings', label: uiText("设定"), children: settings }, { key: 'references', label: uiText("参考"), children: referenceSection() }, { key: 'images', label: uiText("图片"), children: pictures },
        ]} />}
      </>}
    </ResourceEditorFrame>
    {open && newTrial && kind === 'actor' && !resource && !assetId && <AppearanceCandidateDrawer
      projectId={projectId} onClose={() => setNewTrial(false)} onCreated={async id => {
        const { data } = await StudioEntitiesApi.get('actor', id)
        if (data) await onSaved?.(data as Resource)
      }} />}
    {fullDetail && <Modal title={uiText("智能检测")} forceRender open={analysisOpen} onCancel={() => setAnalysisOpen(false)} footer={<Button aria-label={uiText("完成")} onClick={() => setAnalysisOpen(false)}>{uiText("完成")}</Button>}>{analysis}</Modal>}
    {fullDetail && <AssetGenerationDialog label={labels[kind]} referencePurpose={purpose} referenceUploading={referenceUploading || referencePreview || (savingReference && busy)} references={page === 'references'} editing={editingGeneration.mode === 'edit'} open={page === 'generation' || page === 'references'} generating={generating} dirty={dirty && !generationLook}
      disabled={(!!initialLook && (!showPreview || editingAngles.some(angle => !previews[angle]?.render_id))) || needsDecision || missingProfile || profileBusy || (!!generationLook && !editingAngles.length) || (showPreview && (previewBusy || !!previewError)) || (imageBased && !editingGeneration.references?.some(reference => !['costume', 'prop', 'style'].includes(reference.role))) || busy || analysisBusy || loadFailed || !selectedModel || !imageModels.some(model => model.id === selectedModel) || !!activeTasks.length}
      error={generationLook ? error : error && uiText("生成提交失败，请核对详情后重试")} onCancel={() => {
        if (page === 'generation') {
          lookSettings.clear()
          setGenerationLook(undefined)
          if (initialLook) onClose()
        }
        setPage(page === 'references' ? pickerReturn : 'editor')
      }} onGenerate={() => { void generate(editingAngles, generationInputs) }}>
      {error && <Alert type="error" message={error} />}{page === 'references' ? referencePicker : generationPanel}
      {Object.entries(tasks).filter(([, task]) => task?.status === 'failed').map(([angle, task]) => <Alert key={angle} type="error" message={`${angleLabel(angle)}：${task?.error}`} />)}
    </AssetGenerationDialog>}
    {open && kind === 'character' && (assetId || resource) && <CharacterLooks
      panel={lookPanel} onCommitted={rememberSave} onSelection={setLookId} onOpen={() => setLooksOpen(true)} profileLook={initialLook ?? profileLook} onGenerate={openGeneration}
      generationDisabled={page === 'publish' || openingUnsaved || busy || generating || analysisBusy || loadFailed || !!activeTasks.length}
      key={assetId ?? resource!.id} characterId={assetId ?? resource!.id}
      projectId={resource?.project_id ?? undefined} characterName={resource?.name} views={views}
      selectionDisabled={dirty || controlsBusy} open={looksOpen} onClose={() => setLooksOpen(false)} onState={setLookState} saveRef={saveLook} />}
    {open && relation && resource?.id === assetId && <ActorRelation key={relation.id} {...relation} onClose={() => setRelation(undefined)} />}
    {open && deriving && resource && resource.id === assetId && <ActorDerivation onDenied={() => setLoadRetry(value => value + 1)} pictures={images} source={resource} onClose={() => setDeriving(false)} />}
    {open && managedActor && kind === 'character' && resource?.project_id && <ResourceEditorDrawer
      key={managedActor} open drawer forCasting kind="actor" projectId={resource.project_id} assetId={managedActor}
      onSaved={() => recordSave(uiText('项目演员'))}
      onMainImageSaved={() => recordSave(uiText('演员档案照'))}
      onClose={refreshCast} />}
    {open && actorEditor && kind === 'character' && projectId && <ResourceEditorDrawer
      open drawer forCasting kind="actor" projectId={projectId} assetId={actorEditor.id}
      onSaved={actor => {
        if (!actorEditor.id) {
          setActorEditor({ id: actor.id })
          recordSave(uiText("项目演员"))
        }
      }}
      onClose={() => {
        if (actorEditor.id) setDraftActor(actorEditor.id)
        setActorEditor(undefined)
      }} />}
    {open && actingRole && kind === 'actor' && resource?.project_id && <ResourceEditorDrawer
      key={actingRole} open drawer kind="character" projectId={resource.project_id} assetId={actingRole}
      onClose={() => setActingRole(undefined)} />}
    {open && creatingRole && kind === 'actor' && resource?.project_id && <ResourceEditorDrawer
      key={resource.id} open kind="character" projectId={resource.project_id}
      seed={{ name: resource.name, actorId: resource.id }} onClose={() => setCreatingRole(false)} />}
    {open && <AssetDetailLeaveGuard onDiscard={discardEditing} reviewDirty={reviewDirty} navigationManaged={draftHost.managed} dirty={dirty || reviewDirty || lookState.dirty} busy={busy || generating || lookState.busy} detecting={analysisBusy} canCancelDetection={analysisBusy && !analysisCancelling} cancellingDetection={analysisCancelling} partialSave={false}
      savedActions={savedActions}
      saveAction={reviewDirty ? uiText("保留手改稿并保存设定后离开") : creatingWithActor ? uiText("创建并选用后离开") : undefined}
      closeRequested={closeRequested} onContinue={() => setCloseRequested(false)} onClose={closeEditor} save={saveBeforeLeaving} cancelDetection={() => analysisCancel.current()} />}
  </>
}


export function resourceAssetUrl(kind: ResourceKind, id: string) {
  const route = { actor: 'actors', character: 'characters', scene: 'scenes', prop: 'props', costume: 'costumes' }[kind]
  return `/assets/${route}/${encodeURIComponent(id)}/edit`
}
