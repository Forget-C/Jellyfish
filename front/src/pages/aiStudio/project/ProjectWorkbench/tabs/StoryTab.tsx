import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Input, Spin } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { useUiText } from '../../../../../uiText'
import { StudioStoryIdentitiesService as api, type StoryIdentity, type StoryWrite } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { WorkspaceDrafts, useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { ProjectContentToolbar } from '../ProjectContentToolbar'
import './story.css'

const kinds: Record<string, string> = {
  '': '待定', person: '人物', group: '群体或组织', creature: '生物', place: '场所', object: '物件', other: '其他独立存在',
}
const labels: Record<string, string> = {
  identity: '身份成立', display_name: '显示名称', kind: '类型', identification: '辨识说明',
  summary: '简要设定', experiences: '经历', identifying_traits: '长期特征', category: '具体类别',
}

export function StoryTab({ projectId }: { projectId: string }) {
  return <WorkspaceDrafts><StoryEditor projectId={projectId} /></WorkspaceDrafts>
}

function StoryEditor({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [items, setItems] = useState<StoryIdentity[]>()
  const [selected, select] = useState<StoryIdentity>()
  const [draft, setDraft] = useState<StoryWrite>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [decision, setDecision] = useState<StoryIdentity>()
  const [detail, showDetail] = useState(false)

  function open(item?: StoryIdentity) {
    setDecision(undefined)
    select(item)
    setError('')
    setDraft({ request_id: crypto.randomUUID(), expected_revision: item?.revision ?? 0, identity_id: item?.id,
      attributes: item?.attributes ?? { display_name: '', kind: null } })
  }

  useEffect(() => {
    const request = api.listStoryIdentities({ projectId })
    void request.then(({ data }) => {
      if (!data || data.project_id !== projectId) throw new Error(t('读取故事资料失败'))
      setItems(data.items)
      if (data.items.length) open(data.items[0])
    }).catch(reason => {
      if (!request.isCancelled) setError(reason.status === 403 ? t('无权读取故事资料') : t('读取故事资料失败'))
    })
    return () => request.cancel()
  }, [projectId, reload])

  const values = draft?.attributes ?? {}
  function edit(key: string, value: string | null | string[]) {
    if (!draft) return
    const attributes = { ...values, [key]: value }
    if (value === '' && key !== 'display_name') delete attributes[key]
    if (key === 'kind' && value !== 'other') delete attributes.category
    setDraft({ ...draft, request_id: crypto.randomUUID(), attributes })
  }

  async function save() {
    if (!draft || saving) return false
    setSaving(true)
    setError('')
    try {
      const { data } = await api.saveStoryIdentity({ projectId, requestBody: draft })
      if (!data || data.project_id !== projectId || data.request_id !== draft.request_id) throw new Error(t('未收到保存回执'))
      setItems(current => [...(current ?? []).filter(item => item.id !== data.id), data])
      open(data)
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally {
      setSaving(false)
    }
  }

  const dirty = !!draft && JSON.stringify(values) !== JSON.stringify(selected?.attributes ?? { display_name: '', kind: null })
  const transition = useWorkspaceDraft({ name: t('故事资料'), dirty, busy: saving, save, discard: () => open(selected) })
  const choose = (item?: StoryIdentity) => transition(() => { open(item); showDetail(true) })
  const kind = String(values.kind ?? '')
  const text = (key: string) => <label>{t(labels[key])}<Input maxLength={255} value={String(values[key] ?? '')}
    onChange={event => edit(key, event.target.value)} /></label>
  return <>
    <ProjectContentToolbar>
      <h1 className="app-page-title">{t('故事资料')}</h1>
      <Button aria-label={t('新建身份')} type="primary" icon={<PlusOutlined />} disabled={!items || saving} onClick={() => choose()}>{t('新建身份')}</Button>
    </ProjectContentToolbar>
    {error && <Alert type="error" showIcon message={error} action={!items
      ? <Button onClick={() => { setError(''); setReload(value => value + 1) }}>{t('重试')}</Button> : undefined} />}
    {!items && !error && <Spin />}
    {items && !items.length && !draft && <Empty description={t('尚无故事身份')} />}
    {items && draft && <div className={'story-grid' + (detail ? ' story-detail' : '')}>
      <section aria-label={t('身份列表')}>
        {items.map(item => <button key={item.id} type="button" aria-pressed={selected?.id === item.id} onClick={() => choose(item)}>
          <strong>{item.attributes.display_name}</strong>
          <span>{t(kinds[String(item.attributes.kind ?? '')])} · {item.attributes.identification || item.id}</span>
        </button>)}
      </section>
      <fieldset disabled={saving}>
        <Button className="story-back" onClick={() => transition(() => { showDetail(false); if (!items.length) setDraft(undefined) })}>{t('返回列表')}</Button>
        {selected && <small>{selected.id}</small>}
        {text('display_name')}
        <label>{t('类型')}<select aria-label={t('类型')} value={kind} onChange={event => edit('kind', event.target.value || null)}>
          {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
        </select></label>
        {kind === 'other' && text('category')}
        {text('identification')}
        {text('summary')}
        {['experiences', 'identifying_traits'].map(key => {
          const entries = values[key]
          return <label key={key}>{t(labels[key])}<Input.TextArea aria-label={t(labels[key])} rows={2} placeholder={t('每行一项')}
            value={Array.isArray(entries) ? entries.join('\n') : ''}
            onChange={event => edit(key, event.target.value ? event.target.value.split('\n') : [])} /></label>
        })}
        <Button type="primary" aria-label={t('保存设定')} loading={saving} disabled={!dirty} onClick={() => void save()}>{t('保存设定')}</Button>
        {selected && <details><summary>{t('已保存的创作者决定')}</summary>
          {selected.facts.map(fact => <p key={fact.id}>{t(labels[fact.field] ?? fact.field)} · {
            fact.field === 'kind' ? t(kinds[fact.value ?? '']) : fact.value
          }<br /><small>{t('人工设定 · 已确认 · 依据有效')}</small><br />
            <button type="button" className="story-source" onClick={async () => {
              try {
                const { data } = await api.getStoryDecision({ projectId, requestId: fact.decision_id })
                if (data?.id === selected.id) setDecision(data)
              } catch (reason) { setError(apiErrorMessage(reason)) }
            }}>{fact.decision_id}</button></p>)}
          {decision && decision.id === selected.id && <aside role="status">
            <strong>{t('决定时的设定')}</strong>
            {decision.facts.map(fact => <div key={fact.id}>{t(labels[fact.field] ?? fact.field)} · {
              fact.field === 'kind' ? t(kinds[fact.value ?? '']) : fact.value
            }</div>)}
          </aside>}
        </details>}
      </fieldset>
    </div>}
  </>
}
