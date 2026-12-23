import { useState } from 'react'
import { Alert, Button, Input, Modal } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  ApiError, StudioStoryIdentitiesService as api, type StoryIdentity, type RolePreview, type RolePlan, type StoryRole,
} from '../../../../../services/generated'

const options: Record<string, string> = {
  source: '留在原角色', target: '归入目标角色', pending: '归属待核对', identity: '仅保留身份关系',
}

function describe(role?: StoryRole) {
  return role && [role.name, role.stage, role.identification, role.plot_scope, ...role.traits ?? [], role.evidence].filter(Boolean).join(' · ')
}

export function StoryRoleChange({ current, disabled, saved }: {
  current: StoryIdentity; disabled: boolean; saved: (item: StoryIdentity) => void
}) {
  const t = useUiText()
  const projectId = current.project_id
  const [people, setPeople] = useState<StoryIdentity[]>()
  const [plan, setPlan] = useState<RolePlan>()
  const [preview, setPreview] = useState<RolePreview>()
  const [choices, choose] = useState<Record<string, string>>({})
  const [draft, edit] = useState({ name: '', stage: '', evidence: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  const [requestId, setRequestId] = useState('')
  const roles = current.roles ?? []
  if (!roles.length && !receipt) return null
  function change(next?: RolePlan) {
    setPlan(next)
    setPreview(undefined)
    setError('')
    choose({})
  }
  async function open() {
    setBusy(true)
    setReceipt('')
    edit({ name: '', stage: '', evidence: '' })
    change({ owner: current.id, role: roles[0].id, action: 'split' })
    try {
      const { data } = await api.listStoryIdentities({ projectId })
      if (!data) throw new Error(t('读取故事资料失败'))
      setPeople(data.items.filter(p => p.id !== current.id))
    } catch (e) { setError(apiErrorMessage(e)) }
    finally { setBusy(false) }
  }
  async function inspect() {
    if (!plan) return
    setBusy(true)
    try {
      const { data } = await api.previewRoleChange({ projectId, requestBody: plan })
      if (!data?.basis) throw new Error(t('未收到预览'))
      const unchanged = data.items.filter(item =>
        JSON.stringify(preview?.items.find(old => old.key === item.key)) === JSON.stringify(item))
      choose(Object.fromEntries(unchanged.map(item => [item.key, choices[item.key]])))
      const changed = data.items.filter(item => !unchanged.includes(item)).map(item => item.value)
      for (const item of preview?.items ?? []) {
        if (!data.items.some(next => next.key === item.key)) changed.push(item.value)
      }
      setError(preview ? t('新增或变化的资料，请重新核对') + ' · ' + (changed.join('、') || t('身份或角色')) : '')
      setPreview(data)
      setRequestId(crypto.randomUUID())
    } catch (e) { setError(apiErrorMessage(e)); setPreview(undefined) }
    finally { setBusy(false) }
  }
  async function submit() {
    if (!plan || !preview?.basis) return
    setBusy(true)
    try {
      const { data } = await api.commitRoleChange({ projectId, requestBody: {
        ...plan, ...(plan.action === 'split' ? draft : {}), basis: preview.basis, choices, request_id: requestId,
      } })
      if (!data || data.request_id !== requestId) throw new Error(t('未收到保存回执'))
      setReceipt(data.request_id)
      change()
      saved(data.owner)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await inspect()
      else setError(apiErrorMessage(e))
    } finally { setBusy(false) }
  }
  const split = plan?.action === 'split'
  const merge = plan?.action === 'merge'
  const incomplete = preview ? preview.items.some(item => !choices[item.key])
    || (split && Object.values(draft).some(value => !value.trim())) : !split && !plan?.target
  return <>
    {!!roles.length && <Button disabled={disabled} onClick={open}>{t('调整角色')}</Button>}
    {receipt && <small role="status">{t('角色已调整')} · {receipt}</small>}
    <Modal title={t('调整角色')} open={!!plan} closable={!busy} keyboard={!busy} mask={{ closable: false }}
      onCancel={() => change()} footer={<>
        <Button disabled={busy} onClick={() => change()}>{t('取消调整')}</Button>
        <Button type="primary" disabled={incomplete} loading={busy} onClick={preview ? submit : inspect}>
          {t(preview ? '确认调整' : '预览调整')}
        </Button>
      </>}>
      {plan && <fieldset disabled={busy} className="story-search story-preview" style={{ minWidth: 0 }}>
        {error && <Alert type="warning" title={error} />}
        {!preview ? <>
          <label>{t('原角色')}<select value={plan.role} onChange={e => change({ ...plan, role: e.target.value, target: null })}>
            {roles.map(r => <option key={r.id} value={r.id}>{r.name} · {r.stage} · {r.id}</option>)}
          </select></label>
          <label>{t('调整方式')}<select aria-label={t('调整方式')} value={plan.action}
            onChange={e => change({ ...plan, action: e.target.value as RolePlan['action'], target: null })}>
            <option value="split">{t('拆分角色')}</option>
            <option value="merge" disabled={roles.length < 2}>{t('合并角色')}</option>
            <option value="move">{t('改派身份')}</option>
          </select></label>
          {!split && <label>{t(merge ? '保留角色' : '目标身份')}<select aria-label={t(merge ? '保留角色' : '目标身份')} value={plan.target ?? ''}
            onChange={e => change({ ...plan, target: e.target.value })}>
            <option value="">{t('请选择')}</option>
            {merge ? roles.filter(r => r.id !== plan.role).map(r => <option key={r.id} value={r.id}>{r.name} · {r.stage} · {r.id}</option>)
              : people?.map(p => <option key={p.id} value={p.id}>{p.attributes.display_name} · {p.attributes.identification} · {p.id}</option>)}
          </select></label>}
        </> : <>
          <strong>{preview.owner.attributes.display_name} · {describe(preview.owner.roles?.find(r => r.id === plan.role))}</strong>
          {merge && <p>{t('保留角色')} · {describe(preview.owner.roles?.find(r => r.id === plan.target))}</p>}
          {preview.destination && <p>{t('目标身份')} · {preview.destination.attributes.display_name} · {preview.destination.attributes.identification} · {preview.destination.id}</p>}
          {split && (['name', 'stage', 'evidence'] as const).map((key, index) =>
            <label key={key}>{t(['新角色名称', '新阶段', '新阶段依据'][index])}
              <Input maxLength={255} value={draft[key]} onChange={e => edit({ ...draft, [key]: e.target.value })} />
            </label>)}
          <p>{t('关系限定仅记录所选版本，不修改关系端点。')}</p>
          {preview.items.map(item => <div key={item.key}>
            <label>{t(item.label)} · {item.value} · {item.evidence} {item.pending && t('归属待核对')}
              <select aria-label={item.support ? item.key : item.value} value={choices[item.key] ?? ''}
                onChange={e => choose({ ...choices, [item.key]: e.target.value })}>
                <option value="">{t('请选择')}</option>
                {item.options.map(key => <option key={key} value={key}>{t(options[key])}</option>)}
              </select>
            </label>
            {item.support && <details><summary>{t('关联依据')}</summary>
              {item.support.items.map(f => <p key={f.id}>{f.value} · {f.groups.map(group =>
                group.sources.map(source => source.request_id).join(' + ')).join(' / ')}</p>)}
            </details>}
          </div>)}
        </>}
      </fieldset>}
    </Modal>
  </>
}
