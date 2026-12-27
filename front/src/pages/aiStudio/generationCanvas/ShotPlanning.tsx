import { useEffect, useState } from 'react'
import { Flex, InputNumber, Select } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { StudioGenerationCanvasesService as Canvases, type CanvasCompiledInput, type CanvasModelOption, type ShotDesignCard, type ShotProductionPosition, type VideoModelCard, type VideoModelConfig } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import type { CardRendererProps } from './rendererRegistry'
import { VIDEO_MODES } from '../models/MediaCapabilityFields'
import { CanvasModelSelect } from './CanvasModelSelect'
import { roleByPurpose } from './ShotProductions'
import type { GenerationCard } from './graphRules'
import { type ApplyArrangement, externalSourceTitle, positionLabels } from './ShotPositions'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { compiledVideoReferences, videoAudioCapabilities, videoOutputChoices, videoRatios, videoReferenceIssue, videoReferenceMode, videoReferenceUses } from './videoCardOptions'

type Props = Pick<CardRendererProps, 'savedRevision' | 'documentPending' | 'document' | 'defaultModelId' | 'defaultImageModelId' | 'modelOutputs'> & {
  shot: ShotDesignCard; onChange: ApplyArrangement
}
type Draft = { frame?: string; model?: string; config?: VideoModelConfig }

