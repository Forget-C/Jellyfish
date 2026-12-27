import { Button, Input, Space } from 'antd'
import type { PlanRead, PlanShot, ShotStaging, ShotTransfer } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const notes = { phase: '动作阶段', continuity: '承接要求', ownership: '物品归属依据', audience: '观众所知' }
const moves = { alias: '局部称呼', interval: '出入时段', position: '位置', gaze: '视线', holding: '持物', action: '动作', belief: '人物认知' }
const handoff = { prop: '交接物品', moment: '交接时点', from_hand: '递出用手', to_hand: '接收用手' }
const parties = { giver: '递出者', receiver: '接收者' }

/** 回执按公共契约补齐默认值，空的可选说明不返回。 */
export function stagingForSave(value: ShotStaging): ShotStaging {
  const trim = (text?: string) => text?.trim() ?? ''
  const { players, transfer } = value
  return {
    phase: trim(value.phase), continuity: trim(value.continuity),
    ownership: trim(value.ownership) || undefined, audience: trim(value.audience) || undefined,
    players: players?.length ? players.map(p => ({
      participant_id: p.participant_id, alias: trim(p.alias), interval: trim(p.interval),
      position: trim(p.position), gaze: trim(p.gaze), holding: trim(p.holding),
      action: trim(p.action), belief: trim(p.belief) || undefined,
    })) : undefined,
    transfer: transfer ? { ...transfer, prop: trim(transfer.prop), moment: trim(transfer.moment),
      from_hand: trim(transfer.from_hand), to_hand: trim(transfer.to_hand) } : undefined,
  }
}

/** 只列实际参与所选条目的人。姓名、位置与局部称呼仅供辨认。 */
export function ShotStagingFields({ plan, shot, change }: {
  plan: PlanRead
  shot: PlanShot
  change?: (value: ShotStaging) => void
}) {
  const t = useUiText()
  if (!change && !shot.staging) return null
  const people = plan.structured_script.scenes.flatMap(scene => (scene.participants ?? []).filter(person =>
    scene.items.some(item => {
      const modes = item.participation?.[person.id]?.modes
      return shot.item_ids.includes(item.id) && item.participant_ids?.includes(person.id)
        && !(modes?.length === 1 && modes[0] === 'mentioned')
    })))
  const { players = [], transfer } = shot.staging ?? {}
  const update = (value: ShotStaging) => change?.({ ...shot.staging, ...value })
  const name = (id: string) => {
    const person = people.find(row => row.id === id)
    if (!person) return t('待核对')
    const same = people.filter(row => row.name === person.name && row.position === person.position)
    return [person.name, person.position, same.length > 1 && String(same.indexOf(person) + 1)].filter(Boolean).join(' · ')
  }
  const fields = <K extends string,>(labels: Record<K, string>, values: Partial<Record<K, string>>, set: (key: K, value: string) => void) =>
    (Object.keys(labels) as K[]).map(key => change ? <label key={key}>{t(labels[key])}
      <Input aria-label={t(labels[key])} value={values[key] ?? ''} onChange={e => set(key, e.target.value)} />
    </label> : values[key] && <p key={key}>{t(labels[key])} · {values[key]}</p>)
  const setTransfer = (value: Partial<ShotTransfer>) => {
    if (transfer) update({ transfer: { ...transfer, ...value } })
  }
  return <>
    {fields<keyof typeof notes>(notes, shot.staging ?? {}, (key, value) => update({ [key]: value }))}
    {change && <Space wrap>{people.filter(p => !players.some(row => row.participant_id === p.id)).map(p =>
      <Button key={p.id} onClick={() => update({ players: [...players, { participant_id: p.id, position: p.position }] })}>
        {t('安排{{name}}', { name: name(p.id) })}
      </Button>)}</Space>}
    {players.map(player => <div key={player.participant_id} style={{ display: 'grid', minWidth: 0 }}>
      <strong>{name(player.participant_id)}</strong>
      {fields<keyof typeof moves>(moves, player, (key, value) => update({ players: players.map(p => p === player ? { ...p, [key]: value } : p) }))}
      {change && <Button disabled={transfer?.giver === player.participant_id || transfer?.receiver === player.participant_id}
        onClick={() => update({ players: players.filter(p => p !== player) })}>{t('移出本镜')}</Button>}
    </div>)}
    {transfer ? <>
      {fields<keyof typeof handoff>(handoff, transfer, (key, value) => setTransfer({ [key]: value }))}
      {(['giver', 'receiver'] as const).map(key => change ? <label key={key}>{t(parties[key])}
        <select value={transfer[key]} onChange={e => setTransfer({ [key]: e.target.value })} style={{ width: '100%', minHeight: 36 }}>
          <option value="" disabled>{t('请选择参与者')}</option>
          {players.map(p => <option key={p.participant_id} value={p.participant_id}>{name(p.participant_id)} {p.alias}</option>)}
        </select>
      </label> : <p key={key}>{t(parties[key])} · {name(transfer[key])}</p>)}
      {change && <Button onClick={() => update({ transfer: null })}>{t('移除交接')}</Button>}
    </> : change && players.length >= 2 && <Button onClick={() => update({
      transfer: { prop: '', giver: '', receiver: '', from_hand: '', to_hand: '', moment: '' },
    })}>{t('记录交接')}</Button>}
  </>
}
