import type { CanvasCompiledInput, CanvasDiagnostic, CanvasModelCapability, CanvasResolvedOutput, InputBinding, VideoModelCard } from '../../../services/generated'
import { sourceKey } from './promptRules'

type VideoReferenceUse = Pick<InputBinding, 'id' | 'source' | 'input_port' | 'subject_name'>
export type VideoCard = VideoModelCard

const videoEditPorts = new Set(['text', 'base_video', 'reference_image'])

export function isVideoEditPort(port: string) {
  return videoEditPorts.has(port)
}

export function isEditCapabilityIssue(issue: CanvasDiagnostic) {
  return issue.code === 'VIDEO_EDIT_UNSUPPORTED'
}
/** Apply an intent and its active inputs as one document edit. */
export function changeVideoIntent(card: VideoCard, intent: 'generate' | 'edit'): VideoCard {
  const keeps = (port: string) => intent === 'edit'
    ? videoEditPorts.has(port) : port !== 'base_video'
  return { ...card, video_intent: intent === 'edit' ? intent : undefined,
    input_bindings: card.input_bindings?.filter(binding => keeps(binding.input_port)),
    design_media_uses: card.design_media_uses?.filter(use => keeps(use.input_port)) }
}



export type CanvasVideoMode = 'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video'

// Python str.strip includes four additional ASCII separators and preserves U+FEFF.
const subjectWhitespace = `[\\p{White_Space}${String.fromCharCode(0x1c)}-${String.fromCharCode(0x1f)}]`
const subjectPadding = new RegExp(`^${subjectWhitespace}+|${subjectWhitespace}+$`, 'gu')

export function trimVideoSubjectName(name = '') {
  return name.replace(subjectPadding, '')
}

/** Match default Unicode case folding used for subject names in the compiler. */
export function videoSubjectKey(name = '') {
  return Array.from(trimVideoSubjectName(name), character => {
    // Default folding retains dotless i, expands capital sharp S, and uses uppercase Cherokee.
    if (character === 'ı') return character
    if (character === 'ẞ') return 'ss'
    const upper = character.toUpperCase()
    return /[\u13a0-\u13ff\uab70-\uabbf]/.test(character) ? upper : upper.toLowerCase()
  }).join('')
}

function videoUseKey(use: VideoReferenceUse) {
  return JSON.stringify([sourceKey(use.source), use.input_port, videoSubjectKey(use.subject_name || '')])
}

/** Only actual media affects output controls. Adopted placeholders still count in prospective combinations. */
export function videoReferenceUses(card: VideoCard, outputs: CanvasResolvedOutput[], includePending = false): VideoReferenceUse[] {
  const available = outputs.filter(output => output.available !== false && output.file_id)
  const direct = new Set(available.map(output => sourceKey(output.source)))
  const carried = new Set(available.filter(output => output.design_sources?.length).map(output => sourceKey(output.source)))
  const bindings = (card.input_bindings || []).filter(use => includePending || direct.has(sourceKey(use.source)))
  const purposes = new Set(bindings.map(videoUseKey))
  // Direct key frames retain their order and multiplicity. The compiler only deduplicates carried uses.
  for (const use of card.design_media_uses || []) {
    const key = videoUseKey(use)
    if (!carried.has(sourceKey(use.source)) || purposes.has(key)) continue
    bindings.push({ ...use, id: 'design-use:' + use.id })
    purposes.add(key)
  }
  return bindings.filter(use => use.input_port !== 'text' && (['subject_video', 'reference_video', 'base_video'].includes(use.input_port) ? 'video' : 'image') === use.source.port_id)
}

function referenceMode({ first, last, keys, subjects }: { first: boolean; last: boolean; keys: boolean; subjects: boolean }): CanvasVideoMode {
  if (subjects) return 'subject_reference'
  if (keys) return 'key_frames'
  if (first && last) return 'first_last_frames'
  return first || last ? 'first_frame' : 'text_to_video'
}

export function videoReferenceMode(uses: VideoReferenceUse[]): CanvasVideoMode {
  if (uses.some(use => use.input_port === 'base_video')) return 'edit_video'
  if (uses.some(use => use.input_port === 'reference_video')) return 'reference_videos'
  if (uses.some(use => use.input_port === 'reference_image')) return 'reference_images'
  return referenceMode({
    first: uses.some(use => use.input_port === 'first_frame'),
    last: uses.some(use => use.input_port === 'last_frame'),
    keys: uses.some(use => use.input_port === 'key_frame'),
    subjects: uses.some(use => use.input_port === 'subject_image' || use.input_port === 'subject_video'),
  })
}

