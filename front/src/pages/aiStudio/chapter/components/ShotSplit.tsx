import { ProductionImpact } from './ProductionImpact'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, PlanShot, SplitShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ShotStagingFields, stagingForSave } from './ShotStagingFields'
import type { ShotChange } from './ShootingPlanName'
import { originalItems } from './OriginalShots'

const kinds = { action: '动作', dialogue: '对白', sound: '声音', time: '指定时点', script: '镜头剧本位置' }
const labels = { intent: '创作意图', picture: '画面', sound: '声音', technique: '拍法' }
const seconds = (n: number) => Number(n.toFixed(9))

/** 每个并行时段单独与切点相交。对白的字位必须由创作者明确指定。 */
function partition(shot: PlanShot, cut: number, last: Record<number, number>, second: boolean) {
  const result: NonNullable<PlanShot['beats']> = []
  for (const [i, beat] of (shot.beats ?? []).entries()) {
    const end = seconds(beat.start + beat.seconds)
    if (second ? end <= cut : beat.start >= cut) continue
    const start = second ? Math.max(0, seconds(beat.start - cut)) : beat.start
    const duration = seconds(second ? end - Math.max(beat.start, cut) : Math.min(end, cut) - start)
    const range = 'first' in beat && beat.start < cut && end > cut
      ? second ? { first: last[i] + 1 } : { last: last[i] } : {}
    result.push({ ...beat, ...range, start, seconds: duration })
  }
  return result.length ? result : undefined
}

