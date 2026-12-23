import { StoryChanges } from './StoryChanges'
import { StoryNeighbors } from './StoryNeighbors'
import { StoryPathSearch } from './StoryPathSearch'
import { StoryGraph, relationTime } from './StoryGraph'
import { StoryEvidence } from './StoryEvidence'
import { type Dispatch, type SetStateAction, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  StudioStoryIdentitiesService as people, type CandidatePage,
  ApiError, type DirectQuery, StudioStoryRelationsService as api, type StoryIdentity, type StoryRelation, type RelationWrite, type DirectRelations,
} from '../../../../../services/generated'
import { useWorkspaceDraft } from '../../../directing/WorkspaceDrafts'

const social = new Set(['mentor', 'partner'])
const organization: Record<string, string> = { member: '成员', employed: '任职', subordinate: '组织隶属' }
const stable: Record<string, string> = {
  owns: '拥有', holds: '持有', keeps: '保管', uses: '使用', manages: '管理', controls: '控制',
  located: '位于', adjacent: '相邻', part_of: '部件组成', special: '特殊联系（有向）', special_pair: '特殊联系（对称）',
}
function savedQuery(key: string, identity: string): DirectQuery {
  try {
    const { semantic, category, direction, year_from, year_to } = JSON.parse(sessionStorage.getItem(key) || '{}')
    return { identity, semantic, category, direction, year_from, year_to, limit: 5 }
  } catch { return { identity, limit: 5 } }
}

type Investigation = { button: HTMLButtonElement; relationId: string }

/** A removed step can no longer own the preview or receive return focus. */
function StepLink({ relationId, select }: {
  relationId: string; select: Dispatch<SetStateAction<Investigation | undefined>>
}) {
  const t = useUiText()
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = ref.current
    return () => select(current => current?.button === button ? undefined : current)
  }, [select])
  return <button ref={ref} type="button" className="story-source"
    onClick={event => select({ button: event.currentTarget, relationId })}>{t('在图谱查看关系')}</button>
}

