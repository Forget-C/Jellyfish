import { useEffect, useState } from 'react'
import { Checkbox, Dropdown, Flex, Input, InputNumber, Select } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { StudioGenerationCanvasesService as Canvases, type CanvasCompiledInput, type CanvasModelOption, type ShotDesignCard, type ShotVideoPlan, type CanvasProductionPosition, type VideoModelCard, type VideoModelConfig } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import type { CardRendererProps } from './rendererRegistry'
import { VIDEO_MODES } from '../models/MediaCapabilityFields'
import { VideoPlanUpdate, appliedVideo, plannedAttempt, videoChanges } from './VideoPlanUpdate'
import { BatchWriting } from './BatchWriting'
import { ShotJoin } from './ShotJoin'
import { CanvasModelSelect } from './CanvasModelSelect'
import { productionLabels, roleByPurpose } from './ShotProductions'
import type { GenerationCard } from './graphRules'
import { type ApplyArrangement, externalSourceTitle, positionLabels } from './ShotPositions'
import { buildFileDownloadUrl } from '../assets/utils'
import { useCanvasModelDetails } from './useCanvasModelDetails'
import { compiledVideoReferences, videoAudioCapabilities, videoOutputChoices, videoRatios, videoReferenceIssue, videoReferenceMode, videoReferenceUses } from './videoCardOptions'

const isImagePosition = (purpose: CanvasProductionPosition['purpose']) =>
  ['image', 'start_frame', 'end_frame'].includes(roleByPurpose[purpose] ?? '')

type Props = Pick<CardRendererProps, 'savedRevision' | 'documentPending' | 'document' | 'defaultModelId' | 'defaultImageModelId' | 'modelOutputs'> & {
  shot: ShotDesignCard; onChange: ApplyArrangement
}
type Draft = { frame?: string; model?: string; config?: VideoModelConfig }

// 仅比较本次模式和分辨率的有效能力，接入标识变化本身不影响制作安排。
function planningLimits({ capability, mode, config }: ShotVideoPlan) {
  const rule = capability.video_modes?.[mode]
  const { duration, min, max } = videoOutputChoices(config, capability, mode)
  return {
    seconds: JSON.stringify(Array.isArray(duration)
      ? duration.filter(value => value >= (min ?? 1) && value <= (max ?? 600)).sort((a, b) => a - b)
      : [!!duration, min, max]),
    ratios: JSON.stringify([...videoRatios(capability, mode)].sort()),
    sound: JSON.stringify(videoAudioCapabilities(capability, mode)),
    references: JSON.stringify([mode, rule?.supported, rule?.max_references, rule?.combine_subjects_and_frames,
      rule?.audio_reference_input, [...rule?.reference_kinds || []].sort(), [...capability.input_ports].sort(),
      capability.max_subjects, capability.max_images_per_subject, capability.max_videos_per_subject,
      capability.max_media_per_subject, capability.max_total_subject_videos, capability.requires_first_frame_for_last_frame]),
  }
}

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

