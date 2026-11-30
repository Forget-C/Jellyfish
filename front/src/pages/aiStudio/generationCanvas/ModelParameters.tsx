import { useUiText } from '../../../uiText'
import { InputNumber, Select } from 'antd'
import type { CanvasImageModeCapability, CanvasModelCapability, ImageModelCard, VideoModelCard } from '../../../services/generated'
import { videoAudioCapabilities, videoOutputChoices, videoRatios, type CanvasVideoMode } from './videoCardOptions'

type Props<T> = { card: T; capability?: CanvasModelCapability; disabled?: boolean; onChange: (next: T) => void }
const options = (values: string[] = []) => values.map(value => ({ value, label: value }))

/** 已核实的能力决定控件可见性；隐藏不支持参数时保留原配置供预检诊断。 */
export function ImageModelParameters({ card, capability, disabled, onChange, mode }: Props<ImageModelCard> & { mode?: CanvasImageModeCapability }) {
  const uiText = useUiText()
  const config = card.config || {}
  const profiles = mode?.resolution_profiles || capability?.resolution_profiles || {}
  const ratios = mode ? Object.keys(profiles).sort() : capability?.ratios || []
  const resolutions = Object.keys(profiles[config.target_ratio || ''] || {})
  const supportsResolution = Object.keys(profiles).length > 0
  const defaultResolution = !mode || !config.target_ratio || resolutions.includes(mode.default_resolution_profile)
  const maxCount = mode?.max_count ?? capability?.max_count
  return <>
    {(ratios.length > 0 || config.target_ratio) && <Select size="small" bordered={false} disabled={disabled} aria-label={uiText("图片画幅")} data-diagnostic-control="target_ratio" value={config.target_ratio || 'default'}
      options={[{ value: 'default', label: uiText("默认画幅") }, ...options(ratios)]} onChange={value => onChange({ ...card, config: { ...config, target_ratio: value === 'default' ? null : value } })} />}
    {(supportsResolution || config.resolution_profile) && <Select size="small" bordered={false} disabled={disabled || (!resolutions.length && !config.resolution_profile)} aria-label={uiText("图片分辨率")} data-diagnostic-control="resolution_profile" placeholder={uiText("分辨率")} title={!resolutions.length ? uiText("先选择支持的画幅") : undefined} value={config.resolution_profile || (defaultResolution ? 'default' : undefined)}
      options={[...(defaultResolution ? [{ value: 'default', label: uiText("默认分辨率") }] : []), ...options(resolutions)]} onChange={value => onChange({ ...card, config: { ...config, resolution_profile: value === 'default' ? null : value } })} />}
    {typeof capability?.min_count === 'number' && typeof maxCount === 'number' && <InputNumber size="small" bordered={false} disabled={disabled} aria-label={uiText("图片数量")} data-diagnostic-control="count" value={config.count ?? 1} min={capability.min_count} max={maxCount}
      formatter={value => Number(value) === 1 ? uiText("1 张") : uiText("{{value}} 张", { value: value ?? '' })} parser={value => Number(value?.replace(/[^\d]/g, ''))}
      onChange={value => onChange({ ...card, config: { ...config, count: value ?? 1 } })} />}
  </>
}

export function VideoModelParameters({ card, capability, disabled, onChange, mode }: Props<VideoModelCard> & { mode: CanvasVideoMode }) {
  const uiText = useUiText()
  const config = card.config || {}
  const { resolutions, resolution, duration, seconds } = videoOutputChoices(config, capability, mode)
  const ratios = videoRatios(capability, mode)
  const { audioSwitch, nativeAudio } = videoAudioCapabilities(capability, mode)
  const audio = config.audio === true ? 'sound' : config.audio === false ? 'mute' : 'default'
  const audioOptions = [
    { value: 'default', label: uiText("默认") },
    ...((audioSwitch && nativeAudio) || audio === 'sound'
      ? [{ value: 'sound', label: uiText("带音轨"), disabled: !audioSwitch || !nativeAudio }] : []),
    ...(audioSwitch || audio === 'mute'
      ? [{ value: 'mute', label: uiText("静音"), disabled: !audioSwitch }] : []),
  ]
  return <>
    <Select size="small" bordered={false} disabled={disabled || !ratios.length} aria-label={uiText("视频画幅")} data-diagnostic-control="ratio" placeholder={uiText("读取默认画幅")} value={config.ratio || undefined} style={{ width: 100 }} options={options(ratios)}
      onChange={value => onChange({ ...card, config: { ...config, ratio: value ?? null } })} />
    {resolutions.length > 0 || config.resolution ? <Select size="small" bordered={false} disabled={disabled} aria-label={uiText('分辨率')}
      data-diagnostic-control="resolution" placeholder={uiText('分辨率')} allowClear value={resolution}
      options={options(resolutions)} onChange={value => onChange({ ...card, config: { ...config, resolution: value ?? null } })} />
      : <Select size="small" bordered={false} disabled={disabled} aria-label={uiText("视频时长模式")} value={typeof config.seconds === 'number' ? 'custom' : 'default'} options={[{ value: 'default', label: uiText("默认时长") }, { value: 'custom', label: uiText("自定义时长") }]}
        onChange={value => onChange({ ...card, config: { ...config, seconds: value === 'default' ? null : Math.min(capability?.max_seconds ?? Infinity, Math.max(capability?.min_seconds ?? 1, 5)) } })} />}
    {Array.isArray(duration) ? <Select size="small" bordered={false} disabled={disabled} aria-label={uiText('视频时长（秒）')}
      data-diagnostic-control="seconds" allowClear value={seconds ?? undefined} placeholder={uiText('视频时长（秒）')}
      options={duration.map(value => ({ value, label: value }))} onChange={value => onChange({ ...card, config: { ...config, seconds: value ?? null } })} />
      : (duration || typeof config.seconds === 'number') && <InputNumber size="small" bordered={false} disabled={disabled}
        aria-label={uiText("视频时长（秒）")} data-diagnostic-control="seconds" value={seconds ?? null}
        min={Math.max(duration?.min_seconds ?? 1, capability?.min_seconds ?? 1)}
        max={duration ? Math.min(duration.max_seconds, capability?.max_seconds ?? Infinity) : capability?.max_seconds ?? undefined}
        onChange={value => onChange({ ...card, config: { ...config, seconds: value } })} />}
    {(audioSwitch || audio !== 'default') && <Select size="small" bordered={false} disabled={disabled}
      aria-label={uiText("视频音轨")} data-diagnostic-control="audio" value={audio} options={audioOptions}
      labelRender={({ value, label }) => value === 'default' ? uiText("默认音轨") : label}
      onChange={value => onChange({ ...card, config: { ...config, audio: value === 'default' ? null : value === 'sound' } })} />}
    <details><summary>{uiText("高级设置")}</summary><label>{uiText("随机种子")} <InputNumber aria-label={uiText("随机种子")} data-diagnostic-control="seed" value={config.seed} disabled={disabled || !capability?.supports_seed}
      onChange={value => onChange({ ...card, config: { ...config, seed: value } })} /></label>
      {card.config?.seed !== undefined && card.config?.seed !== null && !capability?.supports_seed && <span role="alert">{uiText("当前模型不支持已有随机种子，配置已保留")}</span>}
    </details>
  </>
}
