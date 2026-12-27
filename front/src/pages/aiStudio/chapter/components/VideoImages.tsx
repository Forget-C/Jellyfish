import { Button, Space } from 'antd'
import type { CanvasModelCapability, PlanShot, VideoImageInput, VideoImageSource, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export const videoImageLabels = { reference: '普通参考', subject: '主体', start_frame: '首帧', end_frame: '尾帧', key_frame: '关键帧' }

function candidates(shot: PlanShot, row: VideoPosition) {
  return (shot.staging?.players ?? []).flatMap(player => [player, ...(player.spans ?? [])].flatMap(item => {
    if ('id' in item && (item.end_seconds <= row.start_seconds || item.start_seconds >= row.end_seconds)) return []
    const image = item.reference
    if (!image || typeof image !== 'object') return []
    const source: VideoImageSource = { participant_id: player.participant_id, ...('id' in item ? { span_id: item.id } : {}) }
    return [{ image, source, label: [player.alias || player.participant_id, 'id' in item && item.action, image.purpose].filter(Boolean).join(' · ') }]
  }))
}

function same(a: VideoImageSource, b: VideoImageSource) {
  return a.participant_id === b.participant_id && a.span_id === b.span_id
}

function expected(mode: VideoPosition['mode'], index: number): VideoImageInput['role'] {
  if (mode === 'first_frame' || mode === 'first_last_frames') return index ? 'end_frame' : 'start_frame'
  if (mode === 'key_frames') return 'key_frame'
  return mode === 'subject_reference' ? 'subject' : 'reference'
}

export function imageIssue(shot: PlanShot, row: VideoPosition, cap: CanvasModelCapability) {
  const inputs = row.image_inputs
  if (!inputs?.length) return ''
  const options = candidates(shot, row)
  const rule = cap.video_modes?.[row.mode]
  if (inputs.some(i => i.role === 'subject') && inputs.some(i => ['start_frame', 'end_frame'].includes(i.role)))
    return '主体与首尾帧互斥，请调整用途或换模式'
  if (!rule?.supported || row.mode === 'text_to_video' || (rule.reference_kinds && !rule.reference_kinds.includes('image')))
    return '当前模式不支持图片，请换模式或移除输入'
  if (typeof rule.max_references === 'number' && (row.references?.length ?? 0) > rule.max_references) return '参考数量超出上限，请调整或换模式'
  if (row.mode === 'first_last_frames' && inputs.length !== 2) return '请按顺序指定首帧和尾帧'
  if (inputs.some((input, i) => input.role !== expected(row.mode, i))) return '请按当前模式调整用途或换模式'
  if (inputs.some(input => !input.treatment.trim())) return '请填写图片处理'
  if (inputs.some(input => input.sources.some(source => !options.some(o =>
    o.image.file_id === input.file_id && same(o.source, source))))) return '原件或参与位置已变化，请重新指定'
  return ''
}

export function VideoImages({ shot, row, cap, change }: {
  shot: PlanShot; row: VideoPosition; cap: CanvasModelCapability; change: (images: VideoImageInput[]) => void
}) {
  const t = useUiText()
  const options = candidates(shot, row)
  const inputs = row.image_inputs ?? []
  if (!options.length && !inputs.length) return null
  const issue = imageIssue(shot, row, cap)
  const limit = cap.video_modes?.[row.mode]?.max_references
  return <fieldset style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <legend>{t('图片输入')} · {inputs.length} / {limit ?? t('上限未知')}</legend>
    {options.map(({ image, label, source }, i) => <div key={i}>
      {label} · {image.file_id}
      <Button onClick={() => change([...inputs, { file_id: image.file_id, sources: [source],
        treatment: '原图', role: expected(row.mode, inputs.length) }])}>{t('添加图片输入')}</Button>
    </div>)}
    {inputs.map((input, index) => {
      const edit = (patch: Partial<VideoImageInput>) => change(inputs.map(i => i === input ? { ...i, ...patch } : i))
      const purpose = options.find(o => same(o.source, input.sources[0]))?.image.purpose
      return <div key={index}>
        {index + 1} · {input.file_id} · {input.sources.map(s => [s.participant_id, s.span_id].filter(Boolean).join('/')).join('、')}
        <Space wrap>
          <label>{t('输入用途')}<select value={input.role} onChange={e => edit({ role: e.target.value as VideoImageInput['role'] })}>
            {Object.entries(videoImageLabels).map(([key, value]) => <option key={key} value={key}>{t(value)}</option>)}
          </select></label>
          <label>{t('图片处理')}<input maxLength={500} value={input.treatment} onChange={e => edit({ treatment: e.target.value })} /></label>
          {options.filter(o => o.image.file_id === input.file_id && o.image.purpose === purpose).map(({ source, label }, i) => {
            const selected = input.sources.some(s => same(s, source))
            return <label key={i}><input type="checkbox" checked={selected} disabled={selected && input.sources.length === 1}
              onChange={() => edit({ sources: selected ? input.sources.filter(s => !same(s, source)) : [...input.sources, source] })} />
              {t('共用此输入')} · {label}</label>
          })}
          {index > 0 && <Button onClick={() => {
            const reordered = [...inputs]
            reordered.splice(index, 1)
            reordered.splice(index - 1, 0, input)
            change(reordered)
          }}>{t('上移')}</Button>}
          <Button onClick={() => change(inputs.filter(i => i !== input))}>{t('移除输入')}</Button>
          {input.role !== expected(row.mode, index) && <strong>{t('当前模式需要')} · {t(videoImageLabels[expected(row.mode, index)])}</strong>}
        </Space>
      </div>
    })}
    {issue && <p role="alert">{t(issue)}</p>}
  </fieldset>
}