export function ShotSplit({ projectId, plan, shot, busy, save, close }: {
  plan: PlanRead
  projectId: string
  shot: PlanShot
  busy: boolean
  save: (value: ShotChange) => Promise<boolean>
  close: () => void
}) {
  const t = useUiText()
  const [kind, setKind] = useState<SplitShot['kind']>('action')
  const [note, setNote] = useState('')
  const [cut, setCut] = useState(seconds(shot.duration / 2))
  const [last, setLast] = useState<Record<number, number>>({})
  const [second, setSecond] = useState<string[]>([])
  const [drafts, setDrafts] = useState<PlanShot[]>(() => [0, 1].map(() => ({
    ...shot, id: crypto.randomUUID(), staging: undefined,
  })))
  const update = (i: number, patch: Partial<PlanShot>) =>
    setDrafts(drafts.map((row, n) => i === n ? { ...row, ...patch } : row))
  // 未编辑时按切点换算局部时段。用户改过的调度按新镜内坐标保留，保存时再校验范围。
  const preview = drafts.map((row, i) => ({
    ...row, duration: i ? seconds(shot.duration - cut) : cut,
    staging: row.staging ?? (shot.staging && {
      ...shot.staging, transfer: i ? undefined : shot.staging.transfer,
      players: shot.staging.players?.map(p => ({
        ...p, spans: p.spans?.filter(s => i ? s.start_seconds >= cut : s.end_seconds <= cut)
          .map(s => i ? { ...s, start_seconds: seconds(s.start_seconds - cut), end_seconds: seconds(s.end_seconds - cut) } : s),
      })),
    }),
  }))
  const parts = preview.map((row, i) => ({
    ...row, intent: row.intent.trim(), picture: row.picture?.trim(), sound: row.sound?.trim(),
    technique: row.technique.trim(), staging: row.staging ? stagingForSave(row.staging) : undefined,
    beats: partition(shot, cut, last, !!i),
  }))
  const original = originalItems(plan, shot)
  const complete = parts.every(row => row.duration > 0 && row.intent && row.technique && (row.picture || row.sound)
    && row.beats?.every(b => !('first' in b) || (Number.isInteger(b.first) && Number.isInteger(b.last) && b.first <= b.last)) !== false)
  return <fieldset disabled={busy} style={{ minWidth: 0, display: 'grid', gap: 8 }}>
    <legend>{t('拆镜')}</legend>
    <label>{t('切点类型')}<select value={kind} onChange={e => setKind(e.target.value as SplitShot['kind'])}>
      {Object.entries(kinds).map(([key, value]) => <option key={key} value={key}>{t(value)}</option>)}
    </select></label>
    <label>{t('切点说明')}<Input value={note} onChange={e => setNote(e.target.value)} /></label>
    <label>{t('切点秒数')}<Input type="number" step="any" min={0} max={shot.duration} value={cut || ''}
      onChange={e => setCut(Number(e.target.value))} /></label>
    <strong>{shot.duration} {t('秒')} → {cut} + {parts[1].duration} {t('秒')}</strong>
    <ProductionImpact plan={plan} stages={[shot]} cut={cut} />
    {shot.beats?.map((beat, i) => 'first' in beat && beat.start < cut && seconds(beat.start + beat.seconds) > cut &&
      <label key={i}>{t('前镜末字')} · {beat.first}–{beat.last - 1}
        <Input type="number" min={beat.first} max={beat.last - 1} value={last[i] ?? ''}
          onChange={e => setLast({ ...last, [i]: Number(e.target.value) })} />
      </label>)}
    {plan.shot_designs?.[shot.id]?.map(row => {
      if (row.part === 'cues' && row.status === 'here' &&
        (typeof row.cue_start !== 'number' || seconds(row.cue_start - cut) === 0)) {
        return <p key={row.source}>{t('拆镜后落点待定')} · {row.note} · {t('指定实际承担镜头')}</p>
      }
      return row.status && typeof row.cue_start !== 'number' && <label key={row.source}>
        <input type="checkbox" checked={second.includes(row.source)}
          onChange={e => setSecond(e.target.checked ? [...second, row.source] : second.filter(key => key !== row.source))} />
        {t('由后镜承担，未选归前镜')} · {row.note}
      </label>
    })}
    {drafts.map((row, i) => <fieldset key={row.id} style={{ minWidth: 0 }}>
      <legend>{t(i ? '后镜' : '前镜')} · {parts[i].duration} {t('秒')}</legend>
      {parts[i].beats?.map((beat, j) => 'first' in beat && <p key={j}>{t('对白')} {beat.first}–{beat.last}</p>)}
      {(Object.keys(labels) as Array<keyof typeof labels>).map(key => <label key={key}>
        {t(labels[key])}<Input.TextArea aria-label={t(i ? '后镜' : '前镜') + t(labels[key])}
          value={row[key]} onChange={e => update(i, { [key]: e.target.value })} />
      </label>)}
      <ShotStagingFields projectId={projectId} plan={plan} shot={preview[i]} change={staging => update(i, { staging })} />
    </fieldset>)}
    {!!original.length && <p>{t('核对原稿要求后保存本镜')} · {original.map(row => row.text).join(' / ')}</p>}
    <Space wrap>
      <Button disabled={!complete || !note.trim() || busy} onClick={async () => {
        if (await save({ split_shot: { shot_id: shot.id, parts, kind, note: note.trim(), second_designs: second },
          confirm_original: !!original.length })) close()
      }}>{t('确认拆镜')}</Button>
      <Button disabled={busy} onClick={close}>{t('取消拆镜')}</Button>
    </Space>
  </fieldset>
}

export function SplitOrigin({ plan, shot }: { plan: PlanRead; shot: PlanShot }) {
  const t = useUiText()
  const record = plan.shot_splits?.find(row => row.children.includes(shot.id))
  if (!record) return null
  const row = record.original
  return <details>
    <summary>{t('拆镜')} · {t(kinds[record.kind])} · {record.note}</summary>
    <p style={{ overflowWrap: 'anywhere' }}>{row.id} · {row.duration} {t('秒')} · {row.intent} · {row.technique}</p>
    <p>{row.picture} · {row.sound}</p>
    <ShotStagingFields plan={plan} shot={row} />
    <SplitOrigin plan={plan} shot={row} />
  </details>
}
