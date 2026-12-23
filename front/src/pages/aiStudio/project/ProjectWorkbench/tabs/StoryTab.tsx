import { StoryRemoval } from './StoryRemoval'
import { StoryQueue } from './StoryQueue'
import { StoryUndo } from './StoryUndo'
import { StoryLookup, StoryMerge } from './StoryMerge'
import { StoryEvidence } from './StoryEvidence'
import { StoryRelations } from './StoryRelations'
import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Input, Spin } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { useUiText } from '../../../../../uiText'
import { StudioStoryIdentitiesService as api, type StoryIdentity, type CandidateQuery, type CandidateResults, type StoryWrite } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { WorkspaceDrafts, useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'
import { ProjectContentToolbar } from '../ProjectContentToolbar'
import { AliasContext, conditions, StoryAliases } from './StoryAliases'
import { StoryRoleChange } from './StoryRoleChange'
import { StoryRoles } from './StoryRoles'
import { StorySplits } from './StorySplits'
import { StorySearch } from './StorySearch'
import { KindPreview, StoryAttributes, statements, type Definitions } from './StoryAttributes'
import './story.css'

const kinds: Record<string, string> = {
  '': '待定', person: '人物', group: '群体或组织', creature: '生物', place: '场所', object: '物件', other: '其他独立存在',
}
const labels: Record<string, string> = {
  aliases: '称谓', identity: '身份成立', display_name: '显示名称', kind: '类型', identification: '辨识说明',
  summary: '简要设定', experiences: '经历', identifying_traits: '长期特征', category: '具体类别',
}

export function StoryTab({ projectId }: { projectId: string }) {
  return <WorkspaceDrafts><StoryEditor key={projectId} projectId={projectId} /></WorkspaceDrafts>
}

function StoryEditor({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [removed, setRemoved] = useState('')
  const [definitions, setDefinitions] = useState<Definitions>({})
  const [results, setResults] = useState<CandidateResults>()
  const [query, setQuery] = useState<CandidateQuery>({})
  const page = results?.pages[0]
  const items = page?.items ?? []
  const [selected, select] = useState<StoryIdentity>()
  const [draft, setDraft] = useState<StoryWrite>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [decision, setDecision] = useState<StoryIdentity>()
  const [target, setTarget] = useState<string>()
  const [review, refreshReviews] = useState(0)
  const [detail, showDetail] = useState(false)

  function open(item?: StoryIdentity) {
    setDecision(undefined)
    select(item)
    setError('')
    setDraft({ request_id: crypto.randomUUID(), expected_revision: item?.revision ?? 0, identity_id: item?.id,
      statements: item?.statements, alias_conditions: conditions(item), attributes: item?.attributes ?? { display_name: '', kind: null } })
  }

  useEffect(() => {
    const request = api.searchStoryIdentities({ projectId, requestBody: { queries: [query] } })
    void request.then(({ data }) => {
      if (!data || data.project_id !== projectId) throw new Error(t('读取故事资料失败'))
      setDefinitions(data.definitions ?? {})
      setResults(data)
      const first = data.pages[0]?.items?.[0]
      if (!draft && first) open(first)
    }).catch(reason => {
      if (!request.isCancelled) {
        setResults(undefined)
        setError(reason.status === 403 ? t('无权读取故事资料')
          : reason.status === 409 ? t('资料或范围已变化，请重新查找') : t('读取故事资料失败'))
      }
    })
    return () => request.cancel()
  }, [projectId, query])

  const values = draft?.attributes ?? {}
  function edit(key: string, value: string | null | string[]) {
    if (!draft) return
    const attributes = { ...values, [key]: value }
    if (value === '' && key !== 'display_name') delete attributes[key]
    if (key === 'kind') {
      const losesValue = Object.keys(values).some(field => definitions[field]?.kinds?.length
        && !definitions[field].kinds?.includes(String(value)))
      if (dirty && (losesValue || draft.dispositions)) {
        setError(t('请先保存当前属性或清空不适用的输入，再改类'))
        return
      }
      if (!dirty && selected && values.kind) {
        setTarget(String(value ?? ''))
        return
      }
    }
    setDraft({ ...draft, request_id: crypto.randomUUID(), attributes })
  }

  async function save() {
    if (!draft || saving) return false
    setSaving(true)
    setError('')
    try {
      const { data } = await api.saveStoryIdentity({ projectId, requestBody: draft })
      if (!data || data.project_id !== projectId || data.request_id !== draft.request_id) throw new Error(t('未收到保存回执'))
      setResults(undefined)
      setQuery({ ...query, cursor: undefined })
      open(data)
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally {
      setSaving(false)
    }
  }

  const dirty = !!draft && (!!draft.role || JSON.stringify(draft.alias_conditions) !== JSON.stringify(conditions(selected))
    || JSON.stringify(values) !== JSON.stringify(selected?.attributes ?? { display_name: '', kind: null })
    || JSON.stringify(draft.statements ?? {}) !== JSON.stringify(selected?.statements ?? {}))
  const transition = useWorkspaceDraft({ name: t('故事资料'), dirty, busy: saving, save, discard: () => open(selected) })
  const choose = (item?: StoryIdentity) => transition(() => { open(item); showDetail(true) })
  const search = (next: CandidateQuery) => transition(() => {
    showDetail(false)
    select(undefined)
    setDraft(undefined)
    setDecision(undefined)
    setError('')
    setResults(undefined)
    setQuery(next)
  })
  const kind = String(values.kind ?? '')
  const text = (key: string) => <label>{t(labels[key])}<Input maxLength={255} value={String(values[key] ?? '')}
    onChange={event => edit(key, event.target.value)} /></label>
  return <>
    <ProjectContentToolbar>
      <h1 className="app-page-title">{t('故事资料')}</h1>
      <StoryQueue projectId={projectId} definitions={definitions} choose={choose} results={results}
        review={review} refresh={() => refreshReviews(n => n + 1)} />
      <StoryUndo projectId={projectId} disabled={dirty || saving || !results} refresh={() => search({})} />
      <Button aria-label={t('新建身份')} type="primary" icon={<PlusOutlined />} disabled={!results || saving} onClick={() => choose()}>{t('新建身份')}</Button>
    </ProjectContentToolbar>
    {removed && <Alert type="success" closable message={removed} onClose={() => setRemoved('')} />}
    {error && <Alert type="error" showIcon message={error} action={!results
      ? <Button onClick={() => { setError(''); setQuery({ ...query, cursor: undefined }) }}>{t('重试')}</Button> : undefined} />}
    {!results && !error && <Spin />}
    <div className={'story-grid' + (detail ? ' story-detail' : '')}>
      <section aria-label={t('身份列表')}>
        <StorySearch fields={results?.fields ?? {}} kinds={kinds} search={search} />
        {results?.empty && !draft && <Empty description={t('尚无故事身份')} />}
        {!results?.empty && page?.status === 'no_match' && <Empty description={t('未找到匹配身份')} />}
        {items.map((item, index) => <button key={item.id} type="button" aria-pressed={selected?.id === item.id} onClick={() => choose(item)}>
          <strong>{item.attributes.display_name}</strong>
          <span>{t(kinds[String(item.attributes.kind ?? '')])} · {item.attributes.identification || item.id}</span>
          {page?.hits?.[index].map(hit => <span key={hit.id}>{hit.value}<AliasContext value={hit.condition} /></span>)}
        </button>)}
        {page?.status === 'limited' && <Alert type="warning" message={t('已达读取上限，结果不完整')} />}
        {page?.previous_cursor && <Button onClick={() => search({ ...query, cursor: page.previous_cursor })}>{t('上一页')}</Button>}
        {page?.next_cursor && <Button onClick={() => search({ ...query, cursor: page.next_cursor })}>{t('下一页')}</Button>}
      </section>
      {draft && <fieldset disabled={saving}>
        <Button className="story-back" onClick={() => transition(() => { showDetail(false); if (!items.length) setDraft(undefined) })}>{t('返回列表')}</Button>
        {selected && <small>{selected.id}</small>}
        <StoryLookup key={selected?.request_id} projectId={projectId} choose={choose} />
        {selected && <StoryMerge key={"merge-" + selected.id} current={selected} disabled={dirty || saving} definitions={definitions}
          saved={item => { open(item); setQuery({ ...query, cursor: undefined }); refreshReviews(n => n + 1) }} />}
        {selected && <StorySplits key={"split-" + selected.id} identity={selected} definitions={definitions} dirty={dirty}
          refresh={item => { open(item); setResults(undefined); setQuery({ ...query, cursor: undefined }); refreshReviews(n => n + 1) }} />}
        {selected && <StoryRemoval key={'remove-' + selected.request_id} current={selected} disabled={dirty || saving}
          saved={receipt => {
            setRemoved([t('已移除身份'), receipt.result.attributes.display_name, receipt.request_id].join(' · '))
            search({ ...query, cursor: undefined })
          }} />}
        {text('display_name')}
        <label>{t('类型')}<select aria-label={t('类型')} value={kind} onChange={event => edit('kind', event.target.value || null)}>
          {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
        </select></label>

        {target !== undefined && selected && <KindPreview definitions={definitions} draft={draft} target={target}
          facts={selected.facts} cancel={() => setTarget(undefined)}
          update={change => { setDraft(change); setTarget(undefined) }} />}
        {text('identification')}
        {text('summary')}
        {['experiences', 'identifying_traits'].map(key => {
          const entries = values[key]
          return <label key={key}>{t(labels[key])}<Input.TextArea aria-label={t(labels[key])} rows={2} placeholder={t('每行一项')}
            value={Array.isArray(entries) ? entries.join('\n') : ''}
            onChange={event => edit(key, event.target.value ? event.target.value.split('\n') : [])} /></label>
        })}
        <StoryAliases draft={draft} change={setDraft} />
        <StoryAttributes key={draft.identity_id + kind} draft={draft} definitions={definitions} update={setDraft} />
        {selected && <StoryRoles identity={selected} draft={draft} change={setDraft} />}
        {selected && <StoryRoleChange key={"roles-" + selected.id} current={selected} disabled={dirty || saving}
          saved={item => { open(item); setQuery({ ...query, cursor: undefined }); refreshReviews(n => n + 1) }} />}
        <Button type="primary" aria-label={t('保存设定')} loading={saving} disabled={!dirty} onClick={() => void save()}>{t('保存设定')}</Button>
        {selected && <details><summary>{t('已保存的创作者决定')}</summary>
          {selected.facts.map(fact => <p key={fact.id}>{t(labels[fact.field] ?? definitions[fact.field]?.label ?? fact.field)} · {
            fact.field === 'kind' ? t(kinds[fact.value ?? '']) : fact.value
          }<AliasContext value={fact.condition} />{fact.statement && fact.statement !== 'affirmed' && ' · ' + t(statements[fact.statement])}<br /><small>{t('人工设定 · 已确认 · 依据有效')}</small><br />
            {[fact.decision_id, ...(fact.sources ?? [])].map(source => <button key={source} type="button" className="story-source" onClick={async () => {
              try {
                const { data } = await api.getStoryDecision({ projectId, requestId: source })
                if (data?.project_id === projectId) setDecision(data)
              } catch (reason) { setError(apiErrorMessage(reason)) }
            }}>{source}</button>)}</p>)}
          {decision && decision.project_id === projectId && <aside role="status">
            <strong>{t('决定时的设定')}</strong>
            {decision.facts.map(fact => <div key={fact.id}>{t(labels[fact.field] ?? definitions[fact.field]?.label ?? fact.field)} · {
              fact.field === 'kind' ? t(kinds[fact.value ?? '']) : fact.value
            }<AliasContext value={fact.condition} /></div>)}
          </aside>}
        </details>}
        {selected && <StoryEvidence key={"evidence-" + selected.id} subject={selected} definitions={definitions} peers={items} reviewed={() => refreshReviews(n => n + 1)} />}
        {selected && <StoryRelations key={selected.id} current={selected} identities={items} review={review} changed={() => refreshReviews(n => n + 1)} />}
      </fieldset>}
    </div>
  </>
}
