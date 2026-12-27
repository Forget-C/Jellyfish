import { Button, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanShot, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import type { ShotChange } from './ShootingPlanName'

/** 范围只取自主拍法。查看不写入，确认时单独保存选择。 */
export function ShotAlternatives({ plan, shot, main, busy, create, save }: {
  plan: PlanRead; shot: PlanShot; main: VideoPosition[]; busy: boolean
  create?: (source: VideoPosition[]) => void; save: (change: ShotChange) => Promise<boolean>
}) {
  const t = useUiText()
  const [first, setFirst] = useState(0)
  const [last, setLast] = useState(main.length - 1)
  const [preview, setPreview] = useState('')
  const takes = plan.alternatives?.filter(row => row.positions[0].shot_id === shot.id) ?? []
  const current = main.flatMap(v => {
    const id = v.position.position_id
    const chosen = takes.find(row => row.selected && row.source_ids.includes(id))
    if (!chosen) return [v]
    return chosen.source_ids[0] === id ? chosen.positions : []
  })
  const source = main.slice(first, last + 1)
  const scope = source.map(v => v.position.position_id)
  const overlaps = takes.some(row => row.source_ids.some(id => scope.includes(id))
    && (scope.length !== row.source_ids.length || scope[0] !== row.source_ids[0]))
  const index = plan.shots?.findIndex(row => row.id === shot.id) ?? -1
  const option = (v: VideoPosition, i: number) =>
    <option key={v.position.position_id} value={i}>{i + 1} · {v.start_seconds}–{v.end_seconds} {t('秒')}</option>
  return <>
    {!!takes.length && <p>{t('正式安排')} · {current.length} {t('段')} · {shot.duration} {t('秒')}</p>}
    {create && <Space wrap>
      {main.length > 1 && <>
        <label>{t('替代首段')}<select value={first} onChange={e => setFirst(Number(e.target.value))}>{main.map(option)}</select></label>
        <label>{t('替代末段')}<select value={last} onChange={e => setLast(Number(e.target.value))}>{main.map(option)}</select></label>
      </>}
      <Button disabled={busy || overlaps || !source.length} onClick={() => create(source)}>{t('新增备选拍法')}</Button>
      {(overlaps || !source.length) && <span role="alert">{t('请先整理范围，选择连续且不交叉、嵌套的片段')}</span>}
    </Space>}
    {takes.map(({ positions, selected }, n) => {
      const start = positions[0]
      const end = positions[positions.length - 1]
      const id = start.approach_id
      const before = current.find(v => v.end_seconds === start.start_seconds)?.position.end || plan.shots?.[index - 1]?.picture
      const after = current.find(v => v.start_seconds === end.end_seconds)?.position.start || plan.shots?.[index + 1]?.picture
      return <div key={id} style={{ overflowWrap: 'anywhere' }}>
        <Space wrap>
          {t(selected ? '正式采用备选' : '备选拍法')} {n + 1} · {start.start_seconds}–{end.end_seconds} {t('秒')} · {positions.length} {t('段')}
          <Button onClick={() => setPreview(id)}>{t('查看备选')}</Button>
        </Space>
        {preview === id && <>
          {positions.map(v => <p key={v.position.position_id}>{v.start_seconds}–{v.end_seconds} {t('秒')}
            {' · '}{t('位置')} {v.position.position_id} · {v.mode} · {v.ratio} · {t('生成')} {v.seconds} {t('秒')} · {
            [v.position.start, v.segment?.action, v.segment?.dialogue, v.segment?.pause, v.segment?.sound,
              v.position.end, v.position.handoff].filter(Boolean).join(' · ')}</p>)}
          <p>{t('前接')} {before || t('镜头起点')} → {start.position.start || '—'} · {t('后接')} {end.position.end || '—'} → {after || t('镜头终点')}</p>
          <p>{t('仅切换此范围的正式制作安排，保留原安排。请核对声画衔接、参考与提示词。镜数与播放时长不变。')}</p>
          <Space wrap>
            <Button disabled={busy} onClick={async () => {
              if (await save({ choose_alternative: { approach_id: id, selected: !selected } })) setPreview('')
            }}>{t(selected ? '确认恢复主拍法' : '确认采用备选')}</Button>
            <Button disabled={busy} onClick={() => setPreview('')}>{t('取消切换')}</Button>
          </Space>
        </>}
      </div>
    })}
  </>
}
