import { TextComparison } from '../../../components/TextComparison'
import { CastingInputs } from './CastingInputs'
import { departments } from './CanvasDesign'
import type { VideoCard } from './videoCardOptions'
import { nextReviewCard, positionBasis, replacementDraft } from './positionDraft'
import { PromptBasisEditor } from './PromptBasisEditor'
import { useUiText } from '../../../uiText'
import { CanvasAssociations, type AssociationEntry, type AssociationDetailContext } from './CanvasAssociations'
import { associationSources, includeConnectedSources, pendingOutputLabel, associationIssues } from './associationSources'
import { InputBindingReferences } from './InputBindingReferences'
import { DesignVideoMediaUses } from './DesignVideoMediaUses'
import { Alert, Checkbox, Input, Dropdown, Popover, Space, Switch, theme } from 'antd'
import { ArrowUpOutlined, DownOutlined, ExclamationCircleTwoTone } from '@ant-design/icons'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { AudioCapability, CanvasResolvedOutput, ImageModelCard, ModelCategoryKey, TextModelCard } from '../../../services/generated'
import type { CardRendererProps } from './rendererRegistry'
import { useGraphRules } from './CanvasCatalogContext'
import { NamedImageSummary } from './NamedImageSummary'
import { VideoInputBindings } from './VideoInputBindings'
import { ModelMaterialCandidateDetails } from './ModelMaterialCandidateDetails'
import { VideoMaterialCandidateDetails } from './VideoMaterialCandidateDetails'
import { PromptEditor, type PromptEditorHandle } from './PromptEditor'
import type { EditorPromptDocument } from './inputBindings'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { bindingReferences, editorPrompt, promptInputPort, withEditorPrompt, withoutInputBinding } from './inputBindings'
import { useCardCandidates } from './useCardCandidates'
import { MediaPreview } from './MediaContentEditor'
import { MediaResultsPreview } from './MediaResultsPreview'
import { ImageModelParameters, VideoModelParameters } from './ModelParameters'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { sourceKey, referencesIn } from './promptRules'
import { resultScopeIncludes } from './resultConnections'
import { referenceLabels } from './referenceLabels'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { activeNode, canvasNodeStageLabels, canvasNodeLabel, resultOnlyInHistory } from './useGenerationCanvasRuntime'
import { WritePromptContext, PromptDraftContext, PromptEditingContext } from './PromptEditingContext'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CardComposer } from './CardComposer'
import { compiledVideoReferences, isEditCapabilityIssue, videoAudioCapabilities, videoOutputChoices, videoRatios, videoReferenceIssue, videoReferenceMode, videoReferenceUses } from './videoCardOptions'
import { CanvasModelSelect } from './CanvasModelSelect'
import './materialComposer.css'

function audioCapabilityStatus(capability?: AudioCapability) {
  if (capability?.declaration === 'supported') return capability.connected ? '可用' : '模型支持，当前适配器未接入'
  return capability?.declaration === 'unsupported' ? '不支持' : '未知'
}

