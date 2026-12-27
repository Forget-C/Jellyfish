import { Button, Space } from 'antd'
import type { SegmentNotes, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

function origins(rows: VideoPosition[]) {
  return [...new Set(rows.flatMap(r => [...(r.segment?.sources ?? []), r.position.position_id]))]
}

function combine(left: VideoPosition, right: VideoPosition, whole: boolean): VideoPosition {
  const join = (...values: (string | undefined)[]) => values.filter(Boolean).join(' → ')
  const a = left.segment
  const b = right.segment
  return {
    ...left, end_seconds: right.end_seconds,
    position: { ...left.position, purpose: whole ? 'video' : 'segment',
      end: right.position.end, handoff: right.position.handoff },
    segment: {
      sources: origins([left, right]),
      action: join(a?.action, left.position.end, left.position.handoff, b?.action),
      count: typeof a?.count === 'number' && typeof b?.count === 'number' ? a.count + b.count : null,
      dialogue: join(a?.dialogue, b?.dialogue), pause: join(a?.pause, b?.pause), sound: join(a?.sound, b?.sound),
    },
  }
}

export function SegmentEditor({ rows, index, change, busy }: {
  rows: VideoPosition[]; index: number; change: (rows: VideoPosition[]) => void; busy: boolean
}) {
  const t = useUiText()
  const row = rows[index]
  const next = rows[index + 1]
  const differentImages = JSON.stringify(row.image_inputs ?? []) !== JSON.stringify(next?.image_inputs ?? [])
  const notes = row.segment
  const position = row.position
  const replace = (n: number, ...parts: VideoPosition[]) =>
    change([...rows.slice(0, index), ...parts, ...rows.slice(index + n)])
  const edit = (values: SegmentNotes) => replace(1, { ...row, segment: { ...notes, ...values } })
  const split = () => {
    const cut = (row.start_seconds + row.end_seconds) / 2
    replace(1, {
      ...row, end_seconds: cut, segment: notes ?? {},
      position: { ...position, purpose: 'segment', end: '', handoff: '' },
    }, {
      ...row, start_seconds: cut, segment: { sources: origins([row]) },
      position: { ...position, purpose: 'segment', position_id: crypto.randomUUID(), start: '' },
    })
  }
  return <>
    <Space wrap>
      {(notes?.bridge || next?.segment?.bridge) && <span>{t('拆合涉及承接画面的片段前，请先将相应来源改为未指定')}</span>}
      <Button disabled={busy || !!notes?.bridge} onClick={split}>{t('拆分本段')}</Button>
      {next && <>
        <Button disabled={busy || differentImages || !!notes?.bridge || !!next.segment?.bridge} onClick={() => replace(2, combine(row, next, rows.length === 2))}>{t('合并下一段')}</Button>
        {t(differentImages ? '两段图片输入不同，合并前请先核对并统一' : '合并沿用前段生成配置，请核对时长与次数')}
      </>}
    </Space>
    <Space wrap>
      {index === 0 && <label>{t('本镜起始状态')}<input value={position.start ?? ''}
        onChange={e => replace(1, { ...row, position: { ...position, start: e.target.value } })} /></label>}
      {!next && <label>{t('本镜结束状态')}<input value={position.end ?? ''}
        onChange={e => replace(1, { ...row, position: { ...position, end: e.target.value } })} /></label>}
    </Space>
    {(rows.length > 1 || notes) && <>
      <p>{t('使用范围')} {row.start_seconds}–{row.end_seconds} {t('秒')} · {position.start} → {position.end}</p>
      <Space wrap>
        {([['action', '动作与运镜'], ['dialogue', '对白'], ['pause', '停顿'], ['sound', '声音起止']] as const)
          .map(([key, label]) => <label key={key}>{t(label)}<input value={notes?.[key] ?? ''}
            onChange={e => edit({ [key]: e.target.value })} /></label>)}
        <label>{t('承担次数')}<input type="number" min="0" value={notes?.count ?? ''}
          onChange={e => edit({ count: e.target.value ? Number(e.target.value) : null })} /></label>
      </Space>
      {next && <>
        <p>{t('核对形象、姿态、位置、持物、运动方向、机位、光线、声音与动作进度')}</p>
        <Space wrap>
          <label>{t('共享动作接点')}<input value={position.end} onChange={e => replace(2,
            { ...row, position: { ...position, end: e.target.value } },
            { ...next, position: { ...next.position, start: e.target.value } })} /></label>
          <label>{t('承接方式')}<input value={position.handoff} onChange={e =>
            replace(1, { ...row, position: { ...position, handoff: e.target.value } })} /></label>
        </Space>
        {position.end !== next.position.start && <p role="alert">{t('前后状态不一致')} · {next.position.start}</p>}
      </>}
    </>}
  </>
}
