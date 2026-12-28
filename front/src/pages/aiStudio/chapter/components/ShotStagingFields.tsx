import { CastingLine, deliveryCasting, invalidCast } from '../../DeliveryCasting'
import { Button, Input, Modal, Space } from 'antd'
import type { ActionSpan, PlanRead, PlanShot, ShotPlayer, ShotStaging, ShotTransfer } from '../../../../services/generated'
import { useState } from 'react'
import { FileLibraryImagePicker } from '../../assets/components/FileLibraryImagePicker'
import { ReferenceImage } from './ShootingObjects'
import { useUiText } from '../../../../uiText'

const notes = { phase: '动作阶段', continuity: '承接要求', ownership: '物品归属依据', audience: '观众所知' }
const moves = { alias: '局部称呼', interval: '出入时段', position: '位置', gaze: '视线', holding: '持物', action: '动作', belief: '人物认知' }
const handoff = { prop: '交接物品', moment: '交接时点', from_hand: '递出用手', to_hand: '接收用手' }
const parties = { giver: '递出者', receiver: '接收者' }

/** 回执按公共契约补齐默认值，空的可选说明不返回。 */
export function stagingForSave(value: ShotStaging): ShotStaging {
  const trim = (text?: string) => text?.trim() ?? ''
  const clean = (image: ShotPlayer['reference']) =>
    image && typeof image === 'object' ? { ...image, purpose: trim(image.purpose) } : image
  const { players, transfer } = value
  return {
    phase: trim(value.phase), continuity: trim(value.continuity),
    ownership: trim(value.ownership) || undefined, audience: trim(value.audience) || undefined,
    players: players?.length ? players.map(p => ({
      participant_id: p.participant_id,
      reference: clean(p.reference),
      spans: p.spans?.length ? p.spans.map(row => ({
        ...row, action: trim(row.action), performer: trim(row.performer) || undefined, reference: clean(row.reference),
      })) : undefined,
      alias: trim(p.alias), interval: trim(p.interval),
      position: trim(p.position), gaze: trim(p.gaze), holding: trim(p.holding),
      action: trim(p.action), belief: trim(p.belief) || undefined,
    })) : undefined,
    transfer: transfer ? { ...transfer, prop: trim(transfer.prop), moment: trim(transfer.moment),
      from_hand: trim(transfer.from_hand), to_hand: trim(transfer.to_hand) } : undefined,
  }
}

