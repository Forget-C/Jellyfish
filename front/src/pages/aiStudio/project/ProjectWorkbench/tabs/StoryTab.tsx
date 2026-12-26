import { ChapterImpacts } from '../../../chapter/components/ChapterImpacts'
import { ChapterProjectDifferences } from '../../../chapter/components/ChapterProjectDifferences'
import { SavedSource } from '../../../chapter/components/SavedSource'
import { useLocation } from 'react-router-dom'
import { useStoryNavigation } from './useStoryNavigation'
import { StoryRemoval } from './StoryRemoval'
import { StoryQueue } from './StoryQueue'
import { ProjectOutline } from './ProjectOutline'
import { StoryUndo } from './StoryUndo'
import { StoryLookup, StoryMerge } from './StoryMerge'
import { StoryEvidence } from './StoryEvidence'
import { StoryRelations } from './StoryRelations'
import { useCallback, useRef, useEffect, useState } from 'react'
import { Alert, Button, Empty, Input, Spin } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { useUiText } from '../../../../../uiText'
import { ApiError, StudioStoryIdentitiesService as api, type StoryIdentity, type CandidateQuery, type CandidateResults, type StoryWrite } from '../../../../../services/generated'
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
  const location = useLocation()
  return <WorkspaceDrafts><StoryEditor key={location.key} projectId={projectId} /></WorkspaceDrafts>
}

