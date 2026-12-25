import { Button, Input } from 'antd'
import type { ScriptIdentityBasis, ChapterRead, ScriptObject, ScriptParticipant, ScriptDraft, SourceIdentity, RoleEdit } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Person = SourceIdentity & { roles?: RoleEdit[] }

export function participantLabel(member: ScriptParticipant, index: number) {
  return [index + 1, member.name, member.position].filter(Boolean).join(' · ')
}

/** 不按姓名或角色去重，内容仅引用场内编号。 */
export function ScriptParticipants({ chapter, retained, objects = [], scene, update, disabled, reading }: {
  chapter?: Pick<ChapterRead, 'raw_text' | 'source_identities' | 'source_classifications' | 'understanding'>
  retained?: ScriptIdentityBasis | null
  objects?: ScriptObject[]
  scene: ScriptDraft['scenes'][number]
  update: (value: ScriptDraft['scenes'][number]) => void
  disabled: boolean
  reading: boolean
}) {
  const t = useUiText()
  const state = chapter?.understanding
  const people: Pick<Person, 'name' | 'id' | 'excerpt' | 'roles'>[] = retained
    ? retained.assignments.map(row => ({ id: row.owner, name: row.name, excerpt: row.excerpt, roles: row.roles }))
    : [...chapter?.source_identities ?? [], ...state?.identity_reading?.identities ?? []]
    .filter(person => !person.needs_review)
  const members = scene.participants ?? []
  const set = (participants: ScriptParticipant[]) => update({ ...scene, participants })
  return <>
    {members.map((member, index) => {
      const person = people.find(row => row.id === member.identity_id)
      const object = objects.find(row => row.id === member.object_id)
      const roles: RoleEdit[] = person
        ? (retained ? person.roles : state?.story_roles?.[person.id]?.roles ?? person.roles) ?? [] : []
      const target = object ? 'object:' + object.id : person ? 'person:' + person.id : ''
      const change = (patch: Partial<ScriptParticipant>) =>
        set(members.map(row => row.id === member.id ? { ...row, ...patch } : row))
      const roleName = roles.find(role => role.id === member.role_id)?.name
      if (reading) return <div key={member.id}>
        {participantLabel(member, index)} · {object?.name ?? person?.name ?? t('待核对')} · {object
          ? t('人工创作') : roleName ?? (member.role_id ? t('待核对') : t('阶段待定'))}
      </div>
      return <div key={member.id} className="chapter-script-fields">
        <label className="chapter-editor-field">{t('对应对象')}
          <select disabled={disabled} value={target} onChange={event => {
            const value = event.target.value
            change({
              identity_id: value.startsWith('person:') ? value.slice(7) : null,
              object_id: value.startsWith('object:') ? value.slice(7) : null,
              role_id: null,
            })
          }}>
            <option value="">{t('待定')}</option>
            {people.map(row => <option key={'person:' + row.id} value={'person:' + row.id}>{row.name} · {row.excerpt}</option>)}
            {objects.map(row => <option key={'object:' + row.id} value={'object:' + row.id}>{row.name} · {t('人工创作')}</option>)}
          </select>
        </label>
        <label className="chapter-editor-field">{t('适用角色')}
          <select disabled={disabled || !person} value={member.role_id ?? ''}
            onChange={event => change({ role_id: event.target.value || null })}>
            <option value="">{t('阶段待定')}</option>
            {roles.filter(role => !role.needs_review).map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
        </label>
        <label className="chapter-editor-field">{t('剧本称呼')}
          <Input id={`script-${member.id}`} disabled={disabled} value={member.name} onChange={event => change({ name: event.target.value })} />
        </label>
        <label className="chapter-editor-field">{t('参与位置')}
          <Input disabled={disabled} value={member.position} onChange={event => change({ position: event.target.value })} />
        </label>
        <Button disabled={disabled || scene.items.some(item => item.participant_ids?.includes(member.id))}
          onClick={() => set(members.filter(row => row.id !== member.id))}>{t('移除参与者')}</Button>
      </div>
    })}
    {!reading && <Button disabled={disabled} onClick={() =>
      set([...members, { id: crypto.randomUUID(), name: '' }])}>{t('添加参与者')}</Button>}
  </>
}
