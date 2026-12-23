import { StoryEvidence } from './StoryEvidence'
import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryIdentitiesService as people, type CandidatePage,
  StudioStoryRelationsService as api, type StoryIdentity, type StoryRelation, type RelationWrite, type DirectRelations,
} from '../../../../../services/generated'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'

export function StoryRelations({ current, identities: visible }: { current: StoryIdentity; identities: StoryIdentity[] }) {
  const t = useUiText()
  const { id, project_id: projectId } = current
  const [result, setResult] = useState<DirectRelations>()
  const [draft, setDraft] = useState<RelationWrite>()
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const request = api.directStoryRelations({ projectId, identity: id })
    void request.then(({ data }) => {
      if (!data) throw new Error(t('读取故事资料失败'))
      setResult(data)
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, id])

  // The identity list may be filtered to the current person. Page the picker
  // independently and retain the selected endpoint across page changes.
  const [page, setPage] = useState<CandidatePage>()
  const [cursor, setCursor] = useState<string | null>()
  const [peers, setPeers] = useState<StoryIdentity[]>([])
  const editing = !!draft
  useEffect(() => {
    if (!editing) return
    const request = people.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    void request.then(({ data }) => setPage(data?.pages[0])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId, editing, cursor])
  useEffect(() => {
    if (!result) return
    const missing = new Set(result.items.map(item => item.source_id === id ? item.target_id : item.source_id))
    for (const item of visible) missing.delete(item.id)
    const requests = [...missing].map(identityId => people.getStoryIdentity({ projectId, identityId }))
    void Promise.all(requests).then(rows => setPeers(rows.flatMap(row => row.data ?? []))).catch(reason => {
      if (!requests.some(request => request.isCancelled)) setError(apiErrorMessage(reason))
    })
    return () => requests.forEach(request => request.cancel())
  }, [result, projectId, id, visible])
  const [picked, setPicked] = useState<StoryIdentity>()
  const identities = [current, ...visible, ...peers, ...(page?.items ?? []), ...(picked ? [picked] : [])]

  function open(item?: StoryRelation) {
    setPicked(undefined)
    setCursor(undefined)
    setDirty(false)
    setError('')
    setDraft({ request_id: crypto.randomUUID(), expected_revision: item?.revision ?? 0, relation_id: item?.id,
      source_id: item?.source_id ?? id, target_id: item?.target_id ?? '', semantic: item?.semantic ?? 'unspecified_kin',
      term: item?.term, kinship_type: item?.kinship_type, scope: item?.scope ?? '', evidence: item?.evidence ?? '',
      confirmed_setting: false })
  }
  function edit(patch: Partial<RelationWrite>) {
    if (!draft) return
    setDraft({ ...draft, confirmed_setting: false, ...patch, request_id: crypto.randomUUID() })
    setDirty(true)
    setError('')
  }
  async function save() {
    if (!draft || !result || busy) return false
    setBusy(true)
    try {
      const { data } = await api.saveStoryRelation({ projectId, requestBody: draft })
      if (!data || data.project_id !== projectId || data.request_id !== draft.request_id) throw new Error(t('未收到保存回执'))
      setResult({ ...result, items: [...result.items.filter(item => item.id !== data.id), data] })
      open(data)
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally { setBusy(false) }
  }
  const transition = useWorkspaceDraft({ name: t('亲属关系'), dirty, busy, save, discard: () => {
    setDraft(undefined)
    setDirty(false)
  } })
  if (!result) return error ? <Alert type="error" message={error} /> : null
  const name = (key: string) => String(identities.find(item => item.id === key)?.attributes.display_name ?? key)
  const reading = (from: string, to: string, role: string) => t('{{from}}是{{to}}的{{role}}', {
    from: name(from), to: name(to), role: t(role),
  })
  const other = draft?.source_id === id ? 'target_id' : 'source_id'
  const choices = (page?.items ?? []).filter(item => item.id !== id)
  const retained = identities.find(item => item.id === draft?.[other])
  if (retained && !choices.some(item => item.id === retained.id)) choices.unshift(retained)
  const roles = draft ? result.roles[draft.semantic] : []
  const receipt = result.items.find(item => item.id === draft?.relation_id)
  const unusual = identities.some(item => [draft?.source_id, draft?.target_id].includes(item.id) &&
    item.attributes.kind && !['person', 'creature'].includes(String(item.attributes.kind)))
  return <fieldset className="story-relations" disabled={busy}>
    <strong>{t('亲属关系')}</strong>
    {!draft && error && <Alert type="error" message={error} />}
    {result.items.map(item => {
      const forward = item.source_id === id
      const peer = forward ? item.target_id : item.source_id
      return <button key={item.id} type="button" className="story-source" onClick={() => transition(() => open(item))}>
        {reading(peer, id, result.roles[item.semantic][forward ? 1 : 0])} · {item.scope}
      </button>
    })}
    <Button onClick={() => transition(() => open())}>{t('新建亲属关系')}</Button>
    {draft && <>
      {receipt && <StoryEvidence key={receipt.id} subject={receipt} roles={result.roles} />}
      {receipt && <small>{t('人工设定 · 已确认 · 依据有效')} · {receipt.id} · {receipt.request_id}</small>}
      <label>{t('另一端身份')}<select aria-label={t('另一端身份')} value={draft[other]}
        onChange={event => {
          setPicked(choices.find(item => item.id === event.target.value))
          edit({ [other]: event.target.value })
        }}>
        <option value="">{t('请选择身份')}</option>
        {choices.map(item => <option key={item.id} value={item.id}>
          {name(item.id)} · {item.attributes.identification || item.id}
        </option>)}
      </select></label>
      {page?.previous_cursor && <Button onClick={() => setCursor(page.previous_cursor)}>{t('上一页')}</Button>}
      {page?.next_cursor && <Button onClick={() => setCursor(page.next_cursor)}>{t('下一页')}</Button>}
      {page?.status === 'limited' && <Alert type="warning" message={t('已达读取上限，结果不完整')} />}
      <label>{t('亲属关系')}<select aria-label={t('亲属关系')} value={draft.semantic}
        onChange={event => edit({ semantic: event.target.value as RelationWrite['semantic'] })}>
        {Object.entries(result.roles).map(([key, [left, right]]) =>
          <option key={key} value={key}>{left === right ? t(left) : t(left) + ' → ' + t(right)}</option>)}
      </select></label>
      {draft[other] && <div aria-live="polite">
        <div>{reading(draft.source_id, draft.target_id, roles[0])}</div>
        <div>{reading(draft.target_id, draft.source_id, roles[1])}</div>
      </div>}
      <Button disabled={!draft[other]} onClick={() => edit({ source_id: draft.target_id, target_id: draft.source_id })}>
        {t('交换端点')}
      </Button>
      {unusual && <Alert type="warning" message={t('此类型组合少见，请核对设定')} />}
      <small>{t('只记录确定的亲属关系。仅有称呼不能确立亲属关系，亲等未知时选择亲属未细分。')}</small>
      <label>{t('原始称呼')}<Input maxLength={255} value={draft.term ?? ''} onChange={e => edit({ term: e.target.value || null })} /></label>
      <label>{t('亲属细节')}<Input maxLength={255} value={draft.kinship_type ?? ''} placeholder={t('如收养、继亲')}
        onChange={e => edit({ kinship_type: e.target.value || null })} /></label>
      <label>{t('适用范围')}<Input maxLength={255} value={draft.scope} onChange={e => edit({ scope: e.target.value })} /></label>
      <label>{t('独立设定依据')}<Input.TextArea aria-label={t('独立设定依据')} maxLength={255} value={draft.evidence} onChange={e => edit({ evidence: e.target.value })} /></label>
      <Checkbox checked={draft.confirmed_setting} onChange={e => edit({ confirmed_setting: e.target.checked })}>
        {t('确认独立亲属设定')}
      </Checkbox>
      {error && <Alert type="error" message={error} />}
      <Button type="primary" disabled={!draft.confirmed_setting || !draft[other] || !draft.scope.trim() || !draft.evidence.trim()}
        loading={busy} onClick={() => void save()}>{t('保存关系')}</Button>
    </>}
  </fieldset>
}