function PlanningDialog({ onWrite, savedRevision, documentPending, shot, document, modelOutputs, defaultModelId, defaultImageModelId, onChange, create, close }: Props & { onWrite: (ids: string[]) => void; create: boolean; close: () => void }) {
  const t = useUiText()
  const [write, setWrite] = useState(false)
  const [models, setModels] = useState<CanvasModelOption[]>()
  const [previews, setPreviews] = useState<Record<string, CanvasCompiledInput | null>>({})
  const [failed, setFailed] = useState(false)
  const [adoptedJoin, setAdoptedJoin] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [rebuild, setRebuild] = useState<string[]>([])
  const [whole] = useState<CanvasProductionPosition>(() => ({ position_id: crypto.randomUUID(), purpose: 'video' }))
  const [positions, setPositions] = useState(() => shot.production_positions?.length ? shot.production_positions : [whole])
  const estimate = shot.estimated_duration?.text?.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i)?.[1]
  const protectedPosition = (id: string) => positions.some(item => item.position_id === id && (item.selection || item.external_sources?.length)) ||
    shot.productions?.some(item => item.position_id === id) ||
    shot.alternatives?.some(item => Array.isArray(item.replaces) && item.replaces.includes(id))
  const replace = (index: number, count: number, ...items: CanvasProductionPosition[]) =>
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
  const { read: readImage, details: images } = useCanvasModelDetails()
  const frames = document.cards?.flatMap(item => item.type === 'content.image' && 'file_id' in item && item.file_id && !item.uploading
    ? [{ value: item.id, file_id: item.file_id, label: externalSourceTitle(t, document, item.id) }] : []) || []
  const [imageChoices, setImageChoices] = useState<Record<string, string>>({})
  const imageIds = JSON.stringify(create ? positions.flatMap(({ purpose, position_id, external_sources }) => {
    if (!isImagePosition(purpose) || external_sources?.length || shot.productions?.some(p => p.position_id === position_id)) return []
    return imageChoices[position_id] || defaultImageModelId || []
  }) : [])
  useEffect(() => { for (const id of JSON.parse(imageIds)) void readImage(id, false) }, [imageIds, readImage])
  const available = (id?: string | null) => models?.some(option => option.id === id && !option.disabled)
  const rows = positions.map(position => {
    const id = position.position_id
    const attempt = plannedAttempt(shot, id)
    const card = document.cards?.find((item): item is VideoModelCard => item.type === 'model.video' && item.id === attempt?.model_card_id)
    const draft = drafts[id]
    const video = position.purpose === 'video' || position.purpose === 'segment'
    const model = video ? draft?.model ?? position.video_plan?.model_id ?? card?.model_id ?? (defaultModelId && available(defaultModelId) ? defaultModelId : '') : ''
    return { position, id, model, card, video, draft }
  })
  const segments = rows.filter(row => row.position.purpose === 'segment' && !row.position.external_sources?.length)
  const targets = segments.filter(row => selected.includes(row.id))
  const modelOptions = models?.map(option => ({ label: option.name, value: option.id, disabled: option.disabled })) || []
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
  const times: { use?: number | null; generated?: number | null; conflict: boolean }[] = []
  const content = rows.map(({ position, id, model, card, video, draft }, index) => {
    const title = <strong>{t(positionLabels[position.purpose])} {index + 1} {position.intent}</strong>
    if (create && (position.external_sources?.length || shot.productions?.some(p => p.position_id === id))) {
      if (video) times.push({ use: position.use_seconds, generated: card?.config?.seconds, conflict: false })
      return <div key={id}>{title} · {t('沿用已有来源')}</div>
    }
    if (create && position.manual_rebuild && roleByPurpose[position.purpose] && !rebuild.includes(id)) {
      return <div key={id}>{title} · {t('已解除来源，可重连或重建')}
        <WorkbenchButton variant="quiet" onClick={() => setRebuild([...rebuild, id])}>
          {t('重建{{position}}', { position: t(positionLabels[position.purpose]) + ' ' + (index + 1) })}
        </WorkbenchButton>
      </div>
    }
    if (create && isImagePosition(position.purpose)) {
      const image = imageChoices[id] || defaultImageModelId
      const option = image && images.get(image)?.option
      const mode = option && option.capability?.image_modes?.text_to_image
      if (image && mode && mode.supported) additions.push({ index, card: {
        type: 'model.image', id: '', model_id: image, config: { count: 1, resolution_profile: mode.default_resolution_profile },
      } })
      return <Flex vertical gap="small" key={id}>{title}
        <CanvasModelSelect category="image" virtual={false} aria-label={[t('规划图片模型'), t(positionLabels[position.purpose]), index + 1].join(' · ')} value={image || undefined}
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
      first_frame: frame ? { card_id: frame.value, file_id: frame.file_id } : card ? position.video_plan?.first_frame : undefined,
      model_id: model, mode, capability, config: { ...config, resolution },
    } }
    if (draft?.model === '') updated[index] = { ...position, video_plan: undefined }
    const plan = updated[index].video_plan
    if (create && !issue && plan) additions.push({ index, card: {
      type: 'model.video', id: '', model_id: plan.model_id, config: plan.config, input_bindings: bindings,
    } })
    const previous = positions.slice(0, index).reverse().find(p => p.purpose === 'segment')
    const next = position.purpose === 'segment' && positions[index + 1]?.purpose === 'segment' ? positions[index + 1] : undefined
    const adjacent = next && rows[index + 1]
    const saved = position.video_plan
    const before = saved && planningLimits(saved)
    const after = capability && planningLimits({ capability, mode, model_id: model, config: { ...config, resolution } })
    const linked = protectedPosition(id)
    const usage = position.use_seconds
    const short = !!(usage && model && config.seconds && usage > config.seconds)
    const totalSeconds = usage || (estimated ? Number(estimated) : 0)
    const action = position.intent || (estimated ? shot.visible_result?.text : '')
    const slots = Array.isArray(effective.duration) ? effective.duration.filter(value =>
      value <= 600 && !videoOutputChoices({ ...config, resolution, seconds: value }, capability, mode).secondsIssue) : []
    // 已指定首帧时两段可能使用不同模式，不能用同一组时长档位推算。
    const splitNeeded = !frame && !position.video_plan?.first_frame && !linked && !loading && !!totalSeconds && slots.length > 0 &&
      slots.every(value => value < totalSeconds) && (!issue || issue === '请核对时长档位')
    const pairs = splitNeeded ? slots.flatMap(a => slots.filter(b => a + b >= totalSeconds).map(b => [a, b])) : []
    const edited = draft || (position !== whole && !shot.production_positions?.includes(position))
    times.push({ use: usage, generated: model ? config.seconds : undefined,
      conflict: short || !!(model && issue && edited) })
    const cutTime = times.every(time => time.use) ? Number(times.reduce((sum, time) => sum + Number(time.use), 0).toFixed(3)) : undefined
    const file = card && modelOutputs?.[card.id]?.find(output => output.modality === 'video' && output.available !== false)?.file_id
    const sources = position.external_sources ?? []
    return <Flex vertical gap="small" key={id}>
      {title}
      {!create && segments.length > 1 && position.purpose === 'segment' && !sources.length &&
        <Checkbox checked={selected.includes(id)} onChange={event => setSelected(event.target.checked
          ? [...selected, id] : selected.filter(item => item !== id))}>{t('纳入统一换模')}</Checkbox>}
      {model && adjacent?.model && model !== adjacent.model && <small>
        {t('异模衔接，请核对下一段的首帧、画幅和声音')} · {position.handoff || adjacent.position.start || t('接点待定')}
      </small>}
      {before && after && <>
        {before.seconds !== after.seconds && <small>{t('时长档位变化，请复核使用秒数和动作接点')}</small>}
        {before.ratios !== after.ratios && <small>{t('画幅范围变化，请复核构图')}</small>}
        {before.sound !== after.sound && <small>{t('声音能力变化，请复核声画衔接')}</small>}
        {before.references !== after.references && <small>{t('参考能力变化，请复核素材绑定')} {uses.map(use => use.source.card_id).join('、')}</small>}
      </>}
      {splitNeeded && (!pairs.length || !action?.trim() || documentPending || !savedRevision
        ? <small>{t('请核对两段可用时长和动作描述并保存画布，或换模、改段、外制、暂留设计。')}</small>
        : <ShotJoin key={JSON.stringify([savedRevision, id, model, config, action, totalSeconds, pairs])}
          document={document} revision={savedRevision} target={shot.id} positionId={id} action={action} total={totalSeconds} pairs={pairs}
          onApply={({ before, cut, generated }) => {
            setAdoptedJoin(true)
            const second = crypto.randomUUID()
            const segment = { ...position, purpose: 'segment' as const }
            replace(index, 1, { ...segment, intent: before, end: before, handoff: before, use_seconds: cut },
              { ...segment, position_id: second, start: before, intent: action.slice(before.length), use_seconds: totalSeconds - cut })
            setDrafts({ ...drafts, [id]: { model, config: { ...config, seconds: generated[0] } },
              [second]: { model, config: { ...config, seconds: generated[1] } } })
          }} />)}
      {create && !model && <span>{t('请先选择视频模型')}</span>}
      {create && !!frames.length && <Select virtual={false} allowClear aria-label={t('采用首帧')} placeholder={t('采用首帧（可选）')}
        options={frames} value={frame?.value} onChange={frame => change({ frame })} />}
      {create && !frame && position.purpose === 'segment' && position.start?.trim() && previous?.handoff?.trim() === position.start.trim() &&
        <span>{t('等待前段素材，尚未采用首帧')} · {position.start}</span>}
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
          if (draft) setDrafts({ ...drafts, [second]: { ...draft, frame: undefined } })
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
        options={[{ value: '', label: t('手工安排') }, ...modelOptions]}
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
  const apply = () => {
    // 局部重排只写回明确改过的参数，避免默认模型和能力快照改动相邻位置。
    if (!create) onChange(adoptedJoin || rows.some(row => row.draft?.model !== undefined) ? updated.map((item, i) => drafts[item.position_id] ? item : positions[i]) : updated)
    else {
      // 按位置插到后续已有关联之前，保留原有尝试和其他拍法的相对顺序。
      const productions = [...(shot.productions || [])]
      const cards = additions.map(({ index, card }) => {
        const id = crypto.randomUUID()
        const position = updated[index]
        const before = productions.findIndex(item => updated.findIndex(p => p.position_id === item.position_id) > index)
        productions.splice(before < 0 ? productions.length : before, 0, {
          applied_video: card.type === 'model.video' && position.video_plan ? appliedVideo(position.video_plan) : undefined,
          model_card_id: id, position_id: position.position_id, role: roleByPurpose[position.purpose]!,
        })
        return { ...card, id }
      })
      onChange(updated, { cards, productions })
      if (write) {
        onWrite(cards.map(card => card.id))
        return
      }
    }
    close()
  }
  const missing = positions.some(p => roleByPurpose[p.purpose] && !p.external_sources?.length &&
    !shot.productions?.some(item => item.position_id === p.position_id))
  const total = (field: 'use' | 'generated') => times.length && times.every(time => time[field])
    ? Number(times.reduce((sum, time) => sum + Number(time[field]), 0).toFixed(3)) : undefined
  const use = total('use')
  const generated = total('generated')
  const margin = generated && use && generated >= use ? Number((generated - use).toFixed(3)) : undefined
  const seconds = (value?: number | string) => value ? value + ' ' + t('秒') : t('待定')
  return <WorkbenchModal open title={t(create ? '规划并创建' : '只规划')} onCancel={close} width={560} footer={<WorkbenchDialogActions secondary={null}>
    <WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>
    <WorkbenchButton variant="primary" disabled={loading || times.some(time => time.conflict) || create && !additions.length} onClick={apply}>
      {create ? t('确认创建') + ' ' + additions.length + ' ' + t('张') : t('保留安排')}
    </WorkbenchButton>
  </WorkbenchDialogActions>}>
    <Flex vertical gap="middle">
      {create ? t('主动请求后才进行智能规划。确认后只创建已核实模型的缺项，不制作。') : t('先核对能力，主动请求后才进行智能规划，不建卡、不制作。')}
      {create && missing && <Checkbox checked={write} onChange={event => setWrite(event.target.checked)}>
        {t('创建后进入编写，仅针对新卡，确认前不写入正文')}
      </Checkbox>}
      {create && !missing && <span>{t('无需新增生成卡')}</span>}
      <small>{t('费用未知')} · {t('提示词限制未知')}</small>
      <span>{t('预计')} {seconds(estimate)} · {t('使用')} {seconds(use)} · {t('计划生成')} {seconds(generated)} · {t('余量')} {margin ?? '—'} {t('秒')}</span>
      {!!margin && <small>{t('余量可能增加费用，需后期处理，不计入剧情，不自动裁剪。')}</small>}
      {use && estimate && use !== Number(estimate) && <span role="alert">{t('使用总时长与预计不同，请核对其他段后再保留。')}</span>}
      {failed && t('模型读取失败，可保留手工安排')}
      {targets.length > 1 && <Select virtual={false} aria-label={t('统一所选片段模型')}
        placeholder={t('统一所选片段模型') + ' · ' + targets.length} options={modelOptions}
        onChange={(model: string) => {
          const changes = { ...drafts }
          for (const { id } of targets) changes[id] = { ...drafts[id], model }
          setDrafts(changes)
          setSelected([])
        }} />}
      {content}
    </Flex>
  </WorkbenchModal>
}

