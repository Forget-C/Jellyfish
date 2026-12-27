import { buildFileDownloadUrl } from '../../assets/utils'
import { VideoImages, imageIssue } from './VideoImages'
import { VideoPrompt } from './VideoPrompt'
import { ShotAlternatives } from './ShotAlternatives'
import { SegmentEditor } from './SegmentEditor'
import { VideoModelPicker } from '../../directing/StoryboardVideoModel'
import { Button, Modal, Space } from 'antd'
import { useState } from 'react'
import type { CanvasModelCapability, PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { useCanvasModelDetails } from '../../generationCanvas/useCanvasModelDetails'
import { videoOutputChoices } from '../../generationCanvas/videoCardOptions'
import { VIDEO_MODES } from '../../models/MediaCapabilityFields'
import type { ShotChange } from './ShootingPlanName'

function CheckImage({ file }: { file: string }) {
  const t = useUiText()
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  return <>
    {file} · <Button size="small" loading={state === 'loading'} onClick={() => setState(state === 'ready' ? 'idle' : 'loading')}>{t('核对原件')}</Button>
    {state === 'error' && <strong>{t('暂不可读，请重试或重新选择来源')}</strong>}
    {(state === 'loading' || state === 'ready') && <img alt={t('承接原件')} style={{ maxWidth: '100%', maxHeight: 140 }}
      src={buildFileDownloadUrl(file)} onLoad={() => setState('ready')} onError={() => setState('error')} />}
  </>
}

function options(cap: CanvasModelCapability, mode: VideoPosition['mode'], images = 0) {
  const rule = cap.video_modes?.[mode]
  let references: VideoPosition['references'] = mode === 'text_to_video' ? [] :
    mode === 'first_last_frames' ? ['image', 'image'] :
      mode === 'reference_videos' || mode === 'edit_video' ? ['video'] : ['image']
  if (images) {
    references = [...references.filter(k => k !== 'image'), ...Array<'image'>(images).fill('image')]
  }
  return { mode, references, audio: null, ratio: (rule?.ratios ?? cap.ratios)?.[0] ?? '',
    resolution: Object.keys(rule?.duration_by_resolution ?? {})[0] ?? cap.video_default_outputs?.[mode]?.resolution ?? null }
}

// 固定已选的接点和模式，在声明范围内先找准确时长，否则只增加必要余量。
function matchSeconds(row: VideoPosition, cap: CanvasModelCapability) {
  const { duration, min, max, needsResolution } = videoOutputChoices(row, cap, row.mode)
  if (needsResolution || (!duration && (min === undefined || max === undefined)) || row.end_seconds <= row.start_seconds) return null
  const low = Math.max(1, min ?? 1, Math.ceil(row.end_seconds - row.start_seconds))
  const high = Math.min(600, max ?? 600)
  const seconds = Array.isArray(duration) ? Math.min(...duration.filter(n => n >= low)) : low
  return seconds <= high ? { ...row, seconds } : null
}

function DurationReview({ rows, expected }: { rows: VideoPosition[]; expected: number }) {
  const t = useUiText()
  if (!rows.length) return null
  const generated = rows.reduce((sum, row) => sum + row.seconds, 0)
  const used = Number((rows[rows.length - 1].end_seconds - rows[0].start_seconds).toFixed(6))
  const margin = Number((generated - used).toFixed(6))
  // 规划只允许相邻使用区间共用端点，不把额外生成的尾部算作剪辑重叠。
  if (rows.some((row, i) => row.start_seconds !== (rows[i - 1]?.end_seconds ?? rows[0].start_seconds)
    || row.end_seconds <= row.start_seconds || row.end_seconds > row.start_seconds + row.seconds)) {
    return <p role="alert">{t('请核对使用范围，生成时长须覆盖每段表演')}</p>
  }
  return <p>
    {t('预计播放')} {expected} {t('秒')} · {t('计划使用')} {used} {t('秒')}
    {' · '}{t('计划生成')} {generated} {t('秒')} · {t('制作余量')} {margin} {t('秒')}
    {' · '}{t('使用范围重叠 0 秒')} · {t('素材实际时长未知')} · {t('费用未知')}
    {margin > 0 && <strong style={{ display: 'block' }}>
      {t('余量仅保持使用终点状态，不增加动作或提前演下一段。请核对额外费用、后期裁剪与节奏影响，尚未执行裁剪。')}
    </strong>}
  </p>
}

function SegmentDuration({ row }: { row: VideoPosition }) {
  const t = useUiText()
  const used = row.end_seconds - row.start_seconds
  if (used <= 0 || row.seconds < used) return null
  return <span>{t('使用')} {Number(used.toFixed(6))} {t('秒')} · {t('生成')} {row.seconds} {t('秒')}
    {' · '}{t('余量')} {Number((row.seconds - used).toFixed(6))} {t('秒')}</span>
}

// 回执按字段严格核对，提前补齐服务端片段默认值并去掉首尾空白。
function forSave(row: VideoPosition): VideoPosition {
  if (row.image_inputs) row = { ...row, image_inputs: row.image_inputs.map(i => ({ ...i, treatment: i.treatment.trim() })) }
  const s = row.segment
  if (!s) return row
  return { ...row, segment: {
    ...(s.bridge && { bridge: s.bridge }),
    action: s.action?.trim() ?? '', count: s.count ?? null, dialogue: s.dialogue?.trim() ?? '',
    pause: s.pause?.trim() ?? '', sound: s.sound?.trim() ?? '', sources: s.sources ?? [],
  } }
}

/** 保留预期输入种类、已指定图片与时长。模型条件仍由服务端在保存时重新核对。 */
export function ShotVideo({ plan, shot, busy, active, blocked, toggle, save }: {
  plan: PlanRead; shot: PlanShot; busy: boolean; active: boolean; blocked: boolean
  toggle: (open: boolean) => void; save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const { read, details } = useCanvasModelDetails(true)
  const [rows, setRows] = useState<VideoPosition[]>([])
  const [sourceIds, setSourceIds] = useState<string[]>()
  const saved = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
  const scene = plan.structured_script.scenes.find(s => s.items.some(item => shot.item_ids.includes(item.id)))
  const model = scene && plan.video_models?.[scene.id]
  const stills = plan.still_positions?.filter(item => item.shot_id === shot.id && item.position.purpose !== 'external') ?? []
  const followStill = (id: string) => {
    const source = stills.find(item => item.position.position_id === id)
    return <>{t('动态跟随替代画面')} · {id} · {!source ? t('请核对图片来源') :
      source.file_id ? <CheckImage key={source.file_id} file={source.file_id} /> : t('等待图片')}</>
  }
  const images = [...new Set(plan.still_positions?.flatMap(item =>
    item.shot_id === shot.id && item.file_id ? [item.file_id] : []))]
  const [picking, setPicking] = useState<VideoPosition>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const matched = rows.flatMap(row => {
    const cap = details.get(row.model_id)?.option?.capability
    return cap ? matchSeconds(row, cap) ?? [] : []
  })
  const changeModel = async (id: string, target?: VideoPosition) => {
    setLoading(true)
    const capability = (await read(id))?.capability
    setLoading(false)
    setFailed(!capability)
    if (!capability) return
    setRows(current => current.map(row => !target || row === target ? { ...row, model_id: id } : row))
    setPicking(undefined)
  }
  const open = async (id: string, source?: VideoPosition[]) => {
    setSourceIds(source?.map(v => v.position.position_id))
    toggle(true)
    setRows([])
    setFailed(false)
    const approach = crypto.randomUUID()
    const initial = source ? source.map((v): VideoPosition => ({
      ...v, approach_id: approach, segment: { ...v.segment, bridge: undefined, sources: [v.position.position_id] },
      position: { ...v.position, position_id: crypto.randomUUID(), purpose: source.length === 1 ? 'video' : 'segment' },
    })) : saved
    setLoading(true)
    await Promise.all([...new Set([id, ...initial.map(v => v.model_id)])].map(key => read(key)))
    setLoading(false)
    if (initial.length) {
      setRows(initial)
      return
    }
    const capability = details.get(id)?.option?.capability
    const mode = VIDEO_MODES.find(([key]) => capability?.video_modes?.[key]?.supported)?.[0]
    if (!capability || !mode) return
    setRows([{ shot_id: shot.id, approach_id: shot.id, model_id: id, ...options(capability, mode),
        start_seconds: 0, end_seconds: shot.duration, seconds: Math.ceil(shot.duration),
        position: { position_id: crypto.randomUUID(), purpose: 'video', start: '', end: '', handoff: '', intent: shot.intent } }])
  }
  return <>
    {!active && plan.alternatives?.some(v => v.positions[0].shot_id === shot.id) && <strong>{t('主拍法')}</strong>}
    <DurationReview rows={active ? rows : saved} expected={shot.duration} />
    {!active && saved.map(row => <p key={row.position.position_id}>
      {t(row.position.purpose === 'video' ? '整镜视频' : '制作片段')} · {row.start_seconds}–{row.end_seconds} {t('秒')}
      {' · '}<SegmentDuration row={row} /> · {row.ratio} · {row.resolution ?? t('分辨率未知')} · {t('费用未知')}
      {' · '}{row.model_id} · {t(VIDEO_MODES.find(([mode]) => mode === row.mode)?.[1] ?? '')}
      {' · '}{typeof row.audio !== 'boolean' ? t('声音未指定') : t(row.audio ? '有声' : '静音')}
      {row.segment && <span style={{ display: 'block', overflowWrap: 'anywhere' }}>
        {t('位置')} {row.position.position_id} · {t('来源位置')} {row.segment.sources?.join(' / ') || '—'}
        <br />{[row.position.start, row.segment.action, row.segment.dialogue, row.segment.pause, row.segment.sound,
          row.position.end, row.position.handoff].filter(Boolean).join(' · ')}
        {' · '}{t('承担次数')} {row.segment.count ?? t('未知')}
      </span>}
      {row.position.purpose === 'segment' && row !== saved[saved.length - 1] && <span style={{ display: 'block', overflowWrap: 'anywhere' }}>
        {t('计划使用终点')} {row.end_seconds} {t('秒')} · {row.position.end} · {t('文件末帧待核对')}
        {row.segment?.bridge && <>
          <br />{'still_id' in row.segment.bridge ? followStill(row.segment.bridge.still_id) :
            !('position_id' in row.segment.bridge || 'file_id' in row.segment.bridge) ? t('等待人工选帧') :
            'position_id' in row.segment.bridge ? <>{t('动态取文件末帧，等待前段输出')} · {row.segment.bridge.position_id}</> :
            <>{t('固定替代画面')} · <CheckImage key={row.segment.bridge.file_id} file={row.segment.bridge.file_id} />
              {!images.includes(row.segment.bridge.file_id) && t('请核对图片来源')}</>}
          <br />{t('起始图与结束图是制作安排，首帧与尾帧是输入用途。未批准后段首帧输入')}
        </>}
      </span>}
      {!model && <strong>{t('仅保留设计，视频安排暂不使用')}</strong>}
    </p>)}
    {!active && saved.map((row, index) => <VideoPrompt previous={saved[index - 1]} key={row.position.position_id} row={row} model={model}
      plan={plan} shot={shot} busy={busy || blocked} save={save} />)}
    {model && !blocked && <Button disabled={busy} onClick={() => void open(model)}>{t('直配视频')}</Button>}
    {!active && saved.length > 0 && <ShotAlternatives plan={plan} shot={shot} main={saved} save={save}
      busy={busy || blocked} create={model && !blocked ? source => void open(model, source) : undefined} />}
    {active && <fieldset disabled={busy}>
      <legend>{t(sourceIds ? '备选拍法' : '主拍法')} · {shot.technique} · {t('费用未知')} · {t('提示词限制未知')}</legend>
      {loading && t('加载中')}
      {failed && <p role="alert">{t('无法核实模型能力，已保留选择')}</p>}
      {!loading && !rows.length && t('缺少可规划的视频能力')}
      {model && rows.some(row => row.model_id !== model) &&
        <Button disabled={busy || loading} onClick={() => void changeModel(model)}>{t('统一为场次模型')}</Button>}
      <Modal open={!!picking} title={t('更换本段模型')} onCancel={() => setPicking(undefined)} footer={null} destroyOnHidden closable={!loading} maskClosable={!loading} keyboard={!loading}>
        {failed && <p role="alert">{t('无法核实模型能力，已保留选择')}</p>}
        <VideoModelPicker model={picking?.model_id ?? null} single required planningOnly saving={busy || loading}
          onChange={id => { if (id && picking) void changeModel(id, picking) }} />
      </Modal>
      {rows.map((row, i) => {
        const detail = details.get(row.model_id)
        const cap = detail?.option?.capability
        const picker = <p>
          {t('位置')} {row.position.position_id} · {row.model_id}
          {rows.length > 1 && <Button disabled={busy || loading}
            onKeyDown={event => {
              // 弹窗入场时焦点仍在触发按钮，避免 Escape 关闭整个方案。
              if (picking && event.key === 'Escape') {
                event.stopPropagation()
                if (!loading) setPicking(undefined)
              }
            }}
            onClick={() => { setFailed(false); setPicking(row) }}>{t('更换本段模型')}</Button>}
          {i > 0 && rows[i - 1].model_id !== row.model_id && <strong>{t('混用模型可能改变画风和光线，请核对接点姿态与声音承接')}</strong>}
        </p>
        if (!cap) return <div key={row.position.position_id}>{picker}
          <span role="alert">{t(detail?.failed ? '能力读取失败，已保留选择' : '缺少可规划的视频能力，可换模或仅保留设计')}</span>
        </div>
        const modes = VIDEO_MODES.filter(([key]) => cap.video_modes?.[key]?.supported)
        const rule = cap.video_modes?.[row.mode]
        const bridge = row.segment?.bridge
        const update = (values: Partial<VideoPosition>) => setRows(rows.map(entry => entry === row ? { ...entry, ...values } : entry))
        const choices = videoOutputChoices(row, cap, row.mode)
        return <div key={row.position.position_id}>
          {picker}
          <Space wrap>
            <label>{t('视频模式')}<select value={row.mode} onChange={e => update(options(cap, e.target.value as VideoPosition['mode'], row.image_inputs?.length))}>
              {!rule?.supported && <option disabled value={row.mode}>{row.mode} · {t('请复核模式和参考输入')}</option>}
              {modes.map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
            </select></label>
            <label>{t('画幅')}<select value={row.ratio} onChange={e => update({ ratio: e.target.value })}>
              {!(rule?.ratios ?? cap.ratios)?.includes(row.ratio) && <option disabled value={row.ratio}>{row.ratio} · {t('请复核构图')}</option>}
              {(rule?.ratios ?? cap.ratios)?.map(ratio => <option key={ratio}>{ratio}</option>)}
            </select></label>
            {choices.resolutions.length ? <label>{t('分辨率')}<select value={row.resolution ?? ''} onChange={e => update({ resolution: e.target.value })}>
              {!choices.resolutions.includes(row.resolution ?? '') && <option disabled value={row.resolution ?? ''}>{row.resolution} · {t('请复核分辨率')}</option>}
              {choices.resolutions.map(value => <option key={value}>{value}</option>)}
            </select></label> : row.resolution ?? t('分辨率未知')}
            <label>{t('生成秒数')}<input type="number" min={1} value={row.seconds || ''} onChange={e => update({ seconds: Number(e.target.value) })} /></label>
            {Array.isArray(choices.duration) ? choices.duration.join(' / ') : [choices.min, choices.max].join('–')} {t('秒')}
            {rule?.audio_switch ? <label>{t('声音')}<select value={String(row.audio)} onChange={e => update({ audio: e.target.value === 'null' ? null : e.target.value === 'true' })}>
              <option value="null">{t('未指定')}</option><option value="true">{t('有声')}</option><option value="false">{t('静音')}</option>
            </select></label> : t(cap.audio_switch?.declaration === 'unknown' ? '声音开关未知' : '声音开关不可用')}
            {!rule?.audio_switch && typeof row.audio === 'boolean' &&
              <Button onClick={() => update({ audio: null })}>{t('取消声音指定并复核声画承接')}</Button>}
            {!!row.references?.length && <span>{t('预期参考')} · {row.references.join(' + ')}</span>}
            {row.start_seconds}–{row.end_seconds} {t('秒')}
            {i > 0 && <label>{t('接点秒数')}<input type="number" step="any" value={row.start_seconds}
              onChange={e => setRows(rows.map((part, n) => n === i ? { ...part, start_seconds: Number(e.target.value) }
                : n === i - 1 ? { ...part, end_seconds: Number(e.target.value) } : part))} /></label>}
          </Space>
          <VideoImages shot={shot} row={row} cap={cap} change={images => update({
            image_inputs: images.length ? images : undefined,
            references: images.length ? [...(row.references ?? []).filter(k => k !== 'image'), ...images.map(() => 'image' as const)]
              : options(cap, row.mode).references,
          })} />
          <p><SegmentDuration row={row} /></p>
          <SegmentEditor rows={rows} index={i} busy={busy} change={parts =>
            setRows(parts.map(part => part.segment ? part : { ...part, segment: {} }))} />
          {i < rows.length - 1 && <label>{t('承接画面来源')}
            <select style={{ maxWidth: '100%' }} value={bridge && 'still_id' in bridge ? 'still:' + bridge.still_id :
              bridge && 'file_id' in bridge ? 'image:' + bridge.file_id : bridge?.kind ?? ''}
              onChange={e => {
                const value = e.target.value
                update({ segment: { ...row.segment, bridge: !value ? undefined :
                  value === 'manual' ? { kind: 'manual' } :
                  value === 'last_frame' ? { kind: 'last_frame', position_id: row.position.position_id } :
                  value.startsWith('still:') ? { kind: 'follow_still', still_id: value.slice(6) } :
                  { kind: 'alternative', file_id: value.slice(6) } } })
              }}>
              <option value="">{t('未指定')}</option>
              <option value="manual">{t('等待人工选帧')}</option>
              <option value="last_frame">{t('动态取本段输出的文件末帧')}</option>
              {bridge && 'file_id' in bridge && !images.includes(bridge.file_id) &&
                <option disabled value={'image:' + bridge.file_id}>{t('请核对图片来源')}</option>}
              {stills.map(({ position }) => <option key={position.position_id} value={'still:' + position.position_id}>
                {t('动态跟随替代画面')} · {position.intent} · {position.position_id}
              </option>)}
              {images.map(id => <option key={id} value={'image:' + id}>{t('替代画面')} · {id}</option>)}
            </select>
            {t('替代画面可从本镜图片制作位置选取，仅作承接依据')}
          </label>}
          {choices.secondsIssue && <p role="alert">{t(choices.secondsIssue)}</p>}
        </div>
      })}
      <Space wrap>
        {!!rows.length && (matched.length === rows.length
          ? <Button disabled={busy} onClick={() => setRows(matched)}>{t('按使用范围匹配生成时长')}</Button>
          : <span>{t('当前时长无法匹配，请核对接点、分段或模型')}</span>)}
        <Button disabled={busy || loading || !rows.length || rows.some(row => {
          const cap = details.get(row.model_id)?.option?.capability
          return !cap || imageIssue(shot, row, cap)
        })} onClick={async () => {
          const positions = rows.map(forSave)
          if (await save(sourceIds ? { plan_alternative: { source_ids: sourceIds, positions } } : { plan_video: positions })) toggle(false)
        }}>{t(sourceIds ? '保存备选拍法' : '保存视频安排')}</Button>
        <Button disabled={busy} onClick={() => toggle(false)}>{t('取消')}</Button>
      </Space>
    </fieldset>}
  </>
}
