import type { CanvasModelCapability } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { videoRatios, type CanvasVideoMode } from '../generationCanvas/videoCardOptions'

const modeLabels: Record<CanvasVideoMode, string> = {
  text_to_video: '文生视频', first_frame: '首帧', first_last_frames: '首尾帧',
  reference_images: '普通参考图片', reference_videos: '参考视频生成', edit_video: '编辑视频', key_frames: '关键帧', subject_reference: '主体参考',
}

/** Show effective per-mode limits from the same contract used by production planning. */
export function StoryboardVideoCapabilities({ capability, modelName }: { capability?: CanvasModelCapability | null; modelName?: string | null }) {
  const uiText = useUiText()
  if (!capability || capability.modality !== 'video') return null
  const modes = (Object.keys(modeLabels) as CanvasVideoMode[]).filter(mode => capability.video_modes?.[mode]?.supported)
  if (!modes.length) return null
  const globalDuration = typeof capability.min_seconds === 'number' && typeof capability.max_seconds === 'number'
    ? { min_seconds: capability.min_seconds, max_seconds: capability.max_seconds } : undefined
  return <details>
    <summary>{uiText('视频模型有效能力')}{modelName && ` · ${modelName}`}</summary>
    <ul>{modes.map(mode => {
      const rule = capability.video_modes?.[mode]
      const declarations = Object.entries(rule?.duration_by_resolution ?? {})
      const ratios = videoRatios(capability, mode)
      const fallback = capability.video_default_outputs?.[mode]?.resolution ?? ''
      const outputs = declarations.length ? declarations : [[fallback, globalDuration] as const]
      return <li key={mode}><strong>{uiText(modeLabels[mode])}</strong>{ratios.length > 0 && ` · ${ratios.join(' / ')}`}
        <ul>{outputs.map(([resolution, duration]) => <li key={resolution}>
          {resolution && `${resolution} · `}{duration ? uiText('{{seconds}} 秒', {
            seconds: Array.isArray(duration) ? duration.join(' / ') : duration.min_seconds === duration.max_seconds
              ? duration.min_seconds : `${duration.min_seconds}–${duration.max_seconds}`,
          }) : uiText('时长待核实')}
        </li>)}</ul>
      </li>
    })}</ul>
  </details>
}
