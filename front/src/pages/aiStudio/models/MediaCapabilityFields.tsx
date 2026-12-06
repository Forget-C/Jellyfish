import { DownOutlined, InfoCircleOutlined } from '@ant-design/icons'
import { Checkbox, Form, InputNumber, Select, Tooltip } from 'antd'
import type { ReactNode } from 'react'
import type { ImageModeDeclaration, ModelCapabilityProfile_Input, ModelOperationCapabilities, ModelRead, VideoModeDeclaration } from '../../../services/generated'
import { uiText } from '../../../uiText'
import { durationRows, VideoDurationFields, type DurationRow } from './VideoDurationFields'

export const IMAGE_MODES = [
  ['text_to_image', '文生图'],
  ['reference_image', '参考图生图'],
  ['edit', '图片编辑'],
] as const

export const VIDEO_MODES = [
  ['text_to_video', '文生视频'],
  ['first_frame', '首帧'],
  ['first_last_frames', '首尾帧'],
  ['reference_images', '普通参考图片'],
  ['reference_videos', '参考视频生成'],
  ['edit_video', '编辑视频'],
  ['key_frames', '关键帧'],
  ['subject_reference', '主体参考'],
] as const

const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
const IMAGE_SPECIFICATIONS = [
  ['ratios', '宽高比'],
  ['sizes', '尺寸'],
  ['resolution_profiles', '分辨率档位'],
] as const

interface MediaFieldsProps {
  model: ModelRead | null
  providerKey?: string
  defaults: ModelCapabilityProfile_Input
  adapter?: ModelOperationCapabilities
  selectedMode?: string
  onSelectMode: (mode?: string) => void
}

function CapabilityRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="model-cap-row" role="group" aria-label={label}>
    <span className="model-cap-label">{label}</span>
    <div className="model-cap-options">{children}</div>
  </div>
}

function CapabilityHint({ message = '当前接入无法使用此能力' }: { message?: string }) {
  return <Tooltip title={uiText(message)} trigger={['hover', 'focus']}>
    <InfoCircleOutlined className="model-cap-status" tabIndex={0} aria-label={uiText(message)} />
  </Tooltip>
}

function CapabilityCheckbox({ name, label, fallback, unavailable, onChange }: {
  name: string[]
  label: string
  fallback?: boolean | null
  unavailable?: boolean
  onChange?: (checked: boolean) => void
}) {
  return <span className="model-cap-checkbox">
    <Form.Item noStyle name={name} valuePropName="checked" getValueProps={value => ({ checked: value ?? fallback ?? false })}>
      <Checkbox onChange={event => onChange?.(event.target.checked)}>{uiText(label)}</Checkbox>
    </Form.Item>
    {unavailable && <CapabilityHint />}
  </span>
}

function ModeSelector({ modes, selected, onChange }: {
  modes: ReadonlyArray<readonly [string, string]>;
  selected: string;
  onChange: (mode: string) => void;
}) {
  return <div className="model-cap-scope">
    <span id="model-cap-scope-label">{uiText('适用模式')}</span>
    <Select size="small" aria-labelledby="model-cap-scope-label" value={selected} onChange={onChange}
      styles={{ root: { minHeight: 30, fontSize: 12 }, popup: { listItem: { fontSize: 12 } } }}
      options={modes.map(([value, label]) => ({ value, label: uiText(label) }))} />
  </div>
}

function OutputSpecifications({ summary, children }: { summary?: string; children: ReactNode }) {
  return <div role="group" aria-label={uiText('输出规格')}>
    <details className="model-cap-output">
      <summary className="model-cap-row" aria-label={uiText('编辑输出规格')}>
        <span className="model-cap-label">{uiText('输出规格')}</span>
        <span className="model-cap-summary" title={summary}>{summary || uiText('未指定')}</span>
        <span className="model-cap-disclosure">{uiText('编辑')} <DownOutlined aria-hidden="true" /></span>
      </summary>
      <div className="model-cap-parameter-fields">{children}</div>
    </details>
  </div>
}

function mergedMode<T extends ImageModeDeclaration | VideoModeDeclaration>(overrides?: T, defaults?: T): T {
  const declared = Object.entries(overrides ?? {}).filter(([, value]) => value !== null && value !== undefined)
  return { ...defaults, ...Object.fromEntries(declared) } as T
}

function isUnavailable(available?: boolean | null, saved?: boolean | null, effective?: boolean | null) {
  return available === false || (saved === true && effective === false)
}

