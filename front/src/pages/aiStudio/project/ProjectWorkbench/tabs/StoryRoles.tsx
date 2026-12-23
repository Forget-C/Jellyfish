import { Button, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import type { RoleWrite, StoryIdentity, StoryWrite } from '../../../../../services/generated'

const labels = {
  name: '角色名称', stage: '阶段或形态', identification: '角色辨识说明',
  plot_scope: '适用剧情范围', evidence: '角色依据',
}

export function StoryRoles({ identity, draft, change }: {
  identity: StoryIdentity; draft: StoryWrite; change: (draft: StoryWrite) => void
}) {
  const t = useUiText()
  const roles = identity.roles ?? []
  const role = draft.role
  function edit(next?: RoleWrite) {
    change({ ...draft, request_id: crypto.randomUUID(), role: next })
  }
  return <fieldset>
    <strong>{t('故事角色')} · {identity.attributes.display_name}</strong>
    <small>{t('身份已确认')}</small>
    {roles.map(({ id, name, stage, identification, plot_scope, evidence, traits, confirmation, notes }) =>
      <article key={id} className="story-search">
        <strong>{name} · {t(confirmation === 'confirmed' ? '阶段已确认' : '阶段待核对')}</strong>
        <small>{id}</small>
        <div>{[stage, identification, ...(traits ?? [])].filter(Boolean).join(' · ')}</div>
        {plot_scope && <div>{plot_scope}</div>}
        <div>{t('角色依据')} · <span>{evidence}</span></div>
        {notes?.map((note, index) => <small key={index}>
          {t(note.pending ? '归属待核对' : '保留资料')} · {t(note.label)} · {note.value} · {note.evidence}
        </small>)}
        <Button disabled={!!role} onClick={() => edit({ id, name, stage, identification, plot_scope, evidence, traits, confirmation })}>
          {t('编辑故事角色')}
        </Button>
      </article>)}
    {roles.some(item => item.confirmation === 'pending') &&
      <small>{t('待核对阶段不用于阶段判断，仍可使用身份。')}</small>}
    {role ? <>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key =>
        <label key={key}>{t(labels[key])}<Input value={role[key] ?? ''} maxLength={255}
          required={['name', 'stage', 'evidence'].includes(key)}
          onChange={e => edit({ ...role, [key]: e.target.value || null })} /></label>)}
      <label>{t('角色特征')}<Input.TextArea rows={2} placeholder={t('每行一项')} value={role.traits?.join('\n')}
        onChange={e => edit({ ...role, traits: e.target.value ? e.target.value.split('\n') : [] })} /></label>
      <label>{t('阶段确认')}<select aria-label={t('阶段确认')} value={role.confirmation}
        onChange={e => edit({ ...role, confirmation: e.target.value === 'confirmed' ? 'confirmed' : 'pending' })}>
        <option value="pending">{t('阶段待核对')}</option>
        <option value="confirmed">{t('阶段已确认')}</option>
      </select></label>
      <Button onClick={() => edit()}>{t('取消角色编辑')}</Button>
    </> : <Button onClick={() => edit({ name: '', stage: '', evidence: '', confirmation: 'pending', traits: [] })}>
      {t(roles.length ? '新增故事角色' : '明确默认阶段')}
    </Button>}
  </fieldset>
}
