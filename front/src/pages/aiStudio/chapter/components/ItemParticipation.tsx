import { Button, Checkbox, Space } from 'antd'
import type { ScriptDraft, ScriptItem_Input as ScriptItem, ScriptParticipation } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { participantLabel } from './ScriptParticipants'
import { modes, roles } from './scriptItems'

const rolesByKind = { dialogue: ['speaker', 'addressee', 'listener'], sound: ['source', 'listener'] } as const

/** 同一场内按项指定参与方式，改换参与者时不继承原人的职责。 */
export function ItemParticipation({ scene, item, index, change, disabled, reading, objects, focus }: {
  objects: NonNullable<ScriptDraft['objects']>
  focus?: (id: string) => void
  scene: ScriptDraft['scenes'][number]
  item: ScriptItem
  index: number
  change: (patch: Partial<ScriptItem>) => void
  disabled: boolean
  reading: boolean
}) {
  const t = useUiText()
  const members = scene.participants ?? []
  const ids = item.participant_ids ?? []
  const details = item.participation ?? {}
  if (!members.length) return null
  const replace = (at: number, value: string) => {
    const next = [...ids]
    const participation = { ...details }
    if (at < ids.length) delete participation[ids[at]]
    next.splice(at, 1, ...(value ? [value] : []))
    change({ participant_ids: next, participation })
  }
  const selector = (at: number) => <label className="chapter-editor-field">{at === ids.length && at > 0 ? t('追加参与者') : t('引用参与者')}
    <select disabled={disabled} value={ids[at] ?? ''} onChange={event => replace(at, event.target.value)}>
      <option value="">{t('待定')}</option>
      {members.map((row, i) => (row.id === ids[at] || !ids.includes(row.id)) &&
        <option key={row.id} value={row.id}>{participantLabel(row, i)}</option>)}
    </select>
  </label>
  const choices = item.kind === 'dialogue' || item.kind === 'sound' ? rolesByKind[item.kind] : []
  return <div role="group" aria-label={t('第 {{count}} 项参与方式', { count: index + 1 })}>
    {ids.map((id, at) => {
      const member = members.findIndex(row => row.id === id)
      if (member < 0) return null
      const name = participantLabel(members[member], member)
      const detail = details[id] ?? {}
      const update = (patch: ScriptParticipation) => change({
        participation: { ...details, [id]: { ...detail, ...patch } },
      })
      const selected = [...(detail.roles ?? []).map(role => roles[role]), ...(detail.modes ?? []).map(mode => modes[mode])]
      if (reading) return <div key={id}>
        <Button disabled={disabled} type="link" onClick={() => focus?.(id)}>{name}</Button>
        {selected.map(key => t(key)).join(' · ') || t('待定')}
        {detail.medium_id && <> · {objects.find(row => row.id === detail.medium_id)?.name}</>}
      </div>
      return <div key={id} role="group" aria-label={name}>
        {selector(at)}
        <Space wrap>
          {choices.map(role => <Checkbox key={role} disabled={disabled} checked={detail.roles?.includes(role) ?? false}
            onChange={event => update({ roles: event.target.checked
              ? [...detail.roles ?? [], role] : detail.roles?.filter(value => value !== role) })}>{t(roles[role])}</Checkbox>)}
          {(Object.keys(modes) as Array<keyof typeof modes>).map(mode =>
            <Checkbox key={mode} disabled={disabled} checked={detail.modes?.includes(mode) ?? false}
              onChange={event => update({
                modes: event.target.checked ? [...detail.modes ?? [], mode] : detail.modes?.filter(value => value !== mode),
                medium_id: mode === 'media' && !event.target.checked ? null : detail.medium_id,
              })}>{t(modes[mode])}</Checkbox>)}
        </Space>
        {detail.modes?.includes('media') && <label className="chapter-editor-field">{t('媒介物件')}
          <select disabled={disabled} value={detail.medium_id ?? ''}
            onChange={event => update({ medium_id: event.target.value || null })}>
            <option value="">{t('待定')}</option>
            {objects.map(object => <option key={object.id} value={object.id}>{object.name}</option>)}
          </select>
        </label>}
      </div>
    })}
    {!reading && ids.length < members.length && selector(ids.length)}
  </div>
}