function unsupportedOptions(value?: string[] | null, available?: string[] | null) {
  return !!available && value?.some(option => !available.includes(option))
}

export function ImageCapabilityFields({ model, providerKey, defaults, adapter, selectedMode, onSelectMode }: MediaFieldsProps) {
  const form = Form.useFormInstance()
  const draft = Form.useWatch<Record<string, ImageModeDeclaration>>(['capability_profile', 'image_modes'], { form, preserve: true })
  const modes = IMAGE_MODES.filter(([mode]) => mode === 'text_to_image' || mode === (providerKey === 'openai' ? 'edit' : 'reference_image'))
  const declaration = (mode: string) => mergedMode(draft?.[mode], defaults.image_modes?.[mode])
  const active = modes.find(([mode]) => mode === selectedMode)?.[0]
    ?? modes.find(([mode]) => declaration(mode).supported)?.[0] ?? modes[0][0]
  const spec = declaration(active)
  const summary = [
    ...IMAGE_SPECIFICATIONS.map(([key]) => spec[key]?.join(' / ')),
    spec.max_outputs && uiText('最多 {{count}} 张', { count: spec.max_outputs }),
  ].filter(Boolean).join(' · ')

  function modeCheck([mode, label]: typeof IMAGE_MODES[number]) {
    return <CapabilityCheckbox key={mode} name={['capability_profile', 'image_modes', mode, 'supported']} label={label}
      fallback={defaults.image_modes?.[mode]?.supported}
      unavailable={declaration(mode).supported === true && isUnavailable(
        adapter?.image_modes?.[mode]?.supported,
        model?.capability_profile?.image_modes?.[mode]?.supported,
        model?.effective_image_modes?.[mode]?.supported,
      )}
      onChange={checked => { if (!checked && mode === active) onSelectMode() }} />
  }

  return <div className="model-cap-media">
    <CapabilityRow label={uiText('基础生成')}>
      {modeCheck(modes[0])}
      <ModeSelector modes={modes} selected={active} onChange={onSelectMode} />
    </CapabilityRow>
    <CapabilityRow label={uiText('参考模式')}>
      {modes.slice(1).map(modeCheck)}
      {modes.slice(1).filter(([mode]) => declaration(mode).supported).map(([mode]) => <details key={mode} className="model-cap-reference">
        <summary className="model-cap-disclosure">{uiText('参考参数')} <DownOutlined aria-hidden="true" /></summary>
        <Form.Item name={['capability_profile', 'image_modes', mode, 'max_reference_images']} label={uiText('最大参考图数')}
          getValueProps={value => ({ value: value ?? defaults.image_modes?.[mode]?.max_reference_images })}>
          <InputNumber min={0} precision={0} className="w-full" />
        </Form.Item>
      </details>)}
    </CapabilityRow>
    <OutputSpecifications summary={summary}>
      {modes.map(([mode]) => <div key={mode} hidden={mode !== active} className="model-cap-pane">
        <div className="model-cap-limits">
          {IMAGE_SPECIFICATIONS.map(([key, label]) => <Form.Item key={key} name={['capability_profile', 'image_modes', mode, key]} label={uiText(label)}
            extra={unsupportedOptions(declaration(mode)[key], adapter?.image_modes?.[mode]?.[key]) && uiText('当前接入无法使用部分已声明的选项')}
            getValueProps={value => ({ value: value ?? defaults.image_modes?.[mode]?.[key] })}>
            <Select mode="tags" tokenSeparators={[',', '，']} placeholder={uiText('未指定')} />
          </Form.Item>)}
          <Form.Item name={['capability_profile', 'image_modes', mode, 'max_outputs']} label={uiText('最大出图数')}
            getValueProps={value => ({ value: value ?? defaults.image_modes?.[mode]?.max_outputs })}>
            <InputNumber min={1} max={10} precision={0} className="w-full" />
          </Form.Item>
        </div>
      </div>)}
    </OutputSpecifications>
    <CapabilityRow label={uiText('输出选项')}>
      {modes.map(([mode]) => <div key={mode} hidden={mode !== active} className="model-cap-pane model-cap-options">
        {([['seed', '随机种子'], ['watermark', '水印']] as const).map(([key, label]) =>
          <CapabilityCheckbox key={key} name={['capability_profile', 'image_modes', mode, key]} label={label}
            fallback={defaults.image_modes?.[mode]?.[key]} unavailable={declaration(mode)[key] === true && isUnavailable(
              adapter?.image_modes?.[mode]?.[key],
              model?.capability_profile?.image_modes?.[mode]?.[key],
              model?.effective_image_modes?.[mode]?.[key],
            )} />)}
      </div>)}
      <MediaTaskActions providerKey={providerKey} fallback={defaults.remote_cancel} />
    </CapabilityRow>
  </div>
}

