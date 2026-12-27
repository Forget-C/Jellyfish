import { useEffect, useState } from 'react'
import { Flex, Input, InputNumber, Select } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { StudioGenerationCanvasesService as Canvases, type CanvasCompiledInput, type CanvasModelOption, type ShotDesignCard, type ShotProductionPosition, type VideoModelCard, type VideoModelConfig } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import type { CardRendererProps } from './rendererRegistry'
import { VIDEO_MODES } from '../models/MediaCapabilityFields'
import { buildFileDownloadUrl } from '../assets/utils'
import { externalSourceTitle, positionLabels } from './ShotPositions'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { compiledVideoReferences, videoAudioCapabilities, videoOutputChoices, videoRatios, videoReferenceIssue, videoReferenceMode, videoReferenceUses } from './videoCardOptions'

type Props = Pick<CardRendererProps, 'savedRevision' | 'documentPending' | 'document' | 'defaultModelId' | 'modelOutputs'> & {
  shot: ShotDesignCard; onChange: (positions: ShotProductionPosition[]) => void
}
type Draft = { model?: string; config?: VideoModelConfig }

function ActualDuration({ file, title }: { file?: string | null; title?: string }) {
  const t = useUiText()
  const [seconds, setSeconds] = useState<number>()
  return <small>
    {title && title + ' · '}{t('实长')} {seconds ? seconds + ' ' + t('秒') : t(file ? '待核实' : '待文件')}
    {file && <video hidden preload="metadata" src={buildFileDownloadUrl(file)} onLoadedMetadata={event => {
      const value = event.currentTarget.duration
      if (Number.isFinite(value)) setSeconds(value)
    }} />}
  </small>
}