export function StoryRelations({ current, identities: visible, review, changed }: { changed: () => void; review: number; current: StoryIdentity; identities: StoryIdentity[] }) {
  const t = useUiText()
  const { id, project_id: projectId } = current
  const [paused, setPaused] = useState(false)
  const [node, setNode] = useState(id)
  const [previewEdge, setPreviewEdge] = useState<string>()
  const [display, setDisplay] = useState<DirectRelations>()
  const [origin, setOrigin] = useState<Investigation>()
  const [graph, setGraph] = useState(false)
  const [result, setResult] = useState<DirectRelations>()
  const [draft, setDraft] = useState<RelationWrite>()
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const storage = 'story-relations:' + projectId + ':' + id
  const [query, setQuery] = useState(() => savedQuery(storage, id))
  const [start, setStart] = useState(query.year_from ?? null)
  const [end, setEnd] = useState(query.year_to ?? null)
  const validRange = start === null && end === null ||
    start !== null && end !== null && start <= end && [start, end].every(year => Number.isInteger(year) && Math.abs(year) <= 999999)
  const [readError, setReadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [receipt, setReceipt] = useState<StoryRelation>()
  function filter(patch: Partial<DirectQuery> = {}) {
    setOrigin(undefined)
    setPreviewEdge(undefined)
    setQuery({ ...query, cursor: undefined, ...patch })
  }
  useEffect(() => {
    let active = true
    setLoading(true)
    setReadError('')
    const request = (paused ? api.pausedStoryRelations : api.queryStoryRelations)({ projectId, requestBody: query })
    void request.then(({ data }) => {
      if (!active) return
      if (!data) throw new Error()
      try { sessionStorage.setItem(storage, JSON.stringify(query)) } catch { /* Storage may be disabled. */ }
      setResult(old => query.cursor && old && old.basis === data.basis
        ? { ...data, time_status: { ...old.time_status, ...data.time_status }, items: [...old.items, ...data.items], names: { ...old.names, ...data.names } }
        : data)
    }).catch(reason => {
      if (!active) return
      const status = reason instanceof ApiError ? reason.status : undefined
      setReadError(status === 409 ? t('读取依据已变化，请重新查阅')
        : status === 403 ? t('无权查阅此关系') : t('查询失败，请重新查阅'))
      if (status === 403 || status === 404) setResult(undefined)
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false; request.cancel() }
  }, [projectId, query, storage, paused, review, t])

  // The identity list may be filtered to the current person. Page the picker
  // independently and retain the selected endpoint across page changes.
  const [page, setPage] = useState<CandidatePage>()
  const [cursor, setCursor] = useState<string | null>()
  const editing = !!draft
  useEffect(() => {
    if (!editing) return
    const request = people.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    void request.then(({ data }) => setPage(data?.pages[0])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId, editing, cursor])
  const [picked, setPicked] = useState<StoryIdentity>()
  const identities = [current, ...visible, ...(page?.items ?? []), ...(picked ? [picked] : [])]

  function open(item?: StoryRelation, semantic: RelationWrite['semantic'] = 'unspecified_kin') {
    setOrigin(undefined)
    setPreviewEdge(undefined)
    setNode(id)
    setReceipt(item)
    setPicked(undefined)
    setCursor(undefined)
    setDirty(false)
    setError('')
    setDraft({ request_id: crypto.randomUUID(), expected_revision: item?.revision ?? 0, relation_id: item?.id,
      source_id: item?.source_id ?? id, target_id: item?.target_id ?? '', semantic: item?.semantic ?? semantic,
      share: item?.share, name: item?.name, source_role: item?.source_role, target_role: item?.target_role, role: item?.role,
      position: item?.position, start_year: item?.start_year, end_year: item?.end_year, condition: item?.condition,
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
      const { data } = await api.saveStoryRelation({ projectId, requestBody: { ...draft, reusable: stable[draft.semantic] ? true : undefined } })
      if (!data || data.project_id !== projectId || data.request_id !== draft.request_id) throw new Error(t('未收到保存回执'))
      changed()
      filter()
      open(data)
      return true
    } catch (reason) {
      setError(apiErrorMessage(reason))
      return false
    } finally { setBusy(false) }
  }
  const transition = useWorkspaceDraft({ name: t('故事关系'), dirty, busy, save, discard: () => {
    setDraft(undefined)
    setDirty(false)
  } })
  const selectedRow = useRef<HTMLButtonElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const focusRequested = useRef(false)
  function selectRelation(item: StoryRelation) {
    transition(() => {
      focusRequested.current = graph
      open(item)
    })
  }
  useLayoutEffect(() => {
    if (!focusRequested.current) return
    focusRequested.current = false
    preview.current?.focus()
  }, [draft, previewEdge])
  function locate(basis: string, relationId: string) {
    if (!graph || !display) return null
    if (display.basis !== basis) return <small>{t('读取依据已变化，请重新查阅')}</small>
    if (!display.items.some(item => item.id === relationId)) return <small>{t('关系超出当前图谱显示范围')}</small>
    return <StepLink key={relationId} relationId={relationId} select={setOrigin} />
  }
  useLayoutEffect(() => {
    if (origin) preview.current?.focus()
  }, [origin])
  const retry = <Button disabled={loading} onClick={() => filter()}>{t('重新查阅')}</Button>
  if (!result) return readError ? <><Alert type="error" message={readError} />{retry}</> : null
  const name = (key: string) => String(result.names[key] ?? identities.find(item => item.id === key)?.attributes.display_name ?? key)
  const reading = (from: string, to: string, role: string) => t('{{from}}是{{to}}的{{role}}', {
    from: name(from), to: name(to), role: t(role),
  })
  const other = draft?.source_id === id ? 'target_id' : 'source_id'
  const choices = (page?.items ?? []).filter(item => item.id !== id)
  const retained = identities.find(item => item.id === draft?.[other])
  if (retained && !choices.some(item => item.id === retained.id)) choices.unshift(retained)
  const rolesFor = (edge: RelationWrite | StoryRelation) => [
    edge.source_role || edge.role || result.roles[edge.semantic][0],
    edge.target_role || edge.role || result.roles[edge.semantic][1],
  ]
  const roles = draft ? rolesFor(draft) : []
  const isStable = draft && !!stable[draft.semantic]
  const special = draft?.semantic === 'special' || draft?.semantic === 'special_pair'
  const incomplete = special && (!draft.name?.trim() || !draft.condition?.trim() ||
    (draft.semantic === 'special_pair' ? !draft.role?.trim() : !draft.source_role?.trim() || !draft.target_role?.trim()))
  const org = draft && !!organization[draft.semantic]
  const isSocial = draft && social.has(draft.semantic)
  const label = isStable ? '稳定联系' : org ? '组织关系' : isSocial ? '社会关系' : '亲属关系'
  const unusual = !isStable && identities.some(item => [draft?.source_id, draft?.target_id].includes(item.id) &&
    item.attributes.kind && !(org && (item.id === draft?.target_id || draft?.semantic === 'subordinate')
      ? ['group'] : ['person', 'creature']).includes(String(item.attributes.kind)))
  return <fieldset className="story-relations" disabled={busy}>
    <strong>{t('故事关系')}</strong>
    {!draft && error && <Alert type="error" message={error} />}
    <label>{t('关系类型')}<select aria-label={t('关系类型')} value={query.category ?? ''}
      onChange={e => filter({ category: e.target.value || null })}>
      <option value="">{t('全部类型')}</option>
      <option value="organization">{t('组织关系')}</option>
      <option value="social">{t('社会关系')}</option>
      <option value="kinship">{t('亲属')}</option>
      <option value="ownership">{t('所有与保管')}</option>
      <option value="spatial">{t('空间关系')}</option>
      <option value="composition">{t('组成关系')}</option>
      <option value="other">{t('特殊联系')}</option>
    </select></label>
    <label>{t('具体含义')}<select aria-label={t('具体含义')} value={query.semantic ?? ''}
      onChange={e => filter({ semantic: e.target.value || null })}>
      <option value="">{t('全部含义')}</option>
      {Object.entries(result.roles).map(([key, [left, right]]) =>
        <option key={key} value={key}>{stable[key] || organization[key] ? t(stable[key] || organization[key]) : left === right ? t(left) : t(left) + ' → ' + t(right)}</option>)}
    </select></label>
    <label>{t('关系方向')}<select aria-label={t('关系方向')} value={query.direction ?? 'both'}
      onChange={e => filter({ direction: e.target.value as DirectQuery['direction'] })}>
      <option value="both">{t('双向查阅')}</option>
      <option value="forward">{t('正向')}</option>
      <option value="reverse">{t('反向')}</option>
    </select></label>
    <div className="story-alias">
      <label>{t('查询起年')}<Input type="number" value={start ?? ''}
        onChange={e => setStart(e.target.value ? Number(e.target.value) : null)} /></label>
      <label>{t('查询止年')}<Input type="number" value={end ?? ''}
        onChange={e => setEnd(e.target.value ? Number(e.target.value) : null)} /></label>
    </div>
    {!validRange && <small>{t('请填写完整且顺序正确的剧情年份范围')}</small>}
    <Button disabled={!validRange} onClick={() => filter({ year_from: start, year_to: end })}>{t('查询关系')}</Button>
    {retry}
    <Button onClick={() => { setPaused(!paused); filter() }}>{t(paused ? '返回正式关系' : '查阅暂停关系')}</Button>
    {paused && <small>{t('暂停关系仅供核对，请检查关系事实及两端身份成立依据。')}</small>}
    {!paused && !draft && !loading && !readError && <StoryNeighbors key={"neighbors:" + JSON.stringify(query)} projectId={projectId} query={query} roles={result.roles} locate={locate} />}
    {!paused && !draft && !loading && !readError && <StoryPathSearch key={"paths:" + JSON.stringify(query)} projectId={projectId} query={query} roles={result.roles} locate={locate} />}
    {!paused && !draft && <StoryChanges projectId={projectId} relations={result} refresh={() => { changed(); filter() }} />}
    {loading ? <small>{t('查阅中')}</small> : readError ? <Alert type="error" message={readError} /> : <>
    <small>{t('剧情年份（含首尾）')} · {query.year_from === null || query.year_from === undefined ? t('不限') : query.year_from + ' – ' + query.year_to}</small>
    <small title={result.basis}>{t('读取依据')} · {result.basis.slice(0, 12)}</small>
    <small aria-live="polite">{result.status === 'no_match' ? t('没有匹配的关系')
      : result.status === 'complete' ? t('已查到 {{count}} 条关系，已全部显示', { count: result.items.length })
      : t('已查到 {{count}} 条关系', { count: result.items.length })}</small>
    {!paused && <Button aria-expanded={graph} onClick={() => setGraph(!graph)}>{t(graph ? '收起关系图谱' : '打开关系图谱')}</Button>}
    {!paused && graph && <StoryGraph query={query} current={current} result={result} node={node} relation={origin?.relationId ?? receipt?.id ?? previewEdge}
      onNode={(key, edge) => transition(() => {
        focusRequested.current = !!edge
        setOrigin(undefined)
        setPreviewEdge(edge)
        setNode(key)
        setReceipt(undefined)
        setDraft(undefined)
        setDirty(false)
      })}
      onRelation={selectRelation} preview={preview} onDisplay={setDisplay} investigating={!!origin}
      onReturn={() => (origin?.button ?? selectedRow.current)?.focus()} />}
    {result.items.map(item => {
      const forward = item.source_id === id
      const peer = forward ? item.target_id : item.source_id
      return <button key={item.id} type="button" className="story-source" ref={receipt?.id === item.id ? selectedRow : undefined}
        aria-pressed={receipt?.id === item.id} onClick={() => selectRelation(item)}>
        {reading(peer, id, rolesFor(item)[forward ? 1 : 0])} · {item.scope}
        {graph && <small> · {item.id}</small>}
        {item.kinship_type && ' · ' + item.kinship_type}
        {item.name && ' · ' + item.name}
        {item.share && ' · ' + item.share}
        {item.position && ' · ' + item.position}
        {item.condition && ' · ' + item.condition}
        {(item.start_year !== null && item.start_year !== undefined || item.end_year !== null && item.end_year !== undefined || query.year_from !== null && query.year_from !== undefined) &&
          ' · ' + (item.start_year ?? '?') + ' – ' + (item.end_year ?? '?')}
        {result.time_status[item.id] && ' · ' + t(relationTime[result.time_status[item.id]])}
      </button>
    })}
    {result.next_cursor && <Button onClick={() => filter({ cursor: result.next_cursor })}>{t('更多关系')}</Button>}
    {result.status === 'limited' && <Alert type="warning" message={t('已达关系读取上限，结果不完整，请缩小筛选范围')} />}
    </>}
    <Button onClick={() => transition(() => open())}>{t('新建亲属关系')}</Button>
    <Button onClick={() => transition(() => open(undefined, 'partner'))}>{t('新建社会关系')}</Button>
    <Button onClick={() => transition(() => open(undefined, 'employed'))}>{t('新建组织关系')}</Button>
    <Button onClick={() => transition(() => open(undefined, 'owns'))}>{t('新建稳定联系')}</Button>
    {draft && <>
      {receipt?.evidence_start && <small>{t('已在原关系上补充独立依据')}</small>}
      {receipt && <StoryEvidence key={receipt.id} subject={receipt} roles={result.roles} reviewed={changed} />}
      {receipt && <small>{t('原始设定')} · {receipt.id} · {receipt.request_id}</small>}
      <label>{t('另一端身份')}<select aria-label={t('另一端身份')} value={draft[other]}
        onChange={event => {
          setPicked(choices.find(item => item.id === event.target.value))
          edit({ [other]: event.target.value })
        }}>
        <option value="">{t('请选择身份')}</option>
        {draft[other] && !retained && <option value={draft[other]}>{name(draft[other])}</option>}
        {choices.map(item => <option key={item.id} value={item.id}>
          {name(item.id)} · {item.attributes.identification || item.id}
        </option>)}
      </select></label>
      {page?.previous_cursor && <Button onClick={() => setCursor(page.previous_cursor)}>{t('上一页')}</Button>}
      {page?.next_cursor && <Button onClick={() => setCursor(page.next_cursor)}>{t('下一页')}</Button>}
      {page?.status === 'limited' && <Alert type="warning" message={t('已达读取上限，结果不完整')} />}
      <label>{t(label)}<select aria-label={t(label)} value={draft.semantic}
        onChange={event => edit({ semantic: event.target.value as RelationWrite['semantic'], position: null,
          share: null, name: null, source_role: null, target_role: null, role: null })}>
        {Object.entries(result.roles).filter(([key]) => !!stable[key] === isStable && !!organization[key] === org && social.has(key) === isSocial).map(([key, [left, right]]) =>
          <option key={key} value={key}>{stable[key] || organization[key] ? t(stable[key] || organization[key]) : left === right ? t(left) : t(left) + ' → ' + t(right)}</option>)}
      </select></label>
      {draft[other] && <div aria-live="polite">
        <div>{reading(draft.source_id, draft.target_id, roles[0])}</div>
        <div>{reading(draft.target_id, draft.source_id, roles[1])}</div>
      </div>}
      <Button disabled={!draft[other]} onClick={() => edit({ source_id: draft.target_id, target_id: draft.source_id })}>
        {t('交换端点')}
      </Button>
      {draft.semantic === 'mentor' && <small>{t('交换端点会改变导师和学生的职责，请核对双方读法。')}</small>}
      {unusual && <Alert type="warning" message={t('此类型组合少见，请核对设定')} />}
      {draft.semantic === 'employed' && <label>{t('职务')}<Input maxLength={255} value={draft.position ?? ''}
        onChange={e => edit({ position: e.target.value || null })} /></label>}
      {isStable && <small>{t('共同所有请逐方留据，份额未知留空。保管、递交和人物说法不能证明所有权。临时放置、佩戴、携带、一次使用与摄影构图请留在章节。')}</small>}
      {draft.semantic === 'owns' && <label>{t('已知份额')}<Input maxLength={255} value={draft.share ?? ''}
        onChange={e => edit({ share: e.target.value || null })} /></label>}
      {special && <>
        <label>{t('联系名称')}<Input maxLength={255} value={draft.name ?? ''} onChange={e => edit({ name: e.target.value })} /></label>
        {draft.semantic === 'special_pair'
          ? <label>{t('双方作用')}<Input maxLength={255} value={draft.role ?? ''} onChange={e => edit({ role: e.target.value })} /></label>
          : <>
            <label>{t('起点作用')}<Input maxLength={255} value={draft.source_role ?? ''} onChange={e => edit({ source_role: e.target.value })} /></label>
            <label>{t('终点作用')}<Input maxLength={255} value={draft.target_role ?? ''} onChange={e => edit({ target_role: e.target.value })} /></label>
          </>}
        <small>{t('请填写具体联系、双方作用、叙事条件和出处。未知联系请留待核对。')}</small>
      </>}
      {!isStable && !org && !isSocial && <>
        <small>{t('只记录确定的亲属关系。仅有称呼不能确立亲属关系，亲等未知时选择亲属未细分。')}</small>
        <label>{t('原始称呼')}<Input maxLength={255} value={draft.term ?? ''} onChange={e => edit({ term: e.target.value || null })} /></label>
        <label>{t('亲属细节')}<Input maxLength={255} value={draft.kinship_type ?? ''} placeholder={t('如收养、继亲')}
          onChange={e => edit({ kinship_type: e.target.value || null })} /></label>
      </>}
      <small>{t('剧情年份含首尾，未知留空。')}{draft.semantic === 'employed' && t('再次任职请新建关系。')}</small>
      <div className="story-alias">
        <label>{t('剧情开始年')}<Input type="number" value={draft.start_year ?? ''}
          onChange={e => edit({ start_year: e.target.value ? Number(e.target.value) : null })} /></label>
        <label>{t('剧情结束年')}<Input type="number" value={draft.end_year ?? ''}
          onChange={e => edit({ end_year: e.target.value ? Number(e.target.value) : null })} /></label>
      </div>
      <label>{t('叙事条件')}<Input maxLength={255} value={draft.condition ?? ''}
        onChange={e => edit({ condition: e.target.value || null })} /></label>
      <label>{t('适用范围')}<Input maxLength={255} value={draft.scope} onChange={e => edit({ scope: e.target.value })} /></label>
      <label>{t('独立设定依据')}<Input.TextArea aria-label={t('独立设定依据')} maxLength={255} value={draft.evidence} onChange={e => edit({ evidence: e.target.value })} /></label>
      <Checkbox checked={draft.confirmed_setting} onChange={e => edit({ confirmed_setting: e.target.checked })}>
        {t(isStable ? '确认长期或跨章适用的独立设定' : org ? '确认独立组织设定' : isSocial ? '确认独立社会关系设定' : '确认独立亲属设定')}
      </Checkbox>
      {error && <Alert type="error" message={error} />}
      <Button type="primary" disabled={incomplete || !draft.confirmed_setting || !draft[other] || !draft.scope.trim() || !draft.evidence.trim()}
        loading={busy} onClick={() => void save()}>{t('保存关系')}</Button>
    </>}
  </fieldset>
}