/** 只列实际参与所选条目的人。姓名、位置与局部称呼仅供辨认。 */
export function ShotStagingFields({ projectId, plan, shot, change }: {
  projectId?: string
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
    {players.some(p => [p, ...(p.spans ?? [])].some(row => row.reference && typeof row.reference === 'object')) && <p>
      {t('图号仅在本镜显示。编写代号限当次核对，接收卡另行编号，供应商代号在提交时转换。未填顺序的图片排在指定顺序之后，沿用参与者顺序。')}
    </p>}
    {players.map(player => <div key={player.participant_id} style={{ display: 'grid', minWidth: 0 }}>
      <strong>{name(player.participant_id)}</strong>
      {fields<keyof typeof moves>(moves, player, (key, value) => update({ players: players.map(p => p === player ? { ...p, [key]: value } : p) }))}
      <PlayerReference projectId={projectId} plan={plan} shot={shot} player={player}
        set={reference => update({ players: players.map(p => p === player ? { ...p, reference } : p) })} />
      <PlayerSpans projectId={projectId} plan={plan} shot={shot} player={player}
        set={spans => update({ players: players.map(p => p === player ? { ...p, spans } : p) })} />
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

type PlayerProps = { projectId?: string, plan: PlanRead, shot: PlanShot, player: ShotPlayer }

function PlayerSpans({ set, ...props }: PlayerProps & { set: (rows: ActionSpan[]) => void }) {
  const t = useUiText()
  const rows = props.player.spans ?? []
  return <>
    {rows.map(row => {
      const edit = (patch: Partial<ActionSpan>) => set(rows.map(r => r === row ? { ...r, ...patch } : r))
      return <fieldset key={row.id} style={{ minWidth: 0 }}>
        <legend>{t('动作片段')}</legend>
        {props.projectId ? <>
          <label>{t('片段动作')}<Input value={row.action} onChange={e => edit({ action: e.target.value })} /></label>
          <Space wrap>
            {(['start_seconds', 'end_seconds'] as const).map(key => <label key={key}>
              {t(key === 'start_seconds' ? '起始秒' : '结束秒')}
              <Input type="number" min={0} step="any" value={row[key]} onChange={e => edit({ [key]: Number(e.target.value) })} />
            </label>)}
          </Space>
          <label>{t('片段替身')}<Input value={row.performer} onChange={e => edit({ performer: e.target.value })} /></label>
        </> : <p>{row.action} · {row.start_seconds} – {row.end_seconds} s · {row.performer}</p>}
        <PlayerReference {...props} span={row} set={reference => edit({ reference })} />
        {props.projectId && <Button onClick={() => set(rows.filter(r => r !== row))}>{t('移除动作片段')}</Button>}
      </fieldset>
    })}
    {props.projectId && <Button onClick={() => set([...rows, {
      id: crypto.randomUUID(), action: '', start_seconds: Math.max(0, ...rows.map(r => r.end_seconds)), end_seconds: props.shot.duration,
    }])}>{t('新增动作片段')}</Button>}
  </>
}

/** 本场图只作建议，采用后与本镜手选一样绑定原件。 */
export function PlayerReference({ projectId, plan, shot, player, span, set, delivery }: PlayerProps & {
  delivery?: { changed: boolean }
  span?: ActionSpan
  set: (value: ShotPlayer['reference']) => void
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const value = span ? span.reference : player.reference
  const image = typeof value === 'object' && value
  const matches = plan.production_objects?.flatMap(obj => obj.uses.filter(use =>
    use.participant_id === player.participant_id && use.item_id && shot.item_ids.includes(use.item_id))
    .map(use => ({ obj, use }))) ?? []
  const subject = matches[0]
  const scene = plan.object_designs?.find(d => d.object_id === subject?.obj.id && d.scene_id === subject.use.scene_id)
  const clear = subject && !span?.performer?.trim() && matches.every(({ obj, use }) =>
    obj.id === subject.obj.id && use.scene_id === subject.use.scene_id && !use.review_reason
    && use.look_id === subject.use.look_id && (!use.look_id || use.look_id === scene?.look_id))
    && scene?.choice?.method !== 'exclude' && scene?.choice?.method !== 'defer'
  const inherited = span && !value && clear ? player.reference : undefined
  const casting = delivery && !span ? matches.flatMap(({ use }) => deliveryCasting(plan, use, !!value) ?? []) : []
  const decided = casting.some(row => row.photo || row.omitted)
  const suggestion = !decided && !value && !inherited && clear && scene?.reference_file_id
  const playerNumber = (shot.staging?.players ?? []).findIndex(row => row.participant_id === player.participant_id) + 1
  const number = span ? `${playerNumber}.${(player.spans ?? []).findIndex(row => row.id === span.id) + 1}` : playerNumber
  const title = t(span ? '指定片段图片' : '指定本镜图片')
  return <>
    {delivery && !span && matches.some(({ use }) => invalidCast(plan, use)) && <p>{t('选角失效，请重新选择')}</p>}
    {casting.map((row, i) => <div key={i}>
      <CastingLine value={row} />
      {row.photo && <ReferenceImage fileId={row.photo.file_id} />}
    </div>)}
    {image ? <>
      <strong>{t(image.source === 'scene' ? '已固定本场图片' : span ? '片段指定图片' : '本镜指定图片')}</strong>
      <p style={{ overflowWrap: 'anywhere' }}>
        {t('图{{number}}', { number })} · {player.participant_id} · {image.object_id} · {image.file_id}
      </p>
      {projectId && (!delivery || delivery.changed) ? <label>{t('图片输入顺序')}<Input type="number" min={1} max={2147483647} step={1}
        value={image.input_order ?? ''} onChange={event => set({ ...image,
          input_order: event.target.value ? Number(event.target.value) : undefined })} /></label>
        : image.input_order && <p>{t('输入顺序 {{order}}', { order: image.input_order })}</p>}
      <ReferenceImage key={image.file_id} fileId={image.file_id} />
      {projectId && (!delivery || delivery.changed) ? <label>{t('图片用途')}<Input value={image.purpose}
        onChange={event => set({ ...image, purpose: event.target.value })} /></label> : <p>{image.purpose}</p>}
    </> : !decided && !inherited && <span>{t(value === 'none' ? '明确不用图片' : value === 'review' ? '图片待核对' : '尚未选图')}</span>}
    {inherited && (typeof inherited === 'object' && inherited.object_id === subject?.obj.id
      ? <><span>{t('沿用本镜图片')} · {inherited.purpose}</span><ReferenceImage fileId={inherited.file_id} /></>
      : <span>{t(inherited === 'none' ? '本镜明确不用图片' : '本镜图片待核对')}</span>)}
    {projectId && <div onKeyDownCapture={event => {
      // 选图框打开期间，Escape 只退出选图，保留外层拍摄准备和交付选择。
      if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }}>
      {suggestion && <ReferenceImage key={suggestion} fileId={suggestion} />}
      <Space wrap>
        {suggestion && !delivery && <Button onClick={() => set({ file_id: suggestion, object_id: subject.obj.id,
          purpose: scene.reference_note || '人物形象', source: 'scene' })}>{t('固定本场选图')}</Button>}
        <Button disabled={!subject} onClick={() => setOpen(true)}>{title}</Button>
        <Button onClick={() => set('none')}>{t('明确不用图片')}</Button>
        <Button onClick={() => set('review')}>{t('图片待核对')}</Button>
        {delivery?.changed && <Button onClick={() => set(undefined)}>{t('撤回本次指定')}</Button>}
        {!delivery && value && <Button onClick={() => set(undefined)}>{t(span ? '解除片段指定' : '解除本镜指定')}</Button>}
      </Space>
      <Modal title={title} open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
        <FileLibraryImagePicker projectId={projectId} canvas currentScopeOnly disabled={false}
          selectedId={image ? image.file_id : undefined} onSelect={file_id => {
            set({ file_id, object_id: subject.obj.id, purpose: '人物形象', source: 'shot' })
            setOpen(false)
          }} />
      </Modal>
    </div>}
  </>
}
