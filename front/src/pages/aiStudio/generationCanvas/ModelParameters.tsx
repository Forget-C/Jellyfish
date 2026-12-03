import { useUiText } from '../../../uiText'
import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { Input, InputNumber, Select, Tooltip, theme, type InputRef } from 'antd'
import type { CanvasImageModeCapability, CanvasModelCapability, ImageModelCard, VideoModelCard } from '../../../services/generated'
import { videoAudioCapabilities, videoRatios, type CanvasVideoMode, type videoOutputChoices } from './videoCardOptions'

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

export function VideoModelParameters({ card, capability, disabled, onChange, mode, output, secondsDraft, onSecondsDraftChange, onSecondsCommit }: Props<VideoModelCard> & {
  mode: CanvasVideoMode; output: ReturnType<typeof videoOutputChoices>; secondsDraft?: string
  onSecondsDraftChange: (value: string) => void; onSecondsCommit: () => void
}) {
  const uiText = useUiText()
  const footerHost = useContext(CanvasEditorFooter)
  const advancedId = useId()
  const advancedTrigger = useRef<HTMLDetailsElement>(null)
  const advancedPanel = useRef<HTMLDivElement>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  useLayoutEffect(() => {
    const trigger = advancedTrigger.current?.querySelector('summary')
    const panel = advancedPanel.current
    if (!advancedOpen || !footerHost || !trigger || !panel) return
    const editor = footerHost.closest('.generation-card-editor')
    const align = () => {
      const anchor = trigger.getBoundingClientRect()
      const footer = footerHost.getBoundingClientRect()
      const maxLeft = Math.max(0, footer.width - panel.offsetWidth - 8)
      const inline = (editor?.getBoundingClientRect().bottom ?? anchor.bottom) + panel.offsetHeight + 4 > window.innerHeight
      panel.toggleAttribute('data-inline', inline)
      panel.style.setProperty('--advanced-left', `${Math.max(8, Math.min(anchor.left - footer.left, maxLeft))}px`)
      panel.style.setProperty('--advanced-top', `${anchor.bottom - footer.top + 4}px`)
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(footerHost)
    observer.observe(panel)
    // Canvas panning moves the editor without scrolling or resizing the footer.
    const placementObserver = new MutationObserver(align)
    if (editor) placementObserver.observe(editor, { attributes: true, attributeFilter: ['style'] })
    window.addEventListener('resize', align)
    window.addEventListener('scroll', align, true)
    return () => {
      observer.disconnect()
      placementObserver.disconnect()
      window.removeEventListener('resize', align)
      window.removeEventListener('scroll', align, true)
    }
  }, [advancedOpen, footerHost])
  const secondsId = useId()
  const { token } = theme.useToken()
  const config = card.config || {}
  const { resolutions, resolution, duration, defaultSeconds, secondsIssue, needsResolution, min, max } = output
  const seconds = secondsDraft ?? String(config.seconds ?? '')
  const secondsHint = needsResolution ? uiText("视频时长（秒）") : Array.isArray(duration) ? uiText("仅支持 {{values}} 秒", { values: duration.join(uiText("、")) })
    : min !== undefined && max !== undefined ? (min === max ? uiText("仅支持 {{values}} 秒", { values: min })
      : uiText("{{min}}–{{max}} 秒", { min, max }))
      : min !== undefined ? uiText("至少 {{value}} 秒", { value: min })
        : max !== undefined ? uiText("最多 {{value}} 秒", { value: max }) : uiText("视频时长（秒）")
  const defaultHint = defaultSeconds !== undefined ? uiText("默认 {{value}} 秒", { value: defaultSeconds })
    : needsResolution ? uiText("先选择分辨率") : duration ? uiText("填写时长") : uiText("模型默认")
  const inputRef = useRef<InputRef>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [listFits, setListFits] = useState(false)
  const list = Array.isArray(duration) ? uiText("{{values}} 秒", { values: duration.join(' / ') }) : undefined
  useLayoutEffect(() => {
    // 用实际输入容器的内宽衡量本语言的完整枚举，包括字体加载后的变化。
    const wrapper = inputRef.current?.input?.parentElement
    const sample = measureRef.current
    if (!wrapper || !sample) return
    const measure = () => {
      const style = getComputedStyle(wrapper)
      const available = wrapper.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setListFits(sample.getBoundingClientRect().width <= available)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(wrapper)
    observer.observe(sample)
    return () => observer.disconnect()
  }, [list])
  const placeholder = needsResolution ? uiText("先选择分辨率")
    : list && Array.isArray(duration) ? (listFits ? list : uiText("{{count}} 档时长", { count: duration.length }))
      : min !== undefined && min === max ? uiText("{{seconds}} 秒", { seconds: min })
        : min !== undefined || max !== undefined ? secondsHint : defaultHint
  const hint = <>{secondsIssue && <div>{uiText(secondsIssue)}</div>}<div>{secondsHint}</div><div>{defaultHint}</div></>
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
  const advancedSettings = <div id={advancedId} ref={advancedPanel} className="generation-video-advanced-panel" hidden={!advancedOpen}>
    <label>{uiText("随机种子")} <InputNumber size="small" aria-label={uiText("随机种子")} data-diagnostic-control="seed" value={config.seed} disabled={disabled || !capability?.supports_seed}
      onChange={value => onChange({ ...card, config: { ...config, seed: value } })} /></label>
    {config.seed !== undefined && config.seed !== null && !capability?.supports_seed && <span role="alert">{uiText("当前模型不支持已有随机种子，配置已保留")}</span>}
  </div>
  return <>
    <Select size="small" bordered={false} disabled={disabled || !ratios.length} aria-label={uiText("视频画幅")} data-diagnostic-control="ratio" placeholder={uiText("读取默认画幅")} value={config.ratio || undefined} options={options(ratios)}
      onChange={value => onChange({ ...card, config: { ...config, ratio: value ?? null } })} />
    {(resolutions.length > 0 || config.resolution) && <Select size="small" bordered={false} disabled={disabled} aria-label={uiText('分辨率')}
      data-diagnostic-control="resolution" placeholder={uiText('分辨率')} allowClear value={resolution}
      options={options(resolutions)} onChange={value => onChange({ ...card, config: { ...config, resolution: value ?? null } })} />}
    <Tooltip trigger={['hover', 'focus']} title={hint}>
      <div className="generation-video-duration" data-invalid={!!secondsIssue}>
        <Input ref={inputRef} size="small" variant="borderless" style={secondsIssue ? { borderColor: token.colorError } : undefined} disabled={disabled || !capability} inputMode="numeric"
          aria-label={uiText("视频时长（秒）")} aria-invalid={!!secondsIssue} status={secondsIssue ? 'error' : undefined}
          aria-describedby={secondsId}
          data-diagnostic-control="seconds" value={seconds} placeholder={placeholder} suffix={<span>{seconds && uiText("{{seconds}} 秒", { seconds: "" }).trim()}</span>}
          onChange={event => onSecondsDraftChange(event.target.value)} onBlur={onSecondsCommit} onPressEnter={event => {
            if (event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
          }} />
        <span hidden id={secondsId}>{[secondsIssue && uiText(secondsIssue), secondsHint, defaultHint].filter(Boolean).join(' · ')}</span>
        <span className="sr-only" aria-live="polite">{secondsIssue && uiText(secondsIssue)}</span>
        {list && <span className="generation-duration-measure" aria-hidden><span ref={measureRef}>{list}</span></span>}
      </div>
    </Tooltip>
    {(audioSwitch || audio !== 'default') && <Select size="small" bordered={false} disabled={disabled}
      aria-label={uiText("视频音轨")} data-diagnostic-control="audio" value={audio} options={audioOptions}
      labelRender={({ value, label }) => value === 'default' ? uiText("默认音轨") : label}
      onChange={value => onChange({ ...card, config: { ...config, audio: value === 'default' ? null : value === 'sound' } })} />}
    <details ref={advancedTrigger} className="generation-video-advanced" onToggle={event => setAdvancedOpen(event.currentTarget.open)}>
      <summary aria-controls={advancedId}>{uiText("高级设置")}</summary>
    </details>
    {footerHost && createPortal(advancedSettings, footerHost)}
  </>
}