type ReferenceKinds = NonNullable<VideoModeDeclaration['reference_kinds']>

function SubjectMediaKinds({ value = [], onChange, unavailable }: {
  value?: ReferenceKinds; onChange?: (kinds: ReferenceKinds) => void; unavailable: ReferenceKinds;
}) {
  return <div className="model-cap-options">
    {([['image', '图片参考'], ['video', '视频参考']] as const).map(([kind, label]) =>
      <span key={kind} className="model-cap-checkbox">
        <Checkbox checked={value.includes(kind)} onChange={event => onChange?.(event.target.checked ? [...value, kind] : value.filter(item => item !== kind))}>
          {uiText(label)}
        </Checkbox>
        {value.includes(kind) && unavailable.includes(kind) && <CapabilityHint />}
      </span>)}
  </div>
}

function videoSummary(ratios: string[] | null | undefined, duration: DurationRow[]) {
  return [
    ratios?.join(' / '),
    ...duration.filter(row => row.resolution.trim()).map(row => {
      const seconds = row.kind === 'range' ? [row.minimum, row.maximum].filter(value => typeof value === 'number').join('–') : row.values?.join(' / ')
      return seconds ? uiText('{{resolution}} {{seconds}} 秒', { resolution: row.resolution, seconds }) : row.resolution
    }),
  ].filter(Boolean).join(' · ')
}

