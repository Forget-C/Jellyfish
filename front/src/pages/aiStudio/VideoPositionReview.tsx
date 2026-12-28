import type { VideoPosition } from '../../services/generated'
import { useUiText } from '../../uiText'
import { VIDEO_MODES } from './models/MediaCapabilityFields'

export function DurationReview({ rows, expected }: { rows: VideoPosition[]; expected: number }) {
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

export function SegmentDuration({ row }: { row: VideoPosition }) {
  const t = useUiText()
  const used = row.end_seconds - row.start_seconds
  if (used <= 0 || row.seconds < used) return null
  return <span>{t('使用')} {Number(used.toFixed(6))} {t('秒')} · {t('生成')} {row.seconds} {t('秒')}
    {' · '}{t('余量')} {Number((row.seconds - used).toFixed(6))} {t('秒')}</span>
}

export function VideoPositionReview({ row }: { row: VideoPosition }) {
  const t = useUiText()
  return <>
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
  </>
}