const videoCombinationDiagnostics = new Set([
  'REFERENCE_MODE_CONFLICT', 'FRAME_COUNT_EXCEEDED', 'UNSUPPORTED_REFERENCE_COMBINATION', 'FIRST_FRAME_REQUIRED',
  'VIDEO_MODE_UNSUPPORTED', 'SUBJECT_LIMIT_EXCEEDED', 'VIDEO_REFERENCE_LIMIT_EXCEEDED',
])

/** The saved editor displays the effective media and combination diagnostics from compilation. */
export function compiledVideoReferences(card: VideoCard, compiled: CanvasCompiledInput) {
  const media = compiled.video_media
  if (!media) return undefined
  const mode = media.base_video ? 'edit_video' : media.reference_videos?.length ? 'reference_videos' : media.reference_images?.length ? 'reference_images' : referenceMode({
    first: !!media.frames?.first, last: !!media.frames?.last,
    keys: !!media.frames?.keys?.length, subjects: !!media.subjects?.length,
  })
  const issue = compiled.diagnostics?.find(diagnostic => {
    if (isEditCapabilityIssue(diagnostic)) return false
    if (videoCombinationDiagnostics.has(diagnostic.code)) return true
    if (diagnostic.code !== 'UNSUPPORTED_INPUT' || diagnostic.target.path?.[0] !== 'input_bindings') return false
    const id = diagnostic.target.path[1]
    const use = card.input_bindings?.find(binding => binding.id === id)
      ?? card.design_media_uses?.find(binding => 'design-use:' + binding.id === id)
    return !!use && use.input_port !== 'text' && compiled.media?.some(output =>
      output.available !== false && !!output.file_id && sourceKey(output.source) === sourceKey(use.source))
  })
  return { mode, issue: issue?.code === 'UNSUPPORTED_INPUT' ? '当前模型不支持已采用素材对应的视频模式' : issue?.message }
}

export function videoAudioCapabilities(capability: CanvasModelCapability | undefined, mode: CanvasVideoMode) {
  const rule = capability?.video_modes?.[mode]
  const nativeAudio = rule?.supported === true && rule.native_audio_output === true
  return {
    audioSwitch: rule?.supported === true && rule.audio_switch === true,
    nativeAudio,
    defaultAudio: capability?.video_default_outputs?.[mode]?.audio,
  }
}

export function videoRatios(capability: CanvasModelCapability | undefined, mode: CanvasVideoMode) {
  return capability?.video_modes?.[mode]?.ratios ?? capability?.ratios ?? []
}

