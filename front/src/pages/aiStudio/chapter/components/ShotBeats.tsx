import { Button, Input, Space } from 'antd'
import type { DialogueBeat, PlanRead, PlanShot, ShotBeat, ShotTiming } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = { picture: '画内动作', offscreen: '镜外动作', black: '黑场', pause: '停顿', voiceover: '画外音', sound: '纯声音' }
const kinds = Object.keys(labels) as ShotBeat['kind'][]

/** 方案和画布分别传入当前计算结果和交付时固定的结果。 */
export function ShotTimingReview({ beats = [], timing }: { beats?: PlanShot['beats']; timing?: ShotTiming | null }) {
  const t = useUiText()
  return timing && <>
    <p>{t('声画估时')} · {timing.estimated} {t('秒')}</p>
    {beats.map((beat, i) => <div key={i}>
      {'item_id' in beat ? t('对白') + ' ' + beat.first + '–' + beat.last : t(labels[beat.kind])}
      {' · '}{beat.start} {t('秒')} · {t('持续秒数')} {beat.seconds}
    </div>)}
    {timing.lines?.map((line, i) => <p key={i} style={{ whiteSpace: 'pre-wrap' }}>{line}</p>)}
    {timing.issues?.map((issue, i) => <strong role="alert" key={i}>{t(issue)}</strong>)}
  </>
}

/** 每个时段以本镜开头为零。逐字内容从正式剧本取，不能另填替换文本。 */
export function ShotBeats({ plan, shot, change }: {
  plan: PlanRead
  shot: PlanShot
  change?: (beats: (ShotBeat | DialogueBeat)[]) => void
}) {
  const t = useUiText()
  const beats = shot.beats ?? []
  if (!change) return <ShotTimingReview beats={beats} timing={plan.shot_timing?.[shot.id]} />
  const lines = plan.structured_script.scenes.flatMap(scene => scene.items)
    .filter(item => item.kind === 'dialogue' && shot.item_ids.includes(item.id))
  const replace = (index: number, next: ShotBeat | DialogueBeat) => change(beats.map((b, i) => i === index ? next : b))
  return <>
    <Space wrap>
      {lines.map(line => <Button key={line.id} onClick={() => change([...beats, {
        kind: 'dialogue', start: 0, seconds: shot.duration || 1, item_id: line.id, first: 1, last: Array.from(line.text).length,
      }])}>{t('安排对白')}{lines.length > 1 && ' · ' + line.text.slice(0, 10)}</Button>)}
      <Button onClick={() => change([...beats, { kind: 'picture', start: 0, seconds: 1 }])}>{t('添加声画时段')}</Button>
    </Space>
    {beats.map((beat, i) => <fieldset key={i} style={{ minWidth: 0 }}>
      <legend>{t('声画时段')} {i + 1}</legend>
      {'item_id' in beat ? <>
        <p>{Array.from(lines.find(line => line.id === beat.item_id)?.text ?? '').slice(beat.first - 1, beat.last).join('')}</p>
        <label>{t('首字')}<Input type="number" min={1} value={beat.first || ''}
          onChange={e => replace(i, { ...beat, first: Number(e.target.value) })} /></label>
        <label>{t('末字')}<Input type="number" min={1} value={beat.last || ''}
          onChange={e => replace(i, { ...beat, last: Number(e.target.value) })} /></label>
      </> : <label>{t('时段类型')}
        <select value={beat.kind} onChange={e => replace(i, { ...beat, kind: e.target.value as ShotBeat['kind'] })}>
          {kinds.map(kind => <option key={kind} value={kind}>{t(labels[kind])}</option>)}
        </select>
      </label>}
      <label>{t('起始秒数')}<Input type="number" min={0} step="any" value={beat.start}
        onChange={e => replace(i, { ...beat, start: Number(e.target.value) })} /></label>
      <label>{t('持续秒数')}<Input type="number" min={0} step="any" value={beat.seconds || ''}
        onChange={e => replace(i, { ...beat, seconds: Number(e.target.value) })} /></label>
      <Button onClick={() => change(beats.filter((_, j) => j !== i))}>{t('移除时段')}</Button>
    </fieldset>)}
  </>
}