function PlanningDialog({ savedRevision, documentPending, shot, document, modelOutputs, defaultModelId, defaultImageModelId, onChange, create, close }: Props & { create: boolean; close: () => void }) {
  const t = useUiText()
  const [models, setModels] = useState<CanvasModelOption[]>()
  const [previews, setPreviews] = useState<Record<string, CanvasCompiledInput | null>>({})
  const [failed, setFailed] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [whole] = useState<ShotProductionPosition>(() => ({ position_id: crypto.randomUUID(), purpose: 'video' }))
  const positions = shot.production_positions?.length ? shot.production_positions : [whole]
  const { read, details } = useCanvasModelDetails(true)
  useEffect(() => {
    let active = true
    async function load() {
      const options: CanvasModelOption[] = []
      let cursor
      do {
        const { data } = await Canvases.canvasModelOptions({ category: 'video', videoPlanning: true, cursor })
        if (!active) return
        options.push(...data?.items || [])
        cursor = data?.next_cursor
      } while (cursor)
      setModels(options)
    }
    void load().catch(() => { if (active) { setFailed(true); setModels([]) } })
    return () => { active = false }
  }, [])
  const { read: readImage, details: images } = useCanvasModelDetails()
  const frames = document.cards?.flatMap(item => item.type === 'content.image' && 'file_id' in item && item.file_id && !item.uploading
    ? [{ value: item.id, label: externalSourceTitle(t, document, item.id) }] : []) || []
  const [imageChoices, setImageChoices] = useState<Record<string, string>>({})
  const imageIds = JSON.stringify(create ? positions.flatMap(({ purpose, position_id, external_sources }) => {
    if (!purpose.endsWith('_frame') || external_sources?.length || shot.productions?.some(p => p.position_id === position_id)) return []
    return imageChoices[position_id] || defaultImageModelId || []
  }) : [])
  useEffect(() => { for (const id of JSON.parse(imageIds)) void readImage(id, false) }, [imageIds, readImage])
  const available = (id?: string | null) => models?.some(option => option.id === id && !option.disabled)
  const rows = positions.map(position => {
    const id = position.position_id
    const attempt = shot.productions?.find(item => item.position_id === id)
    const card = document.cards?.find((item): item is VideoModelCard => item.type === 'model.video' && item.id === attempt?.model_card_id)
    const draft = drafts[id]
    const video = position.purpose === 'video' || position.purpose === 'segment'
    const model = video ? draft?.model ?? position.video_plan?.model_id ?? card?.model_id ?? (defaultModelId && available(defaultModelId) ? defaultModelId : '') : ''
    return { position, id, model, card, video, draft }
  })
  const ids = JSON.stringify([...new Set(rows.map(row => row.model).filter(id => id && available(id)))])
  useEffect(() => { for (const id of JSON.parse(ids)) void read(id, false) }, [ids, read])
  const cards = JSON.stringify(rows.flatMap(row => row.card ? [row.card.id] : []))
  useEffect(() => {
    if (documentPending) return
    let active = true
    for (const cardId of JSON.parse(cards)) {
      void Canvases.canvasCompile({ cardId, canvasId: document.id, projectId: document.project_id || '' })
        .then(response => response.data || null).catch(() => null).then(result => {
          if (active) setPreviews(previous => ({ ...previous, [cardId]: result }))
        })
    }
    return () => { active = false }
  }, [cards, document.id, document.project_id, savedRevision, documentPending])
  const loading = (JSON.parse(imageIds) as string[]).some(id => !images.has(id)) || !models || (!documentPending && rows.some(row => row.card && !(row.card.id in previews))) || rows.some(row => row.model && available(row.model) && !details.has(row.model))
  const updated = [...positions]
  const additions: { index: number; card: GenerationCard }[] = []
  const content = rows.map(({ position, id, model, card, video, draft }, index) => {
    const title = <strong>{t(positionLabels[position.purpose])} {index + 1} {position.intent}</strong>
    if (create && (position.external_sources?.length || shot.productions?.some(p => p.position_id === id))) {
      return <div key={id}>{title} · {t('沿用已有来源')}</div>
    }
    if (create && position.purpose.endsWith('_frame')) {
      const image = imageChoices[id] || defaultImageModelId
      const option = image && images.get(image)?.option
      const mode = option && option.capability?.image_modes?.text_to_image
      if (image && mode && mode.supported) additions.push({ index, card: {
        type: 'model.image', id: '', model_id: image, config: { count: 1, resolution_profile: mode.default_resolution_profile },
      } })
      return <Flex vertical gap="small" key={id}>{title}
        <CanvasModelSelect category="image" virtual={false} aria-label={t('规划图片模型')} value={image || undefined}
          modelName={option ? option.name : undefined} placeholder={t('请选择图片模型')}
          onChange={value => setImageChoices({ ...imageChoices, [id]: value || '' })} />
        {!(mode && mode.supported) && <span>{t('请先选择支持文生图的模型')}</span>}
      </Flex>
    }
    if (!video) return <div key={id}>{title} · {t('保留手工安排')}</div>
    const capability = available(model) ? details.get(model)?.option?.capability ?? undefined : undefined
    const frame = frames.find(item => item.value === draft?.frame)
    const bindings = frame ? [{ id: 'first', input_port: 'first_frame',
      source: { canvas_id: document.id, card_id: frame.value, port_id: 'image', position: 0 } }] : []
    const uses = card ? videoReferenceUses(card, modelOutputs?.[card.id] || [], true) : bindings
    const preview = card && !documentPending ? previews[card.id] : undefined
    const verified = preview && preview.revision === savedRevision && model === card?.model_id ? preview : undefined
    const compiled = card && verified ? compiledVideoReferences(card, verified) : undefined
    const mode = compiled?.mode ?? videoReferenceMode(uses)
    const rule = capability?.video_modes?.[mode]
    const ratios = videoRatios(capability, mode)
    const audio = videoAudioCapabilities(capability, mode)
    const estimated = position.purpose === 'video' && shot.estimated_duration?.text?.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i)
    const config = { ...card?.config, ...position.video_plan?.config, ...draft?.config }
    config.seconds ??= estimated ? Math.ceil(Number(estimated[1])) : undefined
    config.ratio ??= ratios[0]
    const choices = videoOutputChoices(config, capability, mode)
    const resolution = config.resolution || (choices.needsResolution ? choices.resolutions[0] : choices.resolution)
    const effective = videoOutputChoices({ ...config, resolution }, capability, mode)
    const change = (patch: Draft) => setDrafts({ ...drafts, [id]: { ...draft, ...patch } })
    const issue = !capability || !rule?.supported ? '缺少可用模式'
      : videoReferenceIssue(capability, uses, card?.prompt)
      || compiled?.issue
      || (card && !verified && (card.prompt?.segments?.length || uses.length || card.design_media_uses?.length) ? '正文与参考待原卡预检'
        : verified && !verified.can_run ? verified.diagnostics?.[0]?.message || '请核对原卡预检'
        : uses.length && typeof rule.max_references !== 'number' ? '参考数量限制待核实'
        : !config.seconds || config.seconds > 600 || effective.secondsIssue || (!effective.duration && (typeof effective.min !== 'number' || typeof effective.max !== 'number')) ? '请核对时长档位'
        : resolution && !choices.resolutions.includes(resolution) ? '分辨率待核实'
        : config.ratio && !ratios.includes(config.ratio) ? '画幅待核实'
        : config.audio === true && !audio.nativeAudio || typeof config.audio === 'boolean' && !audio.audioSwitch && config.audio !== audio.defaultAudio ? '声音能力待核实'
        : '')
    // 暂停的位置保留原安排。能力快照只供比对，执行仍以当前预检为准。
    if (model && !issue && capability) updated[index] = { ...position, video_plan: {
      model_id: model, mode, capability, config: { ...config, resolution },
    } }
    if (draft?.model === '') updated[index] = { ...position, video_plan: undefined }
    const plan = updated[index].video_plan
    if (create && !issue && plan) additions.push({ index, card: {
      type: 'model.video', id: '', model_id: plan.model_id, config: plan.config, input_bindings: bindings,
    } })
    const previous = positions.slice(0, index).reverse().find(p => p.purpose === 'segment')
    return <Flex vertical gap="small" key={id}>
      {title}
      {create && !model && <span>{t('请先选择视频模型')}</span>}
      {create && !!frames.length && <Select virtual={false} allowClear aria-label={t('采用首帧')} placeholder={t('采用首帧（可选）')}
        options={frames} value={frame?.value} onChange={frame => change({ frame })} />}
      {create && !frame && position.purpose === 'segment' && position.start?.trim() && previous?.handoff?.trim() === position.start.trim() &&
        <span>{t('等待前段素材，尚未采用首帧')} · {position.start}</span>}
      {position.handoff && <span>{t('交接')} · {position.handoff}</span>}
      <Select virtual={false} aria-label={t('规划视频模型')} value={model} loading={!models}
        options={[{ value: '', label: t('手工安排') }, ...models?.map(option => ({ label: option.name, value: option.id, disabled: option.disabled })) || []]}
        onChange={value => change({ model: value })} />
      {model && <Flex wrap gap="small">
        <InputNumber aria-label={t('规划秒数')} placeholder={t('秒数')} min={1} max={600} value={config.seconds}
          onChange={seconds => change({ config: { ...config, seconds } })} />
        <Select allowClear aria-label={t('分辨率')} placeholder={t('分辨率')} value={resolution} options={choices.resolutions.map(value => ({ value }))}
          onChange={resolution => change({ config: { ...config, resolution } })} />
        <Select allowClear aria-label={t('画幅')} placeholder={t('画幅')} value={config.ratio} options={ratios.map(value => ({ value }))}
          onChange={ratio => change({ config: { ...config, ratio } })} />
        <Select allowClear aria-label={t('声音')} placeholder={t('声音')} value={typeof config.audio !== 'boolean' ? undefined : Number(config.audio)}
          options={[{ value: 1, label: t('有声') }, { value: 0, label: t('无声') }]}
          onChange={value => change({ config: { ...config, audio: typeof value !== 'number' ? undefined : !!value } })} />
      </Flex>}
      {model && capability && <small>
        {t(VIDEO_MODES.find(([key]) => key === mode)?.[1] || mode)} · {Array.isArray(effective.duration) ? effective.duration.join(' / ') : [effective.min, effective.max].join('–')} {t('秒')}
        {!audio.audioSwitch && ' · ' + t(capability.audio_switch?.declaration === 'unknown' ? '声音开关未知' : '声音开关不可用')}
      </small>}
      {model && !loading && <span role="status">{issue ? t(issue) + ' · ' + t('换模、调整参数或暂留原安排') : t('单段可拍')}</span>}
    </Flex>
  })
  const apply = () => {
    if (!create) onChange(updated)
    else {
      // 按位置插到后续已有关联之前，保留原有尝试和其他拍法的相对顺序。
      const productions = [...(shot.productions || [])]
      const cards = additions.map(({ index, card }) => {
        const id = crypto.randomUUID()
        const position = updated[index]
        const before = productions.findIndex(item => updated.findIndex(p => p.position_id === item.position_id) > index)
        productions.splice(before < 0 ? productions.length : before, 0, {
          model_card_id: id, position_id: position.position_id, role: roleByPurpose[position.purpose]!,
        })
        return { ...card, id }
      })
      onChange(updated, { cards, productions })
    }
    close()
  }
  const missing = positions.some(p => roleByPurpose[p.purpose] && !p.external_sources?.length &&
    !shot.productions?.some(item => item.position_id === p.position_id))
  return <WorkbenchModal open title={t(create ? '规划并创建' : '只规划')} onCancel={close} width={560} footer={<WorkbenchDialogActions secondary={null}>
    <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
    <WorkbenchButton variant="primary" disabled={loading || create && !additions.length} onClick={apply}>
      {create ? t('确认创建') + ' ' + additions.length + ' ' + t('张') : t('保留安排')}
    </WorkbenchButton>
  </WorkbenchDialogActions>}>
    <Flex vertical gap="middle">
      {create ? t('只创建已核实模型的缺项，不调用智能规划、不编写、不制作。') : t('仅核对能力，不调用智能规划、不建卡、不制作。')}
      {create && !missing && <span>{t('无需新增生成卡')}</span>}
      <small>{t('费用未知')} · {t('提示词限制未知')}</small>
      {failed && t('模型读取失败，可保留手工安排')}
      {content}
    </Flex>
  </WorkbenchModal>
}

export function ShotPlanning(props: Props) {
  const t = useUiText()
  const [open, setOpen] = useState<'create' | 'plan'>()
  return <>
    <Flex wrap gap="small">
      <WorkbenchButton variant="primary" onClick={() => setOpen('create')}>{t('规划并创建')}</WorkbenchButton>
      <WorkbenchButton variant="quiet" onClick={() => setOpen('plan')}>{t('只规划')}</WorkbenchButton>
    </Flex>
    {open && <PlanningDialog {...props} create={open === 'create'} close={() => setOpen(undefined)} />}
  </>
}