/** 模型卡共享受控 Composer 布局，参数由各模态组件表达。 */
export function ModelRenderer({ smartRequest, promptRequest, card: raw, savedCard, savedRevision, documentPending, document, disabled, onChange, onModelSelect, onPendingVideoDuration, modelName, defaultModelReason, capability, capabilityError, references, modelOutputs, node, busy, checking, runDisabled, onPrecheck, productionAssociation, sourceActions, defaultModelId, onLocateDesign, editorOpen, suppressAutomaticDefaults }: CardRendererProps) {
  const uiText = useUiText()
  const { token } = theme.useToken()
  const promptEditor = useRef<PromptEditorHandle>(null)
  const management = useRef<HTMLDetailsElement>(null)
  const attemptedDefault = useRef<string | undefined>(undefined)
  const [referenceTools, setReferenceTools] = useState<HTMLDivElement | null>(null)
  const card = raw as TextModelCard | ImageModelCard | VideoCard
  const generated = card.type === 'model.video' ? (card as VideoCard).generated_prompt : undefined
  const linkedShot = document.cards?.some(source =>
    source.type === 'direction.shot' && 'productions' in source && source.productions?.some(item => item.model_card_id === card.id))
  const protectedPrompt = !!generated || (card.type === 'model.video' && !!linkedShot)
  const writePrompt = useContext(WritePromptContext)
  const [designOpen, setDesignOpen] = useState(false)
  const [reviewNext, setReviewNext] = useState<string>()
  const [corrections, setCorrections] = useState<0 | 1 | 2>(0)
  const [reviewing, setReviewing] = useState(false)
  const [writing, setWriting] = useState(false)
  const fromShot = linkedShot && card.type !== 'model.text'
  const hasBody = card.prompt?.segments?.some(part => part.kind !== 'text' || part.text)
  const openedPrompt = useRef<number>()
  useEffect(() => {
    if (!promptRequest || !editorOpen || openedPrompt.current === promptRequest) return
    openedPrompt.current = promptRequest
    if (!fromShot || disabled || busy) return
    if (hasBody || smartRequest) setWriting(true)
    else setDesignOpen(true)
  }, [smartRequest, promptRequest, editorOpen, fromShot, disabled, busy, hasBody])
  const [suggestion, setSuggestion] = useState('')
  const [assistantBusy, setAssistantBusy] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [promptDraft, setPromptDraft] = useState<EditorPromptDocument>()
  const promptSession = useId()
  const editingKey = card.id + ':' + promptSession
  const editingPrompt = !!promptDraft
  const reportEditing = useContext(PromptEditingContext)
  const reportDraft = useContext(PromptDraftContext)
  useLayoutEffect(() => {
    if (!promptDraft) return
    reportDraft(editingKey, () => withEditorPrompt(card, promptEditor.current?.readVisible() ?? promptDraft))
    return () => reportDraft(editingKey)
  }, [card, editingKey, promptDraft, reportDraft])
  useEffect(() => {
    reportEditing(editingKey, editingPrompt)
    return () => reportEditing(editingKey, false)
  }, [editingKey, editingPrompt, reportEditing])
  const [editRisk, setEditRisk] = useState(false)
  const [confirmedHere, setConfirmedHere] = useState(false)
  const confirmationKey = JSON.stringify(['jellyfish:prompt-edit', document.project_id, document.id, card.id])
  const startPromptEdit = () => {
    let confirmed = confirmedHere || generated?.edit_confirmed
    try { confirmed ||= localStorage.getItem(confirmationKey) === '1' } catch { /* Saved card confirmation remains available. */ }
    if (protectedPrompt && !confirmed) setEditRisk(true)
    else setPromptDraft(editorPrompt(card))
  }
  useEffect(() => { setPromptDraft(undefined); setEditRisk(false); setConfirmedHere(false) }, [card.id])

  const videoCard = card.type === 'model.video' ? card as VideoCard : undefined
  const incomingEdges = videoCard ? document.edges?.filter(edge => edge.target_card === card.id) || [] : []
  const referenceSources = new Set(incomingEdges.map(edge => edge.source_card))
  const referenceScope = videoCard && JSON.stringify([document.id, card.id, card.model_id, capability, videoCard.video_intent, incomingEdges,
    document.input_order?.[card.id], document.cards?.filter(source => referenceSources.has(source.id) && source.type?.startsWith('reference.')),
    videoCard.input_bindings?.map(binding => [sourceKey(binding.source), binding.input_port, binding.subject_name || '']),
    videoCard.design_media_uses, videoCard.excluded_subject_card_ids, videoCard.config])
  const [pausedScope, setPausedScope] = useState<string>()
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(refreshTimer.current), [card.id])
  const onPromptActivity = (composing: boolean) => {
    clearTimeout(refreshTimer.current)
    setPausedScope(referenceScope)
    if (!composing) refreshTimer.current = setTimeout(() => setPausedScope(undefined), 400)
  }
  const savedModelId = (savedCard?.type === 'model.video') && 'model_id' in savedCard ? savedCard.model_id : undefined
  const refreshPaused = !!referenceScope && pausedScope === referenceScope
  const resolved = useCardCandidates((document.project_id || ''), document.id, card.id, savedRevision, modelOutputs, true, videoCard && capability, videoCard && { paused: refreshPaused, modelId: savedModelId })
  const { cardTitles, cardDefinitions, candidatePorts, portLabels } = useGraphRules()
  const adopted = card.input_bindings || []
  const formalOutputs = resolved.loading ? modelOutputs?.[card.id] || [] : resolved.outputs
  const preview = !documentPending && !resolved.loading && resolved.compiled?.revision === savedRevision ? resolved.compiled : undefined
  const roles = Object.entries(departments).filter(([role]) => document.design_requirements?.[role])
  const videoOutputs = [...resolved.candidates, ...(resolved.compiled?.media || [])]
  const videoCompilation = videoCard?.model_id === savedModelId ? resolved.compiled : undefined
  const savedVideo = videoCard && videoCompilation ? compiledVideoReferences(videoCard, videoCompilation) : undefined
  const refreshingVideo = !!videoCard && (documentPending || resolved.loading || refreshPaused || resolved.error)
  const videoUses = videoCard && !savedVideo ? videoReferenceUses(videoCard, videoOutputs) : []
  const videoMode = videoCard?.video_intent === 'edit' ? 'edit_video' : savedVideo?.mode ?? videoReferenceMode(videoUses)
  const [secondsDraft, setSecondsDraft] = useState<string>()
  const videoOutput = videoCard && videoOutputChoices(videoCard.config, capability, videoMode, secondsDraft)
  const durationPending = !!(videoCard && editorOpen && !disabled && (secondsDraft !== undefined || videoOutput?.invalidSeconds))
  useLayoutEffect(() => {
    if (!durationPending || !onPendingVideoDuration) return
    onPendingVideoDuration(card.id)
    return () => onPendingVideoDuration(undefined)
  }, [card.id, durationPending, onPendingVideoDuration])
  const commitSeconds = () => {
    if (!videoCard || !videoOutput || secondsDraft === undefined) return true
    if (disabled || (!capability && videoCard.video_intent !== 'edit')) return false
    const { seconds, invalidSeconds } = videoOutput
    if (invalidSeconds) return false
    if (seconds !== (videoCard.config?.seconds ?? null)
      && onChange({ ...videoCard, config: { ...videoCard.config, seconds } }) === false) return false
    setSecondsDraft(undefined)
    return true
  }
  const plannedFramePair = document.storyboard?.shots.some(shot => shot.segments?.some(segment =>
    segment.model_card_id === card.id && segment.mode === 'first_last_frames'))
  const { audioSwitch, nativeAudio, defaultAudio } = videoAudioCapabilities(capability, videoMode)
  const someModeHasNativeAudio = Object.values(capability?.video_modes || {}).some(rule => rule.supported && rule.native_audio_output)
  const videoAdoptionIssue = (next: VideoCard) => {
    const issue = capability && videoReferenceIssue(capability, videoReferenceUses(next, videoOutputs, true), next.prompt, next.video_intent !== 'edit' && plannedFramePair)
    return issue ? uiText(issue) : undefined
  }
  const editVideo = videoCard?.video_intent === 'edit'
  const category = card.type?.split('.')[1] as ModelCategoryKey
  const [intentChange, setIntentChange] = useState<{ before: VideoCard; after: VideoCard }>()
  const leavingBindings = (next: VideoCard) => adopted.filter(binding => !next.input_bindings?.some(input => input.id === binding.id))
  const changeVideo = (next: VideoCard) => {
    if (!videoCard || (next.video_intent || 'generate') === (videoCard.video_intent || 'generate')) return onChange(next)
    if (leavingBindings(next).length || videoCard.design_media_uses?.length !== next.design_media_uses?.length) {
      setIntentChange({ before: videoCard, after: next })
      return false
    }
    return onChange(next)
  }
  useEffect(() => {
    if (disabled || suppressAutomaticDefaults) {
      attemptedDefault.current = undefined
      return
    }
    if (!card.model_id && defaultModelId && attemptedDefault.current !== defaultModelId) {
      attemptedDefault.current = defaultModelId
      onModelSelect?.(defaultModelId, 'system-default')
      return
    }
  }, [card, defaultModelId, disabled, onModelSelect, suppressAutomaticDefaults])
  const imageReferenceMode = capability?.image_modes?.edit || capability?.image_modes?.reference_image
  const adoptedImages = new Map<string, CanvasResolvedOutput>()
  if (card.type === 'model.image') {
    const direct = new Set(adopted.map(binding => sourceKey(binding.source)))
    for (const output of resolved.compiled?.media || []) {
      const key = sourceKey(output.source)
      if (output.modality === 'image' && output.available !== false && (direct.has(key) || output.design_sources?.length)) adoptedImages.set(key, output)
    }
    for (const output of resolved.candidates) {
      const key = sourceKey(output.source)
      if (output.modality === 'image' && (output.available !== false || output.processing_status) && direct.has(key)) adoptedImages.set(key, output)
    }
  }
  const hasReadyImage = [...adoptedImages.values()].some(output => output.available !== false)
  const imageMode = hasReadyImage ? imageReferenceMode : capability?.image_modes?.text_to_image
  const maxImageReferences = imageReferenceMode?.max_reference_images ?? capability?.max_reference_images
  const imageReferenceIssue = (output: CanvasResolvedOutput) => {
    if (card.type !== 'model.image' || output.modality !== 'image' || adoptedImages.has(sourceKey(output.source))) return undefined
    if (!capability?.input_ports.includes('image')) return uiText("当前模型不支持采用参考图")
    if (typeof maxImageReferences === 'number' && adoptedImages.size >= maxImageReferences) return uiText("实际提交图片数量超出模型允许范围")
    if (!capability.supports_duplicate_reference_images && output.file_id && [...adoptedImages.values()].some(item => item.file_id === output.file_id)) {
      return uiText("当前模型不支持不同来源使用同一图片文件")
    }
    return undefined
  }
  let parameters: ReactNode = null
  if (card.type === 'model.image') parameters = <ImageModelParameters mode={imageMode} card={card as ImageModelCard} capability={capability} disabled={disabled} onChange={onChange} />
  if (videoCard && videoOutput) parameters = <VideoModelParameters card={videoCard} capability={capability} mode={videoMode}
    disabled={disabled} onChange={onChange} output={videoOutput} secondsDraft={secondsDraft}
    onSecondsDraftChange={setSecondsDraft} onSecondsCommit={commitSeconds} />
  const bindings = card.input_bindings || []
  const move = (id: string, offset: number) => {
    const next = [...bindings], index = next.findIndex(binding => binding.id === id), target = index + offset
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange({ ...card, input_bindings: next })
  }
  const diagnostics: string[] = []
  if (capability && card.type === 'model.image') {
    const value = (card as ImageModelCard).config || {}
    if (imageMode && !imageMode.supported) {
      diagnostics.push(adoptedImages.size ? uiText("当前模型不支持采用参考图，已有采用已保留") : uiText("当前模型不支持文生图"))
    } else {
      const files = [...adoptedImages.values()].map(output => output.file_id).filter(Boolean)
      if (typeof maxImageReferences === 'number' && adoptedImages.size > maxImageReferences) diagnostics.push(uiText("实际提交图片数量超出模型允许范围"))
      if (!capability.supports_duplicate_reference_images && new Set(files).size < files.length) diagnostics.push(uiText("当前模型不支持不同来源使用同一图片文件"))
      const profiles = value.target_ratio ? (imageMode?.resolution_profiles || capability.resolution_profiles)?.[value.target_ratio] : undefined
      const profile = value.resolution_profile || imageMode?.default_resolution_profile
      if (value.target_ratio && !profiles) diagnostics.push(uiText("当前模型不支持已有图片画幅，配置已保留"))
      if (profiles && profile && !profiles[profile]) diagnostics.push(uiText("当前模型不支持已有分辨率，配置已保留"))
      if ((value.count ?? 1) < (capability.min_count ?? 1) || (value.count ?? 1) > (imageMode?.max_count ?? capability.max_count ?? 10)) diagnostics.push(uiText("图片数量超出模型范围，配置已保留"))
    }
  }
  if (capability && videoCard) {
    const value = videoCard.config || {}
    const referenceIssue = savedVideo ? savedVideo.issue : !editVideo && videoReferenceIssue(capability, videoUses, videoCard.prompt, plannedFramePair)
    if (referenceIssue) diagnostics.push(uiText(referenceIssue))
    if (value.ratio && !videoRatios(capability, videoMode).includes(value.ratio)) diagnostics.push(uiText("当前模式未声明支持已有视频画幅，配置已保留"))
    if (value.resolution && !videoOutput?.resolutions.includes(value.resolution)) diagnostics.push(uiText("当前模式未声明支持已有视频分辨率，配置已保留"))
    if (typeof value.audio === 'boolean' && !audioSwitch) diagnostics.push(uiText("当前视频模式无法切换音轨，已有设置已保留"))
    if (typeof value.seed === 'number' && !capability.supports_seed) diagnostics.push(uiText("当前模型不支持已有随机种子，配置已保留"))
  }
  const nextReview = reviewing && card.type === 'model.video' ? nextReviewCard(document, card.id) : undefined
  const writingBasis = (writing || reviewing) && linkedShot && card.type !== 'model.text'
    ? positionBasis(document, card, videoCard?.config?.seconds, writing) : undefined
  const designDraft = designOpen && linkedShot && card.type !== 'model.text'
    ? replacementDraft(document, card, videoCard?.config?.seconds) : undefined
  const designIssue = designDraft && ('issue' in designDraft ? uiText(designDraft.issue) :
    diagnostics[0] || (!capability || capability.model_id !== card.model_id || durationPending || generated ||
      (videoCard ? !capability.video_modes?.[videoMode]?.supported : !imageMode?.supported)
      ? uiText('请先核对模型能力、参数和已有生成记录') : ''))
  const labelFor = (output: CanvasResolvedOutput) => {
    const source = output.source.canvas_id === document.id ? document.cards?.find(item => item.id === output.source.card_id) : undefined
    const name = source && ('name' in source && typeof source.name === 'string' ? source.name : undefined)
    const named = output.payload?.kind === 'named_image' && 'objects' in output.payload ? output.payload.objects?.map(object => object.name).join('、') : ''
    return name || named || cardTitles[source?.type || ''] || output.token || '来源'
  }
  const supportedPorts = (output: CanvasResolvedOutput) => candidatePorts(document, output.source, card.id, capability).filter(port =>
    !editVideo || port === 'text' || port === 'reference_image' || port === 'base_video'
      && adopted.some(binding => binding.input_port === port && sourceKey(binding.source) === sourceKey(output.source)))
  const hasSourceConnection = (source: CanvasResolvedOutput['source']) => source.canvas_id === document.id
    && document.edges?.some(edge => edge.target_card === card.id && edge.source_card === source.card_id
      && edge.source_port === source.port_id && resultScopeIncludes(edge.result_scope, source.position))
  const candidateSourceIssue = (output: CanvasResolvedOutput) => {
    if (output.source.canvas_id !== document.id) return uiText("来源属于其他画布")
    const source = document.cards?.find(item => item.id === output.source.card_id)
    if (!source || !hasSourceConnection(output.source)) return uiText("来源未连接")
    if (output.available === false && (!output.processing_status || output.processing_status === 'failed')) return pendingOutputLabel(output)
    if ('uploading' in source && source.uploading) return uiText("上传中")
    if ('file_id' in source && source.file_id !== output.file_id) return uiText("正在更新候选")
    if (output.basis_current === false) return uiText("来源依据已变，需重新生成")
  }
  const candidateIssue = (output: CanvasResolvedOutput) => candidateSourceIssue(output) || imageReferenceIssue(output)
    || (!supportedPorts(output).includes(promptInputPort(card, output.source)) ? uiText("当前模型不支持直接引用此输入") : undefined)
  // 保存刷新期间仍展示已采用但暂未解析的来源，不将缺失来源误报为新候选。
  let sources: CanvasResolvedOutput[] = [...resolved.candidates]
  for (const binding of adopted) if (!sources.some(output => sourceKey(output.source) === sourceKey(binding.source))) sources.push({ source: binding.source, modality: 'text', available: false })
  sources = includeConnectedSources(document, card.id, sources)
  const labels = referenceLabels(document, sources, card.id)
  const displayLabel = (output: CanvasResolvedOutput) => output.token ? labels.get(sourceKey(output.source)) || output.token : labelFor(output)
  const hasInput = adopted.length > 0 || (editorPrompt(card).segments || []).some(segment => segment.kind !== 'text' || segment.text?.trim())
  const missingPromptConnection = (prompt: EditorPromptDocument) => referencesIn(prompt).some(({ source }) => !hasSourceConnection(source))
  const changePrompt = (prompt: EditorPromptDocument) => {
    if (promptDraft || missingPromptConnection(prompt)) setPromptDraft(prompt)
    else onChange(withEditorPrompt(card, prompt))
  }
  const baseBinding = editVideo ? bindings.find(binding => binding.input_port === 'base_video') : undefined
  const baseOutput = baseBinding && resolved.candidates.find(output => sourceKey(output.source) === sourceKey(baseBinding.source))
  let editSubmitIssue: string | undefined
  if (editVideo) {
    if (!card.model_id) editSubmitIssue = uiText("请选择视频模型")
    else if (!baseBinding) editSubmitIssue = uiText("请选择一段待编辑原片。")
    else if (resolved.loading && !baseOutput) editSubmitIssue = uiText("正在读取候选输出")
    else if (resolved.error && !baseOutput) editSubmitIssue = uiText(resolved.error)
    else if (!baseOutput?.available || !baseOutput.file_id) editSubmitIssue = baseOutput?.processing_status
      ? pendingOutputLabel(baseOutput) : uiText("来源输出缺失，请替换或取消采用")
    else editSubmitIssue = candidateSourceIssue(baseOutput)
  }
  const submitDisabled = !!(disabled || busy || checking || runDisabled || promptDraft || videoOutput?.invalidSeconds || !hasInput || editSubmitIssue)
  const submit = () => { if (!submitDisabled && commitSeconds()) onPrecheck?.() }
  const [subjectActionError, setSubjectActionError] = useState('')
  const subjectWarnings = videoCard ? videoCompilation?.diagnostics?.filter(item => item.code.startsWith('SUBJECT_IMAGE_') || item.code === 'CREATIVE_REFERENCE_IMAGE_MISSING'
      || capability?.can_enable_subject_images && item.code === 'VIDEO_REFERENCE_DECLARATION_MISMATCH') || [] : []
  const enableImages = async () => {
    if (!card.model_id) return
    try {
      await Canvases.canvasEnableSubjectImages({ modelId: card.model_id })
      onModelSelect?.(card.model_id)
      setSubjectActionError('')
    } catch { setSubjectActionError(uiText("启用失败，请刷新模型能力后重试")) }
  }
  const subjectWarning = videoCard && !!subjectWarnings.length && <Popover trigger={['hover', 'focus', 'click']} content={<section>
    {subjectWarnings.map((warning, index) => <div key={index}>{warning.message}</div>)}
    {capability?.can_enable_subject_images && <WorkbenchButton disabled={disabled} size="small" title={uiText("更新当前模型的主体参考能力声明")} onClick={() => void enableImages()}>{uiText("声明支持主体图片")}</WorkbenchButton>}
    {subjectActionError && <p role="alert">{subjectActionError}</p>}
  </section>}><span><WorkbenchIconButton variant="quiet" size="small" label={uiText("主体参考警告")} tooltipOpen={false} icon={<ExclamationCircleTwoTone twoToneColor={token.colorWarning} />} /></span></Popover>
  const modelParameters = <><CanvasModelSelect className="generation-material-model" modelName={modelName} category={category}
    size="small" variant="borderless" aria-label={uiText("选择模型")} data-diagnostic-control="model_id" placeholder={uiText("选择模型")}
    disabled={disabled} value={card.model_id || undefined} onChange={id => { if (id) onModelSelect?.(id) }} />{videoCard && <span className="generation-video-subject-warning">{subjectWarning}</span>}{parameters}</>
  const resultDisplay = <label className="generation-result-display"><Switch size="small" aria-label={uiText("显示结果卡")} checked={!!card.show_result_cards} disabled={disabled}
    onChange={checked => onChange({ ...card, show_result_cards: checked })} />{uiText("结果卡")}</label>
  const carriedInputs = (sourceId: string, close: AssociationDetailContext['close']) => {
    const media = resolved.compiled?.media?.filter(item => item.design_sources?.some(origin => origin.source.card_id === sourceId)) || []
    return !!media.length && <section className="generation-design-carried" aria-label={uiText("随设计携带的素材")}><strong>{uiText("随设计携带的素材")}</strong><small>{uiText("来源由设计中的有效引用决定，无需补连素材")}</small>
      {media.map(item => <div key={sourceKey(item.source)}><strong>{labelFor(item)}</strong>{item.modality === 'image' && item.file_id && <details><summary>{uiText("查看携带图片")}</summary><MediaPreview fileId={item.file_id} type="image" /></details>}
        {item.design_sources?.filter(origin => origin.source.card_id === sourceId).map(origin => {
          const design = document.cards?.find(value => value.id === origin.source.card_id)
          const field = cardDefinitions[design?.type || '']?.fields?.find(value => value.id === origin.field_id)?.label || '设计参数'
          return <WorkbenchButton variant="quiet" key={origin.source.card_id + ':' + origin.field_id} onClick={() => { close(false); onLocateDesign?.(origin.source.card_id, origin.field_id) }}>{uiText("查看")} {cardTitles[design?.type || ''] || uiText("设计卡")} · {field}</WorkbenchButton>
        })}
        {card.type === 'model.video' && !editVideo && <DesignVideoMediaUses adoptionIssue={videoAdoptionIssue} card={card as VideoCard} output={item} label={labelFor(item)} capability={capability} disabled={disabled} onChange={onChange} />}
        {sources.some(output => sourceKey(output.source) === sourceKey(item.source) && bindings.some(binding => sourceKey(binding.source) === sourceKey(item.source))) && <small>{uiText("此素材也由本卡直接采用")}</small>}
        {item.available === false && <small>{uiText("来源已失效，请返回设计卡处理引用")}</small>}{item.basis_current === false && <small>{uiText("来源依据已变，需重新生成")}</small>}
      </div>)}
    </section>
  }
  const automatic = Object.fromEntries(Object.entries(videoCompilation?.automatic_subject_images || {}).filter(([id]) =>
    hasSourceConnection({ canvas_id: document.id, card_id: id, port_id: 'image', position: 0 }) && !videoCard?.excluded_subject_card_ids?.includes(id)
      && !adopted.some(binding => binding.source.card_id === id && binding.input_port === 'subject_image')))
  const directInput = (output: CanvasResolvedOutput, context?: AssociationDetailContext) => {

    const binding = bindings.find(value => sourceKey(value.source) === sourceKey(output.source))
    const protectedReference = binding && referencesIn(editorPrompt(card)).some(reference => reference.binding_id === binding.id)
    const index = binding ? bindings.indexOf(binding) : -1
    const adoptionIssue = !binding ? imageReferenceIssue(output) : undefined
    return <div key={sourceKey(output.source)} data-reference-source={sourceKey(output.source)}>
      <strong>{displayLabel(output)} · {binding || (output.source.port_id === 'image' && output.source.position === 0 && automatic[output.source.card_id]) ? uiText("已采用") : uiText("候选")}</strong>
      {output.available === false ? <small>{pendingOutputLabel(output)}</small> : output.modality === 'text'
        ? <CanvasTextPreview text={output.text || ''} label={uiText("已保存来源")} /> : <small>{output.modality} · {output.file_id}</small>}
      <NamedImageSummary output={output} displayLabel={displayLabel(output)} />
      {output.basis_current === false && <small>{uiText("依据已变，需重新生成来源")}</small>}
      {context && output.modality !== 'text' && output.available !== false && output.file_id ? <MediaPreview fileId={output.file_id} type={output.modality} /> : card.type === 'model.image' && output.modality === 'image' && output.available !== false && output.file_id && <details><summary>{uiText("预览")} {displayLabel(output)}</summary><MediaPreview fileId={output.file_id} type="image" /></details>}
      {output.modality === 'text' && !context && <WorkbenchButton
        disabled={disabled || resolved.loading || !!candidateIssue(output) || protectedPrompt && !promptDraft}
        onClick={() => promptEditor.current?.insertReference(output.source)}>
        {uiText("引用到正文")} {displayLabel(output)}
      </WorkbenchButton>}
      {!videoCard && output.modality === 'image' && <Space wrap>
        <WorkbenchButton title={protectedReference ? uiText("请先清理正文引用再解除关联") : adoptionIssue} disabled={disabled || !!protectedReference || !!adoptionIssue || !binding && (resolved.loading || (output.available === false && !output.processing_status) || !capability?.input_ports?.includes(output.modality))}
          onClick={() => onChange(binding ? withoutInputBinding(card, binding.id) : { ...card, input_bindings: [...bindings, { id: crypto.randomUUID(), prompt_owned: false, input_port: output.modality, source: output.source }] })}>
          {`${binding ? '取消采用' : '采用'} ${displayLabel(output)}`}
        </WorkbenchButton>
        {binding && <InputBindingReferences card={card} bindingId={binding.id} onLocate={() => context?.close(false)} />}
        {binding && <><span>{uiText("采用顺序")} {index + 1}</span>
          <WorkbenchButton aria-label={uiText("前移 {{value1}}", { value1: displayLabel(output) })} disabled={disabled || index === 0} onClick={() => move(binding.id, -1)}>{uiText("前移")}</WorkbenchButton>
          <WorkbenchButton aria-label={uiText("后移 {{value1}}", { value1: displayLabel(output) })} disabled={disabled || index === bindings.length - 1} onClick={() => move(binding.id, 1)}>{uiText("后移")}</WorkbenchButton></>}
      </Space>}
    </div>
  }
  const entries: AssociationEntry[] = associationSources(document, card.id, sources).map(entry => {
    const selected = entry.outputs.some(output => !!automatic[output.source.card_id] || bindings.some(binding => sourceKey(binding.source) === sourceKey(output.source)))
    const name = labelFor(entry.outputs[0])
    const empty = !selected && entry.outputs.every(output => output.available === false && !output.processing_status) && document.cards?.find(source => source.id === entry.outputs[0].source.card_id)
    const issue = empty ? empty.type?.startsWith('model.') ? '尚无生成结果' : '暂无可用内容' : [...new Set(entry.outputs.flatMap(output => associationIssues(output).map(issue => issue.message)))].join('；') || undefined
    return { ...entry, label: entry.kind === 'design' ? name : displayLabel(entry.outputs[0]), description: `${name} ${displayLabel(entry.outputs[0])} · ${selected ? '使用中' : '候选'}`, used: selected, issue }
  })
  const status = <><details ref={management} className="generation-material-candidates"><summary aria-label={uiText("管理候选与采用")} title={uiText(refreshingVideo ? "参考待更新" : "管理候选与采用")}>{uiText("关联")} {entries.length} {uiText("· 已采用")} {adopted.length + Object.keys(automatic).length}{resolved.compiled?.media?.some(item => item.design_sources?.length) && uiText(" · 携带 {{length}}", { length: resolved.compiled.media.filter(item => item.design_sources?.length).length })}</summary>
    {refreshingVideo && <small role="status">{uiText("参考待更新")}</small>}
    {videoCard && diagnostics.length > 0 && <Alert type="warning" message={<ul>{diagnostics.map(message => <li key={message}>{message}</li>)}</ul>} />}
    {videoCard?.model_id && capability && <small aria-label={uiText("原生声音输出能力")}>
      {uiText("原生声音输出：")}{nativeAudio ? uiText("支持") : capability.native_audio_output?.connected || someModeHasNativeAudio
        ? uiText("当前模式不支持") : audioCapabilityStatus(capability.native_audio_output)}
      {audioSwitch && <> · {uiText("声音开关：")}{uiText(typeof (videoCard.config?.audio ?? defaultAudio) !== 'boolean'
        ? "音轨由供应商决定" : (videoCard.config?.audio ?? defaultAudio) ? "已开启" : "已关闭")}</>}
      {' · '}{uiText("实际音轨未核验")}
    </small>}
    <div ref={setReferenceTools} />
    {card.type === 'model.image' && linkedShot && capability?.input_ports.includes('image') &&
      !resolved.compiled?.media?.some(item => item.design_sources?.length) &&
      <CastingInputs document={document} card={card as ImageModelCard} candidates={resolved.candidates}
        disabled={disabled || busy || documentPending || resolved.loading || !!resolved.error} onChange={onChange} />}
    <section aria-label={uiText("候选参考区")}>{references}</section>
    <section role="region" aria-label={uiText("已保存直接输入")}>
      <small>{uiText("已保存 revision")} {videoCompilation?.revision ?? resolved.revision ?? savedRevision} {uiText("· 本地修改保存后更新")}</small>
      {card.type === 'model.image' && capability && <small>{uiText("参考图片上限：")}{maxImageReferences ?? uiText("未声明")} · {capability.supports_duplicate_reference_images ? uiText("允许重复图片文件") : uiText("不允许重复图片文件")}</small>}
      {sources.map(output => directInput(output))}
      {(resolved.compiled?.diagnostics || []).filter(issue => !isEditCapabilityIssue(issue)).map((diagnostic, index) => <Alert key={`${diagnostic.code}:${index}`} type={diagnostic.severity === 'warning' ? 'warning' : 'error'}
        message={`${diagnostic.code}: ${diagnostic.message}`} />)}
    </section>
    {videoCard && <VideoInputBindings automatic={automatic} adoptionIssue={videoAdoptionIssue} document={document} labels={labels} card={card as VideoCard} candidates={resolved.candidates} loading={resolved.loading} capability={capability} disabled={disabled} onChange={changeVideo} />}
    <details className="generation-material-results"><summary>{uiText("运行状态与正式输出")}</summary>

    {node && <section aria-label={uiText("本次运行")} data-run-id={node.run_id}>
      <p role="status">{uiText(canvasNodeLabel(node) || node.status)} · {uiText(node.stage === 'queued' ? '等待执行' : canvasNodeStageLabels[node.stage] || node.stage)}{node.progress !== undefined && node.progress !== null && ` · ${node.progress}%`}</p>
      {node.text && <div role="region" aria-label={uiText("运行正文")}><CanvasTextPreview text={node.text} label={uiText("生成正文")} /></div>}
      {node.error_message && <Alert type="error" message={`${node.error_code || uiText("运行失败")}: ${node.error_message}`} />}
      {resultOnlyInHistory(node, formalOutputs) && <small>{uiText(card.type === 'model.video' ? "本次结果仅入历史" : "配置已改变，结果保留在本次运行，未替换当前输出")}</small>}
      {!activeNode(node) && node.status !== 'succeeded' && node.text && <small>{uiText("未完成正文保留；未成为正式输出")}</small>}
    </section>}
    {formalOutputs.length > 0 && <section aria-label={uiText("当前正式输出")}>{card.type === 'model.text'
      ? formalOutputs.map(output => <div key={output.source.position}><CanvasTextPreview text={output.text || ''} label={uiText("正式输出")} />{output.basis_current === false && <small>{uiText("依据已变，旧正式输出仍保留")}</small>}</div>)
      : <MediaResultsPreview outputs={formalOutputs} />}</section>}
    </details>
    </details>{node && <span className="generation-material-runtime" role="status">{uiText(canvasNodeLabel(node) || node.status)}{typeof node.progress === 'number' ? ` ${node.progress}%` : ''}</span>}</>
  const renderDetails = (entry: AssociationEntry, context: AssociationDetailContext) => {
    const sourceId = entry.outputs[0].source.card_id
    const design = document.cards?.find(source => source.id === sourceId)
    if (videoCard && entry.kind === 'material' && entry.outputs[0].modality !== 'text') return <VideoMaterialCandidateDetails key={entry.id} entry={entry} document={document} card={videoCard}
      automatic={automatic} compiledGroups={resolved.compiled?.video_media?.subjects?.map(group => group.name)} capability={capability}
      disabled={disabled} loading={resolved.loading} onChange={changeVideo} adoptionIssue={videoAdoptionIssue}
      getLabel={source => {
        const output = sources.find(item => sourceKey(item.source) === sourceKey(source))
        return output ? displayLabel(output) : uiText("来源已不可用")
      }} onLocateSource={design && onLocateDesign ? () => { context.close(false); onLocateDesign(sourceId, '') } : undefined}
      onLocateReference={() => context.close(false)} />
    if ((card.type === 'model.text' || card.type === 'model.image' || card.type === 'model.video') && entry.kind === 'material') return <ModelMaterialCandidateDetails
      key={entry.id} entry={entry} card={card} loading={resolved.loading} readOnly={disabled || protectedPrompt && !promptDraft} getLabel={displayLabel}
      adoptionIssue={output => candidateSourceIssue(output) || imageReferenceIssue(output)
        || (!supportedPorts(output).includes(output.modality) ? uiText("当前模型不支持此候选用途") : undefined)}
      referenceIssue={candidateIssue}
      onAdopt={(output, binding) => onChange({ ...card, input_bindings: binding
        ? bindings.map(value => value.id === binding.id ? { ...value, prompt_owned: false } : value)
        : [...bindings, { id: crypto.randomUUID(), prompt_owned: false, input_port: output.modality, source: output.source }] })}
      onRemove={binding => onChange(withoutInputBinding(card, binding.id))}
      onReference={output => { context.close(false); promptEditor.current?.insertReference(output.source) }}
      onLocateSource={design && entry.outputs[0].source.canvas_id === document.id && onLocateDesign ? () => { context.close(false); onLocateDesign(sourceId, '') } : undefined}
      onLocateReference={() => context.close(false)} />
    const used = entry.outputs.some(output => bindings.some(binding => sourceKey(binding.source) === sourceKey(output.source)))
    const keys = new Set(entry.outputs.map(output => sourceKey(output.source)))
    return <>
      {entry.outputs.map(output => directInput(output, context))}
      {videoCard && <VideoInputBindings automatic={automatic} adoptionIssue={videoAdoptionIssue} document={document} labels={labels} card={card as VideoCard} candidates={entry.outputs} sourceOnly={keys} onLocate={() => context.close(false)} loading={resolved.loading} capability={capability} disabled={disabled} onChange={changeVideo} />}
      {entry.outputs.filter(output => !videoCard || output.modality === 'text').map(output => <WorkbenchButton key={sourceKey(output.source)} disabled={disabled || resolved.loading || !!candidateIssue(output) || protectedPrompt && !promptDraft} onClick={() => {
        context.close(false)
        promptEditor.current?.insertReference(output.source)
      }}>{uiText("引用到正文")} {displayLabel(output)}</WorkbenchButton>)}
      {used && carriedInputs(sourceId, context.close)}
    </>
  }
  const associations = <>{productionAssociation}<CanvasAssociations entries={entries} sourceActions={sourceActions} sessionKey={`${card.id}:${editorOpen}`} loading={resolved.loading} error={resolved.error} renderDetails={renderDetails} onLocateSource={onLocateDesign}
    confirmingUse={!!intentChange && intentChange.after.id === card.id} onInspect={() => { if (management.current) management.current.open = false }} /></>
  return <CardComposer associations={associations} parameters={modelParameters} parameterAction={<>{resultDisplay}
    <PromptBasisEditor card={card} document={document} onChange={onChange} disabled={disabled || documentPending || resolved.loading || editingPrompt}
      status={resolved.compiled?.prompt_basis_status} onLocateDesign={onLocateDesign} />
</>} status={status}
    submit={<WorkbenchIconButton className="generation-material-submit" variant="primary" label={busy ? uiText("运行中") : editVideo ? uiText("编辑视频") : uiText("预检运行")} tooltip={editSubmitIssue} icon={<ArrowUpOutlined />} loading={checking} disabled={submitDisabled} onClick={submit} />}>
    {intentChange && intentChange.after.id === card.id && <WorkbenchModal title={uiText("切换视频模式")} open onCancel={() => setIntentChange(undefined)}
      footer={<Space><WorkbenchButton onClick={() => setIntentChange(undefined)}>{uiText("取消")}</WorkbenchButton>
        <WorkbenchButton variant="primary" disabled={disabled || busy || intentChange.before !== videoCard || leavingBindings(intentChange.after).some(binding => bindingReferences(card, binding.id).length > 0)}
          onClick={() => { if (onChange(intentChange.after) !== false) setIntentChange(undefined) }}>{uiText("确认切换")}</WorkbenchButton></Space>}>
      {intentChange.before !== videoCard && <Alert type="warning" message={uiText("卡片已变更，请重新切换模式")} />}
      <p>{uiText("以下素材将退出采用，候选连线保留。")}</p>
      <ul>{leavingBindings(intentChange.after).map(binding => <li key={binding.id}><span>{uiText(portLabels[binding.input_port] || binding.input_port)}</span>
        {' · '}{labels.get(sourceKey(binding.source)) ?? binding.source.card_id}
        {bindingReferences(card, binding.id).length > 0 && <InputBindingReferences card={card} bindingId={binding.id} onLocate={() => setIntentChange(undefined)} />}
      </li>)}
        {videoCard?.design_media_uses?.filter(use => !intentChange.after.design_media_uses?.some(next => next.id === use.id)).map(use =>
          <li key={use.id}><span>{uiText(portLabels[use.input_port] || use.input_port)}</span>{' · '}{labels.get(sourceKey(use.source)) ?? use.source.card_id}</li>)}</ul>
    </WorkbenchModal>}
    {editSubmitIssue && <small role="status">{editSubmitIssue}</small>}
    {!videoCard && diagnostics.length > 0 && <Alert type="warning" message={<ul>{diagnostics.map(message => <li key={message}>{message}</li>)}</ul>} />}
    {capabilityError && <Alert type="warning" message={uiText("{{reason}}，原配置和连线已保留", { reason: capabilityError })} />}
    {!card.model_id && defaultModelReason && <Alert type="warning" message={uiText("默认模型不可用，请手动选择模型")}
      description={defaultModelReason} />}
    {node?.error_message && <Alert type="error" message={uiText("{{error_message}} · 可在素材管理或运行历史查看详情", { error_message: node.error_message })} />}


    <div className="generation-material-prompt">
      {!videoCard && resolved.error && <Alert type="warning" message={resolved.error} />}
      <WorkbenchModal title={uiText("编辑提示词")} open={editRisk} okText={uiText("继续编辑")} cancelText={uiText("取消")} onCancel={() => setEditRisk(false)} onOk={() => {
        setConfirmedHere(true)
        try { localStorage.setItem(confirmationKey, '1') } catch { /* Confirmation is also saved with the card. */ }
        setEditRisk(false)
        setPromptDraft(editorPrompt(card))
      }}><p>{uiText("修改主体提示词可能改变分镜表达。镜头卡内容保持不变。")}</p></WorkbenchModal>
      <PromptEditor referenceActionsRef={promptEditor} onInputActivity={videoCard ? onPromptActivity : undefined} compact onSubmit={submit} submitDisabled={submitDisabled} toolsHost={referenceTools} document={document} card={card} value={promptDraft || editorPrompt(card)} candidates={sources.map(item => ({ source: item.source, token: item.token || '', displayLabel: displayLabel(item), available: item.available !== false || !!item.processing_status, inputPorts: supportedPorts(item), disabledReason: candidateIssue(item), ...(card.type === 'model.image' ? { name: labelFor(item), fileId: item.modality === 'image' ? item.file_id : undefined, adopted: adopted.some(binding => sourceKey(binding.source) === sourceKey(item.source)) } : {}) }))} disabled={disabled || protectedPrompt && !promptDraft} onChange={changePrompt} />
      <Space.Compact className="generation-prompt-actions">
        {promptDraft ? <>
          {!!roles.length && <Dropdown trigger={['click']} menu={{ items: roles.map(([role, label]) => ({
            key: role, label: uiText(label), onClick: () => promptEditor.current?.insertRequirement(role),
          })) }}>
            <WorkbenchButton size="small" disabled={disabled}>{uiText('插入动态要求')}</WorkbenchButton>
          </Dropdown>}
          <WorkbenchButton size="small" disabled={disabled || missingPromptConnection(promptDraft)} onClick={() => {
            const next = withEditorPrompt(card, promptDraft)
            if (onChange(generated ? { ...next, generated_prompt: { ...generated, edit_confirmed: true } } as VideoCard : next) !== false) setPromptDraft(undefined)
          }}>{uiText("保存修改")}</WorkbenchButton>
          <WorkbenchButton size="small" onClick={() => setPromptDraft(undefined)}>{uiText("取消编辑")}</WorkbenchButton>
        </> : <>
          <WorkbenchButton size="small" disabled={disabled || busy} onClick={fromShot
            ? () => hasBody ? setWriting(true) : setDesignOpen(true) : startPromptEdit}>
            {uiText(fromShot ? hasBody ? '重新编写' : '按镜头编写' : '编辑提示词')}</WorkbenchButton>
          <Dropdown trigger={['click']} menu={{ items: [
            ...(fromShot ? [{ key: 'edit', label: uiText('编辑提示词'), disabled: disabled || busy, onClick: startPromptEdit },
              { key: 'design', label: uiText('按设计编写'),
              disabled: disabled || busy, onClick: () => setDesignOpen(true) }] : []),
            ...(!linkedShot || card.type !== 'model.text' ? [{ key: 'write', label: uiText("智能编写"), disabled: disabled || busy,
              onClick: () => { setAssistantBusy(false); setWriting(true) } }] : []),
            ...(card.type !== 'model.text' ? [{ key: 'review', label: uiText('审查提示词'), disabled: disabled || busy || !hasBody,
              onClick: () => { setAssistantBusy(false); setReviewNext(undefined); setCorrections(0); setReviewing(true) } }] : []),
            { key: 'preview', label: uiText("查看完整执行提示词"), onClick: () => setPreviewOpen(true) },
          ] }}>
            <WorkbenchButton size="small" aria-label={uiText("提示词操作")} icon={<DownOutlined />} />
          </Dropdown>
        </>}
      </Space.Compact>
      {designDraft && <WorkbenchModal title={uiText('按设计编写')} open={designOpen} onCancel={() => setDesignOpen(false)}
        footer={'text' in designDraft && !designIssue ? <WorkbenchDialogActions
          secondary={hasBody && <WorkbenchButton variant="quiet" onClick={() => setDesignOpen(false)}>{uiText('保留原稿')}</WorkbenchButton>}>
          <WorkbenchButton variant="primary" disabled={disabled || busy || documentPending} onClick={() => {
            const references = (editorPrompt(card).segments ?? []).filter(part => part.kind === 'reference')
            const prompt = withEditorPrompt(card, { segments: [
              { id: crypto.randomUUID(), kind: 'text', text: designDraft.text }, ...references,
            ] })
            if (onChange(prompt) !== false) setDesignOpen(false)
          }}>{uiText(hasBody ? '采用整份提示词' : '填入正文')}</WorkbenchButton>
        </WorkbenchDialogActions> : null}>
        {designIssue ? <Alert type="warning" message={designIssue} /> : 'text' in designDraft && <>
          <p>{uiText('仅按当前制作位置与明确适用的设计编写，请核对整镜意图和素材。')}</p>
          {hasBody ? <TextComparison navigate title={uiText('正文差异')} beforeLabel={uiText('当前正文')}
            afterLabel={uiText('候选正文')} state={designDraft.comparison} />
            : <CanvasTextPreview text={designDraft.text} label={uiText('按设计编写')} />}
        </>}
      </WorkbenchModal>}
      <WorkbenchModal title={uiText('审查提示词')} open={reviewing} okText={uiText('开始审查')}
        okButtonProps={{ disabled: disabled || busy || !hasBody }}
        onCancel={() => setReviewing(false)} onOk={() => {
          if (disabled || busy || !hasBody || card.type === 'model.text') return
          const basis = writingBasis && 'text' in writingBasis ? writingBasis.text : undefined
          if (writePrompt(card.id, '', basis, { kind: card.type === 'model.video' ? 'video' : 'image', corrections, next: nextReview?.id === reviewNext ? reviewNext : undefined })) setReviewing(false)
          else setAssistantBusy(true)
        }}>
        <p>{uiText('由画布助手只读审查当前卡，逐段给出语义疑点和修改建议。是否可执行请以预检为准。')}</p>
        <Checkbox checked={corrections > 0} onChange={event => setCorrections(event.target.checked ? 1 : 0)}>
          {uiText('为每张卡的一项正文或引用问题提供修正候选')}
        </Checkbox>
        {!!corrections && <>
          <Checkbox checked={corrections === 2} onChange={event => setCorrections(event.target.checked ? 2 : 1)}>
            {uiText('有新依据或实质进展时允许再修正一次')}
          </Checkbox>
          <p>{uiText('每次修正和复核各调用一次模型，可能产生费用。只返回候选，不改正文或重绑素材。')}</p>
        </>}
        {nextReview && <Checkbox checked={reviewNext === nextReview.id} onChange={event => setReviewNext(event.target.checked ? nextReview.id : undefined)}>
          {uiText('同时审查下一段')}
        </Checkbox>}
        {writingBasis && ('issue' in writingBasis ? <Alert type="warning" message={uiText(writingBasis.issue)} />
          : <CanvasTextPreview text={writingBasis.text} label={uiText('按设计编写')} />)}
        {assistantBusy && <Alert type="warning" message={uiText("请先完成当前操作")} />}
      </WorkbenchModal>
      <WorkbenchModal title={uiText("智能编写")} open={writing} okText={uiText("开始编写")}
        okButtonProps={{ disabled: disabled || busy || !!(writingBasis && 'issue' in writingBasis) }}
        onCancel={() => setWriting(false)} onOk={() => {
          if (writingBasis && 'issue' in writingBasis) return
          if (disabled || busy || !writePrompt(card.id, suggestion.trim(), writingBasis?.text)) setAssistantBusy(true)
          else setWriting(false)
        }}>
        <p>{uiText('仅为选中的生成卡编写提示词，提交正文修改建议，不生成媒体，不修改设计。')}</p>
        {writingBasis && ('issue' in writingBasis ? <Alert type="warning" message={uiText(writingBasis.issue)} />
          : <CanvasTextPreview text={writingBasis.text} label={uiText('按设计编写')} />)}
        <Input.TextArea aria-label={uiText("本次生成建议")} placeholder={uiText("本次生成建议")} maxLength={2000}
          value={suggestion} onChange={event => setSuggestion(event.target.value)} />
        {assistantBusy && <Alert type="warning" message={uiText("请先完成当前操作")} />}
      </WorkbenchModal>
      <WorkbenchModal title={uiText("完整执行提示词")} open={previewOpen} onCancel={() => setPreviewOpen(false)} footer={null}>
        <CanvasTextPreview text={preview?.text ?? uiText("保存并读取后查看完整提示词")} label={uiText("完整执行提示词")} />
        {preview && <>
          <p>{modelName || card.model_id} · {uiText('参数')} {Object.entries(card.config ?? {}).filter(([, value]) => value !== null && value !== undefined)
            .map(([key, value]) => `${key} = ${value}`).join(' · ') || uiText('默认')}</p>
          {card.prompt?.segments?.map((segment, index) => {
            if (segment.kind !== 'instruction' || segment.command !== '画布共同要求') return null
            const role = segment.parameters?.role as keyof typeof departments
            return <p key={segment.id}>{index + 1} · {uiText(segment.command)} · {uiText(departments[role] || '来源缺失')}</p>
          })}
          {preview.media?.map((item, index) => <p key={sourceKey(item.source)}>
            {index + 1} · {item.token} · {item.source.card_id} · {card.input_bindings?.filter(binding =>
              sourceKey(binding.source) === sourceKey(item.source)).map(binding => uiText(portLabels[binding.input_port] || binding.input_port)).join('、')}
          </p>)}
          {preview.diagnostics?.map((issue, index) => <p key={index}>{issue.message}</p>)}
        </>}
      </WorkbenchModal>
    </div>
    {!busy && (disabled || runDisabled) && <small role="status">{uiText("当前不可提交，请核对保存与运行状态")}</small>}
  </CardComposer>
}