function PlanningDialog({ savedRevision, documentPending, shot, document, modelOutputs, defaultModelId, onChange, close }: Props & { close: () => void }) {
  const t = useUiText()
  const [models, setModels] = useState<CanvasModelOption[]>()
  const [previews, setPreviews] = useState<Record<string, CanvasCompiledInput | null>>({})
  const [failed, setFailed] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [whole] = useState<ShotProductionPosition>(() => ({ position_id: crypto.randomUUID(), purpose: 'video' }))
  const [positions, setPositions] = useState(() => shot.production_positions?.length ? shot.production_positions : [whole])
  const estimate = shot.estimated_duration?.text?.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i)?.[1]
  const protectedPosition = (id: string) => positions.some(item => item.position_id === id && item.external_sources?.length) ||
    shot.productions?.some(item => item.position_id === id) ||
    shot.alternatives?.some(item => Array.isArray(item.replaces) && item.replaces.includes(id))
  const replace = (index: number, count: number, ...items: ShotProductionPosition[]) =>
    setPositions([...positions.slice(0, index), ...items, ...positions.slice(index + count)])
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
  const loading = !models || (!documentPending && rows.some(row => row.card && !(row.card.id in previews))) || rows.some(row => row.model && available(row.model) && !details.has(row.model))
  const updated = [...positions]
  const times: { use?: number | null; generated?: number | null; conflict: boolean }[] = []
  const content = rows.map(({ position, id, model, card, video, draft }, index) => {
    const title = <strong>{t(positionLabels[position.purpose])} {index + 1} {position.intent}</strong>
    if (!video) return <div key={id}>{title} · {t('保留手工安排')}</div>
    const capability = available(model) ? details.get(model)?.option?.capability ?? undefined : undefined
    const uses = card ? videoReferenceUses(card, modelOutputs?.[card.id] || [], true) : []
    const preview = card && !documentPending ? previews[card.id] : undefined
    const verified = preview && preview.revision === savedRevision && model === card?.model_id ? preview : undefined
    const compiled = card && verified ? compiledVideoReferences(card, verified) : undefined
    const mode = compiled?.mode ?? videoReferenceMode(uses)
    const rule = capability?.video_modes?.[mode]
    const ratios = videoRatios(capability, mode)
    const audio = videoAudioCapabilities(capability, mode)
    const estimated = position.purpose === 'video' && estimate
    const config = { ...card?.config, ...position.video_plan?.config, ...draft?.config }
    config.seconds ??= estimated ? Math.ceil(Number(estimated)) : undefined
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
    const next = position.purpose === 'segment' && positions[index + 1]?.purpose === 'segment' ? positions[index + 1] : undefined
    const linked = protectedPosition(id)
    const usage = position.use_seconds
    const short = !!(usage && model && config.seconds && usage > config.seconds)
    const edited = draft || (position !== whole && !shot.production_positions?.includes(position))
    times.push({ use: usage, generated: model ? config.seconds : undefined,
      conflict: short || !!(model && issue && edited) })
    const cutTime = times.every(time => time.use) ? Number(times.reduce((sum, time) => sum + Number(time.use), 0).toFixed(3)) : undefined
    const file = card && modelOutputs?.[card.id]?.find(output => output.modality === 'video' && output.available !== false)?.file_id
    const sources = position.external_sources ?? []
    return <Flex vertical gap="small" key={id}>
      {title}
      <Flex wrap gap="small" align="center">
        <label>{t('使用秒数')} <InputNumber aria-label={t('使用秒数')} value={usage} min={0.001}
          onChange={use_seconds => replace(index, 1, { ...position, use_seconds })} /></label>
        {(file || !sources.length) && <ActualDuration key={file} file={file} />}
        {sources.map(source => <ActualDuration key={source.file_id} file={source.file_id}
          title={externalSourceTitle(t, document, source.card_id)} />)}
        <WorkbenchButton disabled={!!linked} onClick={() => {
          const second = crypto.randomUUID()
          const segment = { ...position, purpose: 'segment' as const, use_seconds: undefined }
          replace(index, 1, { ...segment, end: '', handoff: '' }, { ...segment, position_id: second, start: '', intent: '' })
          if (draft) setDrafts({ ...drafts, [second]: draft })
        }}>{t('拆分片段')}</WorkbenchButton>
        {next && <WorkbenchButton disabled={!!linked || !!protectedPosition(next.position_id)} onClick={() => {
          replace(index, 2, { ...position, end: next.end, handoff: next.handoff,
            intent: [position.intent, ...new Set([position.end, position.handoff, next.start]), next.intent].filter(Boolean).join(' · '),
            use_seconds: usage && next.use_seconds ? usage + next.use_seconds : undefined })
        }}>{t('合并下一段')}</WorkbenchButton>}
      </Flex>
      {(linked || next && protectedPosition(next.position_id)) && <small>{t('关联生成卡、外部文件或备选范围的片段不可直接拆合')}</small>}
      {next && <label>{t('动作接点')} {cutTime && ' · ' + cutTime + ' ' + t('秒')}
        <Input aria-label={t('动作接点')} value={position.handoff || ''} placeholder={t('同步本段结束及下段起始状态')}
          onChange={event => {
            const handoff = event.target.value
            replace(index, 2, { ...position, end: handoff, handoff }, { ...next, start: handoff })
          }} />
      </label>}
      {!next && position.handoff && <span>{t('交接')} · {position.handoff}</span>}
      {short && <span role="alert">{t('本段使用时长超过生成时长')}</span>}
      <Select virtual={false} aria-label={t('规划视频模型')} value={model} loading={!models}
        options={[{ value: '', label: t('手工安排') }, ...models?.map(option => ({ label: option.name, value: option.id, disabled: option.disabled })) || []]}
        onChange={value => change({ model: value })} />
      {model && <Flex wrap gap="small">
        <label>{t('生成秒数')} <InputNumber aria-label={t('规划秒数')} placeholder={t('秒数')} min={1} max={600} value={config.seconds}
          onChange={seconds => change({ config: { ...config, seconds } })} /></label>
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
  const total = (field: 'use' | 'generated') => times.length && times.every(time => time[field])
    ? Number(times.reduce((sum, time) => sum + Number(time[field]), 0).toFixed(3)) : undefined
  const use = total('use')
  const generated = total('generated')
  const margin = generated && use && generated >= use ? Number((generated - use).toFixed(3)) : undefined
  const seconds = (value?: number | string) => value ? value + ' ' + t('秒') : t('待定')
  return <WorkbenchModal open title={t('只规划')} onCancel={close} width={560} footer={<WorkbenchDialogActions secondary={null}>
    <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
    <WorkbenchButton variant="primary" disabled={loading || times.some(time => time.conflict)} onClick={() => { onChange(updated); close() }}>{t('保留安排')}</WorkbenchButton>
  </WorkbenchDialogActions>}>
    <Flex vertical gap="middle">
      {t('仅核对能力，不调用智能规划、不建卡、不制作。')}
      <small>{t('费用未知')} · {t('提示词限制未知')}</small>
      <span>{t('预计')} {seconds(estimate)} · {t('使用')} {seconds(use)} · {t('计划生成')} {seconds(generated)} · {t('余量')} {margin ?? '—'} {t('秒')}</span>
      {!!margin && <small>{t('余量可能增加费用，需后期处理，不计入剧情，不自动裁剪。')}</small>}
      {use && estimate && use !== Number(estimate) && <span role="alert">{t('使用总时长与预计不同，请核对其他段后再保留。')}</span>}
      {failed && t('模型读取失败，可保留手工安排')}
      {content}
    </Flex>
  </WorkbenchModal>
}

export function ShotPlanning(props: Props) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  return <>
    <WorkbenchButton variant="quiet" onClick={() => setOpen(true)}>{t('只规划')}</WorkbenchButton>
    {open && <PlanningDialog {...props} close={() => setOpen(false)} />}
  </>
}
