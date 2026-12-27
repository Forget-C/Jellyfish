import { SegmentEditor } from './SegmentEditor'
import { Button, Space } from 'antd'
import { useState } from 'react'
import type { CanvasModelCapability, PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { useCanvasModelDetails } from '../../generationCanvas/useCanvasModelDetails'
import { videoOutputChoices } from '../../generationCanvas/videoCardOptions'
import { VIDEO_MODES } from '../../models/MediaCapabilityFields'
import type { ShotChange } from './ShootingPlanName'

function options(cap: CanvasModelCapability, mode: VideoPosition['mode']) {
  const rule = cap.video_modes?.[mode]
  const references: VideoPosition['references'] = mode === 'text_to_video' ? [] :
    mode === 'first_last_frames' ? ['image', 'image'] :
      mode === 'reference_videos' || mode === 'edit_video' ? ['video'] : ['image']
  return { mode, references, audio: null, ratio: (rule?.ratios ?? cap.ratios)?.[0] ?? '',
    resolution: Object.keys(rule?.duration_by_resolution ?? {})[0] ?? cap.video_default_outputs?.[mode]?.resolution ?? null }
}

// 回执按字段严格核对，提前补齐服务端片段默认值并去掉首尾空白。
function forSave(row: VideoPosition): VideoPosition {
  const s = row.segment
  if (!s) return row
  return { ...row, segment: {
    action: s.action?.trim() ?? '', count: s.count ?? null, dialogue: s.dialogue?.trim() ?? '',
    pause: s.pause?.trim() ?? '', sound: s.sound?.trim() ?? '', sources: s.sources ?? [],
  } }
}

/** 只保存预期输入种类与时长。模型条件仍由服务端在保存时重新核对。 */
export function ShotVideo({ plan, shot, busy, active, blocked, toggle, save }: {
  plan: PlanRead; shot: PlanShot; busy: boolean; active: boolean; blocked: boolean
  toggle: (open: boolean) => void; save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const { read, details } = useCanvasModelDetails(true)
  const [rows, setRows] = useState<VideoPosition[]>([])
  const saved = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
  const scene = plan.structured_script.scenes.find(s => s.items.some(item => shot.item_ids.includes(item.id)))
  const model = scene && plan.video_models?.[scene.id]
  const detail = model ? details.get(model) : undefined
  const cap = detail?.option?.capability
  const modes = VIDEO_MODES.filter(([key]) => cap?.video_modes?.[key]?.supported)
  const open = async (id: string) => {
    toggle(true)
    setRows([])
    const capability = (await read(id))?.capability
    const mode = VIDEO_MODES.find(([key]) => capability?.video_modes?.[key]?.supported)?.[0]
    if (!capability || !mode) return
    setRows(saved.length ? saved.map(row => row.model_id === id ? row : { ...row, model_id: id, ...options(capability, mode) })
      : [{ shot_id: shot.id, approach_id: shot.id, model_id: id, ...options(capability, mode),
        start_seconds: 0, end_seconds: shot.duration, seconds: Math.ceil(shot.duration),
        position: { position_id: crypto.randomUUID(), purpose: 'video', start: '', end: '', handoff: '', intent: shot.intent } }])
  }
  return <>
    {saved.map(row => <p key={row.position.position_id}>
      {t(row.position.purpose === 'video' ? '整镜视频' : '制作片段')} · {row.start_seconds}–{row.end_seconds} {t('秒')}
      {' · '}{row.seconds} {t('秒')} · {row.ratio} · {row.resolution ?? t('分辨率未知')} · {t('费用未知')}
      {' · '}{row.model_id} · {t(VIDEO_MODES.find(([mode]) => mode === row.mode)?.[1] ?? '')}
      {' · '}{typeof row.audio !== 'boolean' ? t('声音未指定') : t(row.audio ? '有声' : '静音')}
      {row.segment && <span style={{ display: 'block', overflowWrap: 'anywhere' }}>
        {t('位置')} {row.position.position_id} · {t('来源位置')} {row.segment.sources?.join(' / ') || '—'}
        <br />{[row.position.start, row.segment.action, row.segment.dialogue, row.segment.pause, row.segment.sound,
          row.position.end, row.position.handoff].filter(Boolean).join(' · ')}
        {' · '}{t('承担次数')} {row.segment.count ?? t('未知')}
      </span>}
      {row.model_id !== model && <strong>{t('模型已变更，请重新核对')}</strong>}
    </p>)}
    {model && !blocked && <Button disabled={busy} onClick={() => void open(model)}>{t('直配视频')}</Button>}
    {active && <fieldset disabled={busy}>
      <legend>{t('主拍法')} · {shot.technique} · {t('费用未知')} · {t('提示词限制未知')}</legend>
      {!detail ? t('加载中') : !cap || !modes.length ? t('缺少可规划的视频能力') : rows.map((row, i) => {
        const rule = cap.video_modes?.[row.mode]
        const update = (values: Partial<VideoPosition>) => setRows(rows.map(entry => entry === row ? { ...entry, ...values } : entry))
        const choices = videoOutputChoices(row, cap, row.mode)
        return <div key={row.position.position_id}>
          <Space wrap>
            <label>{t('视频模式')}<select value={row.mode} onChange={e => update(options(cap, e.target.value as VideoPosition['mode']))}>
              {modes.map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
            </select></label>
            <label>{t('画幅')}<select value={row.ratio} onChange={e => update({ ratio: e.target.value })}>
              {(rule?.ratios ?? cap.ratios)?.map(ratio => <option key={ratio}>{ratio}</option>)}
            </select></label>
            {choices.resolutions.length ? <label>{t('分辨率')}<select value={row.resolution ?? ''} onChange={e => update({ resolution: e.target.value })}>
              {choices.resolutions.map(value => <option key={value}>{value}</option>)}
            </select></label> : row.resolution ?? t('分辨率未知')}
            <label>{t('生成秒数')}<input type="number" min={1} value={row.seconds || ''} onChange={e => update({ seconds: Number(e.target.value) })} /></label>
            {Array.isArray(choices.duration) ? choices.duration.join(' / ') : [choices.min, choices.max].join('–')} {t('秒')}
            {rule?.audio_switch ? <label>{t('声音')}<select value={String(row.audio)} onChange={e => update({ audio: e.target.value === 'null' ? null : e.target.value === 'true' })}>
              <option value="null">{t('未指定')}</option><option value="true">{t('有声')}</option><option value="false">{t('静音')}</option>
            </select></label> : t(cap.audio_switch?.declaration === 'unknown' ? '声音开关未知' : '声音开关不可用')}
            {!!row.references?.length && <span>{t('预期参考')} · {row.references.join(' + ')}</span>}
            {row.start_seconds}–{row.end_seconds} {t('秒')}
            {i > 0 && <label>{t('接点秒数')}<input type="number" step="any" value={row.start_seconds}
              onChange={e => setRows(rows.map((part, n) => n === i ? { ...part, start_seconds: Number(e.target.value) }
                : n === i - 1 ? { ...part, end_seconds: Number(e.target.value) } : part))} /></label>}
          </Space>
          <SegmentEditor rows={rows} index={i} busy={busy} change={parts =>
            setRows(parts.map(part => part.segment ? part : { ...part, segment: {} }))} />
          {choices.secondsIssue && <p role="alert">{t(choices.secondsIssue)}</p>}
        </div>
      })}
      <Space wrap>
        <Button disabled={busy || !rows.length} onClick={async () => { if (await save({ plan_video: rows.map(forSave) })) toggle(false) }}>{t('保存视频安排')}</Button>
        <Button disabled={busy} onClick={() => toggle(false)}>{t('取消')}</Button>
      </Space>
    </fieldset>}
  </>
}