function StoryEditor({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [definitions, setDefinitions] = useState<Definitions>({})
  const [results, setResults] = useState<CandidateResults>()
  const [selected, select] = useState<StoryIdentity>()
  const navigation = useStoryNavigation(projectId, !!results, selected?.id)
  const [query, setQuery] = useState<CandidateQuery>(navigation.query)
  const [denied, setDenied] = useState(false)
  const [merged, setMerged] = useState('')
  const [notice, setNotice] = useState('')
  const page = results?.pages[0]
  const items = page?.items ?? []
  const [draft, setDraft] = useState<StoryWrite>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [decision, setDecision] = useState<StoryIdentity>()
  const [target, setTarget] = useState<string>()
  const [review, refreshReviews] = useState(0)
  const [detail, showDetail] = useState(false)

  const deny = useCallback(() => setDenied(true), [])
  // Read the latest editor state on refresh without fetching on every keystroke.
  const editor = useRef({ draft, denied })
  editor.current = { draft, denied }

  function open(item?: StoryIdentity) {
    setDecision(undefined)
    select(item)
    setError('')
    setDraft({ request_id: crypto.randomUUID(), expected_revision: item?.revision ?? 0, identity_id: item?.id,
      statements: item?.statements, alias_conditions: conditions(item), attributes: item?.attributes ?? { display_name: '', kind: null } })
  }

  useEffect(() => {
    const request = api.searchStoryIdentities({ projectId, requestBody: { queries: [query] } })
    let active = true
    const id = navigation.identity
    const targetRequest = id !== null && (!editor.current.draft || editor.current.denied) ? api.getStoryIdentity({ projectId, identityId: id }) : undefined
    void Promise.all([request, targetRequest]).then(([{ data }, response]) => {
      if (!active) return
      if (!data || data.project_id !== projectId) throw new Error()
      const items = data.pages[0]?.items ?? []
      const item = response?.data
      if (targetRequest && (!item || item.project_id !== projectId || item.id !== id)) throw new Error()
      setDefinitions(data.definitions ?? {})
      setResults(data)
      setDenied(false)
      if (editor.current.draft) { setError(''); return }
      if (item?.removed) setNotice(t('该身份已移除，请返回列表重新选择'))
      else if (item?.merged_into) setMerged(item.merged_into)
      else if (item) { open(item); showDetail(true) }
      else if (navigation.action === 'new') { open(); showDetail(true) }
      else if (items.length) open(items.find(row => row.id === navigation.previous) ?? items[0])
    }).catch(reason => {
      if (!active) return
      setResults(undefined)
      if (reason.status === 409 && id && query.cursor) {
        setQuery({ ...query, cursor: undefined })
        return
      }
      if (reason.status === 403) setDenied(true)
      setError(reason.status === 403 ? t('无权读取故事资料')
        : reason.status === 409 ? t('资料或范围已变化，请重新查找')
        : targetRequest && [404, 422].includes(reason.status) ? t('未找到该身份，请返回列表重新选择')
        : t('读取故事资料失败'))
    })
    return () => { active = false; request.cancel(); targetRequest?.cancel() }
  }, [projectId, query, navigation.identity, navigation.action, navigation.previous, t])

  // Recheck access when returning from another window without replacing local edits.
  useEffect(() => {
    if (!results || denied) return
    let pending: ReturnType<typeof api.searchStoryIdentities> | undefined
    function checkAccess() {
      if (pending) return
      const request = api.searchStoryIdentities({ projectId, requestBody: { queries: [{}], limit: 1 } })
      pending = request
      void request.catch(reason => {
        if (!request.isCancelled && reason.status === 403) setDenied(true)
      }).finally(() => { pending = undefined })
    }
    window.addEventListener('focus', checkAccess)
    return () => {
      window.removeEventListener('focus', checkAccess)
      pending?.cancel()
    }
  }, [projectId, results, denied])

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
      if (reason instanceof ApiError && reason.status === 403) setDenied(true)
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
  const choose = (item?: StoryIdentity) => transition(() => {
    if (item && item.id === navigation.identity) showDetail(true)
    else if (item) navigation.visit(query, item.id)
    else navigation.visit(query, undefined, 'new')
  })
  const search = (next: CandidateQuery) => transition(() => navigation.visit(next))
  const kind = String(values.kind ?? '')
  const text = (key: string) => <label>{t(labels[key])}<Input maxLength={255} value={String(values[key] ?? '')}
    onChange={event => edit(key, event.target.value)} /></label>
  if (denied) return <Alert type="error" message={t('无权读取故事资料')}
    action={<Button aria-label={t('重试')} onClick={() => setQuery({ ...query, cursor: undefined })}>{t('重试')}</Button>} />
  return <>
    <ProjectContentToolbar>
      <h1 className="app-page-title">{t('故事资料')}</h1>
      {results && !denied && <ProjectOutline projectId={projectId} />}
      {results && <ChapterProjectDifferences projectId={projectId} />}
      <SavedSource projectId={projectId} />
      <ChapterImpacts projectId={projectId} />
      <StoryQueue projectId={projectId} definitions={definitions} choose={choose} results={results} denied={deny}
        review={review} refresh={() => refreshReviews(n => n + 1)} />
      <StoryUndo projectId={projectId} disabled={dirty || saving || !results} refresh={() => search({})} />
      <Button aria-label={t('新建身份')} type="primary" icon={<PlusOutlined />} disabled={!results || saving} onClick={() => choose()}>{t('新建身份')}</Button>
    </ProjectContentToolbar>
    {results && navigation.action === 'removed' && <Alert type="success" closable message={t('已移除身份')} />}
    {error && <Alert type="error" showIcon message={error} action={!results
      ? <Button aria-label={t('重试')} onClick={() => { setError(''); setQuery({ ...query, cursor: undefined }) }}>{t('重试')}</Button> : undefined} />}
    {merged && <Alert type="info" message={[navigation.identity, t('已合并到主体'), merged].join(' · ')}
      action={<Button onClick={() => transition(() => navigation.visit(query, merged))}>{t('查看当前主体')}</Button>} />}
    {notice && <Alert type="warning" message={notice} />}
    {(notice || merged || (error && !results && navigation.identity)) &&
      <Button onClick={() => search({ ...query, cursor: undefined })}>{t('返回列表')}</Button>}
    {!results && !error && <Spin />}
    <div ref={navigation.grid} className={'story-grid' + (detail ? ' story-detail' : '')}>
      <section aria-label={t('身份列表')}>
        <StorySearch initial={query} fields={results?.fields ?? {}} kinds={kinds} search={search} />
        {results?.empty && !draft && <Empty description={t('尚无故事身份')} />}
        {!results?.empty && page?.status === 'no_match' && <Empty description={t('未找到匹配身份')} />}
        {items.map((item, index) => <button data-identity={item.id} key={item.id} type="button" aria-pressed={selected?.id === item.id} onClick={() => choose(item)}>
          <strong>{item.attributes.display_name}</strong>
          <span>{t(kinds[String(item.attributes.kind ?? '')])} · {item.attributes.identification || item.id}</span>
          {page?.hits?.[index].map(hit => <span key={hit.id}>{hit.value}<AliasContext value={hit.condition} /></span>)}
        </button>)}
        {page?.status === 'limited' && <Alert type="warning" message={t('已达读取上限，结果不完整')} />}
        {page?.previous_cursor && <Button onClick={() => search({ ...query, cursor: page.previous_cursor })}>{t('上一页')}</Button>}
        {page?.next_cursor && <Button onClick={() => search({ ...query, cursor: page.next_cursor })}>{t('下一页')}</Button>}
      </section>
      {draft && <fieldset disabled={saving}>
        <Button className="story-back" onClick={() => search(query)}>{t('返回列表')}</Button>
        {selected && <small>{selected.id}</small>}
        <StoryLookup key={selected?.request_id} projectId={projectId} choose={choose} />
        {selected && <StoryMerge key={"merge-" + selected.id} current={selected} disabled={dirty || saving} definitions={definitions}
          saved={item => { open(item); setQuery({ ...query, cursor: undefined }); refreshReviews(n => n + 1) }} />}
        {selected && <StorySplits key={"split-" + selected.id} identity={selected} definitions={definitions} dirty={dirty}
          refresh={item => { open(item); setResults(undefined); setQuery({ ...query, cursor: undefined }); refreshReviews(n => n + 1) }} />}
        {selected && <StoryRemoval key={'remove-' + selected.request_id} current={selected} disabled={dirty || saving}
          saved={() => navigation.visit({ ...query, cursor: undefined }, undefined, 'removed')} />}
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