export function VideoCapabilityFields({ model, providerKey, defaults, adapter, selectedMode, onSelectMode }: MediaFieldsProps) {
  const form = Form.useFormInstance()
  const draft = Form.useWatch<Record<string, VideoModeDeclaration>>(['capability_profile', 'video_modes'], { form, preserve: true })
  const durations = Form.useWatch<Record<string, DurationRow[]>>('videoDurationRules', { form, preserve: true })
  const declaration = (mode: string) => mergedMode(draft?.[mode], defaults.video_modes?.[mode])
  const active = VIDEO_MODES.find(([mode]) => mode === selectedMode)?.[0]
    ?? VIDEO_MODES.find(([mode]) => declaration(mode).supported)?.[0] ?? VIDEO_MODES[0][0]
  const spec = declaration(active)
  const subject = declaration('subject_reference')
  const frameMode = VIDEO_MODES.filter(([mode]) => mode !== 'text_to_video' && mode !== 'subject_reference').find(([mode]) => mode === active)?.[0]
  const frameFields = ['capability_profile', 'video_modes', frameMode ?? '']
  const subjectFields = ['capability_profile', 'video_modes', 'subject_reference']
  const savedSubject = model?.capability_profile?.video_modes?.subject_reference
  const effectiveSubject = model?.effective_video_modes?.subject_reference
  const availableSubject = adapter?.video_modes?.subject_reference?.reference_kinds
  const unavailableKinds: ReferenceKinds = availableSubject
    ? (['image', 'video'] as const).filter(kind => !availableSubject.includes(kind))
    : (savedSubject?.reference_kinds ?? []).filter(kind => effectiveSubject?.reference_kinds && !effectiveSubject.reference_kinds.includes(kind))

  function check(mode: string, key: 'supported' | 'combine_subjects_and_frames' | 'audio_reference_input' | 'native_audio_output' | 'audio_switch', label: string) {
    return <CapabilityCheckbox key={mode + key} name={['capability_profile', 'video_modes', mode, key]} label={label}
      fallback={defaults.video_modes?.[mode]?.[key]} unavailable={declaration(mode)[key] === true && isUnavailable(
        adapter?.video_modes?.[mode]?.[key],
        model?.capability_profile?.video_modes?.[mode]?.[key],
        model?.effective_video_modes?.[mode]?.[key],
      )}
      onChange={checked => { if (key === 'supported' && !checked && mode === active) onSelectMode() }} />
  }

  return <div className="model-cap-media">
    <CapabilityRow label={uiText('基础生成')}>
      {check('text_to_video', 'supported', '文生视频')}
      <ModeSelector modes={VIDEO_MODES} selected={active} onChange={onSelectMode} />
    </CapabilityRow>
    <CapabilityRow label={uiText('参考模式')}>
      {VIDEO_MODES.slice(1).map(([mode, label]) => check(mode, 'supported', label))}
      {subject.supported && <details className="model-cap-reference">
        <summary className="model-cap-disclosure">{uiText('参考参数')} <DownOutlined aria-hidden="true" /></summary>
        <div className="model-cap-parameter-fields">
          <Form.Item name={[...subjectFields, 'reference_kinds']} noStyle getValueProps={value => ({
            value: value ?? defaults.video_modes?.subject_reference?.reference_kinds ?? [],
          })}>
            <SubjectMediaKinds unavailable={unavailableKinds} />
          </Form.Item>
          {check('subject_reference', 'combine_subjects_and_frames', '组合主体与帧参考')}
          <Form.Item name={[...subjectFields, 'max_references']} label={uiText('最大参考素材数')}
            getValueProps={value => ({ value: value ?? defaults.video_modes?.subject_reference?.max_references })}>
            <InputNumber min={0} precision={0} />
          </Form.Item>
        </div>
      </details>}
      {frameMode && <details className="model-cap-reference">
        <summary className="model-cap-disclosure">{uiText('帧参考参数')} <DownOutlined aria-hidden="true" /></summary>
        <div className="model-cap-parameter-fields model-cap-limits">
          <Form.Item name={[...frameFields, 'reference_kinds']} label={uiText('参考素材类型')}
            getValueProps={value => ({ value: value ?? defaults.video_modes?.[frameMode]?.reference_kinds })}>
            <Select mode="multiple" options={[{ value: 'image', label: uiText('图片') }]} />
          </Form.Item>
          <Form.Item name={[...frameFields, 'max_references']} label={uiText('最大参考素材数')}
            getValueProps={value => ({ value: value ?? defaults.video_modes?.[frameMode]?.max_references })}>
            <InputNumber min={0} precision={0} className="w-full" />
          </Form.Item>
        </div>
      </details>}
      {VIDEO_MODES.map(([mode]) => <span key={mode} hidden={mode !== active} className="model-cap-pane">
        {check(mode, 'audio_reference_input', '音频参考输入')}
      </span>)}
    </CapabilityRow>
    <OutputSpecifications summary={videoSummary(spec.ratios, durations?.[active] ?? durationRows(spec.duration_by_resolution))}>
      {VIDEO_MODES.map(([mode]) => <div key={mode} hidden={mode !== active} className="model-cap-pane">
        <Form.Item name={['capability_profile', 'video_modes', mode, 'ratios']} label={uiText('视频比例')}
          extra={unsupportedOptions(declaration(mode).ratios, adapter?.video_modes?.[mode]?.ratios) && uiText('当前接入无法使用部分已声明的选项')}
          getValueProps={value => ({ value: value ?? defaults.video_modes?.[mode]?.ratios })}>
          <Select mode="multiple" placeholder={uiText('未指定')}
            options={VIDEO_RATIOS.map(value => ({ value }))} />
        </Form.Item>
        <VideoDurationFields mode={mode} fallback={declaration(mode).duration_by_resolution} />
        {providerKey && providerKey !== 'vidu' && !Object.keys(adapter?.video_modes?.[mode]?.duration_by_resolution ?? {}).length && <p className="model-cap-note">
          {uiText('当前接入无法按分辨率应用时长规则')}
        </p>}
      </div>)}
    </OutputSpecifications>
    <CapabilityRow label={uiText('输出选项')}>
      {VIDEO_MODES.map(([mode]) => <div key={mode} hidden={mode !== active} className="model-cap-pane model-cap-options">
        {check(mode, 'native_audio_output', '视频带音轨')}
        {check(mode, 'audio_switch', '允许开关音轨')}
      </div>)}
      <MediaTaskActions providerKey={providerKey} fallback={defaults.remote_cancel} />
    </CapabilityRow>
  </div>
}

function MediaTaskActions({ providerKey, fallback }: { providerKey?: string; fallback?: boolean }) {
  return providerKey === 'vidu' && <span className="model-cap-task" role="group" aria-label={uiText('任务操作')}>
    <span className="model-cap-label">{uiText('任务操作')}</span>
    <CapabilityCheckbox name={['capability_profile', 'remote_cancel']} fallback={fallback} label={uiText('远端取消')} />
  </span>
}