export function ShotPlanning(props: Props & Pick<CardRendererProps, 'onLocateProduction'> & { alternative: boolean }) {
  const t = useUiText()
  const { shot, document, alternative, onLocateProduction } = props
  const [open, setOpen] = useState<'create' | 'plan' | 'update' | 'write' | 'view'>()
  const [created, setCreated] = useState<string[]>()
  const positions = shot.production_positions || []
  const ids = new Set(positions.map(position => position.position_id))
  // 旧卡未指定位置时，只在当前拍法中提供定位，不能据此视为已补齐。
  const links = (shot.productions ?? []).filter(link => link.position_id ? ids.has(link.position_id) : !alternative)
  const changes = videoChanges(document, shot)
  const missing = positions.some(position => roleByPurpose[position.purpose] && !position.external_sources?.length &&
    !links.some(link => link.position_id === position.position_id))
  const action = changes.some(change => change.conflict) ? '查看差异'
    : !positions.length && !links.length ? '规划制作'
    : missing ? links.some(link => link.position_id) ? '补齐生成卡' : '创建生成卡'
    : changes.length ? '更新生成卡' : links.length ? '查看生成卡' : '规划制作'
  const close = () => { setOpen(undefined); setCreated(undefined) }
  const targets = links.filter(link => open === 'view' || link.role !== 'text' && (!created || created.includes(link.model_card_id)))
  // 建卡成功且新卡已出现在正式的制作关系中，再进入该卡的同一编写窗口。
  const single = open === 'write' && created?.length === 1 && targets.length === 1 ? targets[0].model_card_id : undefined
  useEffect(() => {
    if (!single) return
    setOpen(undefined)
    setCreated(undefined)
    onLocateProduction?.(single, true)
  }, [single, onLocateProduction])
  const locate = (id: string, write: boolean | 'smart') => {
    close()
    onLocateProduction?.(id, write)
  }
  const choose = (mode: 'write' | 'view') => {
    const available = mode === 'view' ? links : links.filter(link => link.role !== 'text')
    if (available.length === 1) locate(available[0].model_card_id, mode === 'write')
    else setOpen(mode)
  }
  return <>
    <Flex wrap gap="small">
      <WorkbenchButton variant="primary" onClick={() => {
        if (action === '查看生成卡') choose('view')
        else setOpen(action === '查看差异' || action === '更新生成卡' ? 'update' : 'create')
      }}>{t(action)}</WorkbenchButton>
      <Dropdown trigger={['click']} menu={{ items: [
        { key: 'create', label: t('规划并创建'), onClick: () => setOpen('create') },
        { key: 'plan', label: t('只规划'), onClick: () => setOpen('plan') },
        { key: 'update', label: t('更新配置'), onClick: () => setOpen('update') },
        { key: 'write', label: t('编写提示词'), onClick: () => choose('write') },
      ] }}><WorkbenchButton variant="quiet">{t('更多制作操作')}</WorkbenchButton></Dropdown>
    </Flex>
    {open === 'write' || open === 'view' ? <WorkbenchModal open title={t(open === 'write' ? '选择编写目标' : '查看生成卡')}
      onCancel={close} footer={<WorkbenchButton onClick={close}>{t('取消')}</WorkbenchButton>}>
      <Flex vertical gap="small">
        {!targets.length && <>
          {t('请先创建生成卡或关联已有生成卡')}
          <WorkbenchButton onClick={() => setOpen('create')}>{t('规划并创建')}</WorkbenchButton>
        </>}
        {open === 'write' && targets.length > 1
          ? <BatchWriting {...props} targets={targets} locate={locate} close={close} />
          : targets.map(link => {
          const at = positions.findIndex(position => position.position_id === link.position_id)
          return <WorkbenchButton key={link.model_card_id} onClick={() => locate(link.model_card_id, open === 'write')}>
            {t(productionLabels[link.role])} {at >= 0 && at + 1} · {link.model_card_id.slice(0, 8)}
          </WorkbenchButton>
        })}
      </Flex>
    </WorkbenchModal> : open === 'update' ? <VideoPlanUpdate {...props} close={close} />
      : open && <PlanningDialog {...props} create={open === 'create'} close={close}
        onWrite={ids => { setCreated(ids); setOpen('write') }} />}
  </>
}