/** Check the prospective combination after adding or replacing a reference from a candidate. */
export function videoReferenceIssue(capability: CanvasModelCapability, uses: VideoReferenceUse[], prompt: VideoCard['prompt'], plannedFramePair = false) {
  if (uses.some(use => !capability.input_ports.includes(use.input_port))) {
    return '当前模型不支持已采用素材对应的视频模式'
  }
  const mode = videoReferenceMode(uses)
  const actual = mode === 'reference_images' ? uses.filter(use => use.input_port === 'reference_image')
    : mode === 'subject_reference' && !capability.supports_subject_reference_with_frame_reference
      ? uses.filter(use => use.input_port.startsWith('subject_')) : uses
  const videoCount = actual.filter(use => ['reference_video', 'base_video'].includes(use.input_port)).length
  if (videoCount > 5) return '最多采用 5 段参考视频'
  const frames = actual.filter(use => !['reference_image', 'reference_video', 'base_video'].includes(use.input_port) && !use.input_port.startsWith('subject_'))
  const subjects = actual.filter(use => use.input_port.startsWith('subject_'))
  if (['first_frame', 'last_frame'].some(port => frames.filter(use => use.input_port === port).length > 1)) {
    return '首尾帧各至多一项'
  }
  if (capability.requires_first_frame_for_last_frame && frames.some(use => use.input_port === 'last_frame')
    && !frames.some(use => use.input_port === 'first_frame')) return '当前模型使用尾帧时需要先采用首帧'
  const pair = capability.video_modes?.first_last_frames
  const firstOfPair = plannedFramePair && pair?.supported && frames.length === 1 && frames[0].input_port === 'first_frame'
  const rule = firstOfPair ? pair : capability.video_modes?.[mode]
  if (rule?.supported === false) {
    return '当前模型不支持已采用素材对应的视频模式'
  }
  const groups = new Map<string, Map<string, string>>()
  const subjectByBinding = new Map(subjects.map(use => [use.id, use]))
  const namedGroupsBySource = new Map<string, number>()
  for (const use of subjects) {
    const name = videoSubjectKey(use.subject_name || '')
    if (!name) continue
    const key = sourceKey(use.source)
    const groupKey = 'name:' + name
    const media = groups.get(groupKey) || new Map<string, string>()
    if (!media.has(key)) namedGroupsBySource.set(key, (namedGroupsBySource.get(key) ?? 0) + 1)
    media.set(key, use.input_port)
    groups.set(groupKey, media)
  }
  // A body reference uses an additional implicit group when its source has no single named group.
  for (const segment of prompt?.segments || []) {
    if (segment.kind !== 'reference' || !segment.binding_id) continue
    const use = subjectByBinding.get(segment.binding_id)
    if (!use) continue
    const key = sourceKey(use.source)
    const groupKey = 'source:' + key
    if (namedGroupsBySource.get(key) !== 1 && !groups.has(groupKey)) {
      groups.set(groupKey, new Map([[key, use.input_port]]))
    }
  }
  const counts = [...groups.values()].map(media => {
    const videos = [...media.values()].filter(port => port === 'subject_video').length
    return { images: media.size - videos, videos, total: media.size }
  })
  const totalVideos = counts.reduce((count, group) => count + group.videos, 0)
  const exceeds = (count: number, limit?: number | null) => typeof limit === 'number' && count > limit
  if (exceeds(groups.size, capability.max_subjects) || exceeds(totalVideos, capability.max_total_subject_videos)
    || counts.some(({ images, videos, total }) => exceeds(images, capability.max_images_per_subject)
      || exceeds(videos, capability.max_videos_per_subject) || exceeds(total, capability.max_media_per_subject))) {
    return '主体参考数量超出模型限制'
  }
  if (!(subjects.length && typeof capability.advisory_subject_image_limit === 'number') && exceeds(actual.filter(use => use.input_port === 'reference_image').length + videoCount + frames.length + counts.reduce((count, group) => count + group.total, 0), rule?.max_references)) {
    return '实际提交参考素材数量超出当前模式范围'
  }
}

/** 空时长沿用适配器默认值，已声明的默认值须适用于当前模式与分辨率。 */
export function videoOutputChoices(config: VideoCard['config'], capability: CanvasModelCapability | undefined, mode: CanvasVideoMode, secondsDraft?: string) {
  const rules = capability?.video_modes?.[mode]?.duration_by_resolution || {}
  const resolutions = Object.keys(rules)
  const defaults = capability?.video_default_outputs?.[mode]
  const resolution = config?.resolution || defaults?.resolution
  const duration = resolution ? rules[resolution] : undefined
  const needsResolution = resolutions.length > 0 && !duration
  const input = secondsDraft?.trim()
  const seconds = input === undefined ? config?.seconds ?? null : !input ? null : /^-?\d+$/.test(input) ? Number(input) : NaN
  const globalMin = capability?.min_seconds ?? undefined
  const globalMax = capability?.max_seconds ?? undefined
  const min = duration && !Array.isArray(duration) ? Math.max(duration.min_seconds, globalMin ?? duration.min_seconds) : globalMin
  const max = duration && !Array.isArray(duration) ? Math.min(duration.max_seconds, globalMax ?? duration.max_seconds) : globalMax
  const inMode = (value: number) => Array.isArray(duration) ? duration.includes(value)
    : !duration || duration.min_seconds <= value && value <= duration.max_seconds
  const inModel = (value: number) => (globalMin === undefined || value >= globalMin) && (globalMax === undefined || value <= globalMax)
  const defaultSeconds = defaults && !needsResolution
    && inModel(defaults.seconds) && inMode(defaults.seconds) ? defaults.seconds : undefined
  const invalidSeconds = seconds !== null && (!Number.isSafeInteger(seconds) || seconds < 1)
  let secondsIssue: string | undefined
  if (invalidSeconds) secondsIssue = '请输入整数秒数'
  else if (seconds !== null && (needsResolution || !inMode(seconds) || !inModel(seconds))) secondsIssue = '当前模型未声明支持该时长，供应商可能拒绝本次请求'
  return { resolutions, resolution, duration, seconds, defaultSeconds, secondsIssue, invalidSeconds, needsResolution, min, max }
}
