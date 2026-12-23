import { relationDetails } from './storyRelationDetails'
import { type ReactNode, useEffect, useState } from 'react'
import { Alert, Checkbox, Input } from 'antd'
import { WorkbenchButton } from '../../../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  type CandidatePage, type CommonNeighbors, type DirectQuery, type NeighborSide,
  StudioStoryIdentitiesService as people, StudioStoryRelationsService as relations,
} from '../../../../../services/generated'

export type LocateStep = (basis: string, relationId: string) => ReactNode

export function StoryNeighbors({ projectId, query, roles, locate }: {
  locate: LocateStep
  projectId: string; query: DirectQuery; roles: Record<string, string[]>
}) {
  const t = useUiText()
  const { identity, category, semantic, direction, year_from, year_to } = query
  const [left, setLeft] = useState<NeighborSide>({ identity, category, semantic, direction })
  const [right, setRight] = useState<NeighborSide>({ identity: '' })
  const [simultaneous, setSimultaneous] = useState(year_from !== null && year_from !== undefined)
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState<string | null>()
  const [page, setPage] = useState<CandidatePage>()
  const [result, setResult] = useState<CommonNeighbors>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    const request = people.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    void request.then(({ data }) => setPage(data?.pages[0])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId, open, cursor])

  function turn(next?: string | null) {
    setRight({ ...right, identity: '' })
    setResult(undefined)
    setPage(undefined)
    setCursor(next)
  }

  async function find(next?: string | null) {
    setBusy(true)
    setError('')
    try {
      const range = simultaneous ? { year_from, year_to } : {}
      const { data } = await relations.findCommonNeighbors({ projectId, requestBody: {
        left, right, simultaneous, ...range, cursor: next,
      } })
      if (!data) throw new Error(t('查询失败，请重新查阅'))
      setResult(data)
    } catch (reason) {
      setResult(undefined)
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }

  function qualifiers(side: NeighborSide, update: (value: NeighborSide) => void, label: string) {
    return <details>
      <summary>{label}</summary>
      {(['position', 'condition', 'scope'] as const).map((key, index) =>
        <label key={key}>{t(['职务', '适用条件', '适用范围'][index])}
          <Input maxLength={255} value={side[key] ?? ''} onChange={e => update({ ...side, [key]: e.target.value || null })} />
        </label>)}
    </details>
  }

  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('共同联系')}</summary>
    <fieldset disabled={busy} onChange={() => { setResult(undefined); setError('') }}>
      <small>{t('当前身份沿用列表的类型、含义和方向。核对同一时期时沿用已查询的年份范围。')}</small>
      {qualifiers(left, setLeft, t('当前身份的限定'))}
      <label>{t('另一身份')}<select aria-label={t('另一身份')} value={right.identity}
        onChange={event => setRight({ ...right, identity: event.target.value })}>
        <option value="">{t('请选择身份')}</option>
        {page?.items?.map(item => <option key={item.id} value={item.id}>
          {String(item.attributes.display_name)} · {String(item.attributes.identification ?? '')} · {item.id.slice(0, 8)}
        </option>)}
      </select></label>
      {page?.previous_cursor && <WorkbenchButton onClick={() => turn(page.previous_cursor)}>{t('上一页')}</WorkbenchButton>}
      {page?.next_cursor && <WorkbenchButton onClick={() => turn(page.next_cursor)}>{t('下一页')}</WorkbenchButton>}
      <label>{t('另一方类型')}<select value={right.category ?? ''}
        onChange={e => setRight({ ...right, category: e.target.value || null })}>
        <option value="">{t('全部类型')}</option>
        <option value="organization">{t('组织关系')}</option>
        <option value="social">{t('社会关系')}</option>
        <option value="kinship">{t('亲属')}</option>
        <option value="ownership">{t('所有与保管')}</option>
        <option value="spatial">{t('空间关系')}</option>
        <option value="composition">{t('组成关系')}</option>
        <option value="other">{t('特殊联系')}</option>
      </select></label>
      <label>{t('另一方含义')}<select value={right.semantic ?? ''}
        onChange={e => setRight({ ...right, semantic: e.target.value || null })}>
        <option value="">{t('全部含义')}</option>
        {Object.entries(roles).map(([key, [a, b]]) =>
          <option key={key} value={key}>{a === b ? t(a) : t(a) + ' → ' + t(b)}</option>)}
      </select></label>
      <label>{t('另一方方向')}<select value={right.direction ?? 'both'}
        onChange={e => setRight({ ...right, direction: e.target.value as NeighborSide['direction'] })}>
        <option value="both">{t('双向查阅')}</option>
        <option value="forward">{t('正向')}</option>
        <option value="reverse">{t('反向')}</option>
      </select></label>
      {qualifiers(right, setRight, t('另一身份的限定'))}
      <Checkbox checked={simultaneous} onChange={e => setSimultaneous(e.target.checked)}>{t('核对同一时期')}</Checkbox>
      <WorkbenchButton loading={busy} disabled={!right.identity} onClick={() => find()}>{t('查找共同联系')}</WorkbenchButton>
      {error && <Alert type="error" message={error} />}
      {result && <div role="region" aria-label={t('共同联系结果')} aria-live="polite">
        <small title={result.basis}>{t('读取依据')} · {result.basis.slice(0, 12)}</small>
        {result.status === 'no_match' && <p>{t('没有共同联系')}</p>}
        {result.reason && <Alert type="warning" message={t('已达查询上限，结果不完整，请收窄条件。')} />}
        {result.items.map(item => <article key={item.left.relation.id + item.right.relation.id}>
          <div>{result.names[item.neighbor]} · {item.neighbor}</div>
          <strong>{item.time_status === 'match' ? t('共同有效') + ' ' + item.year_from + ' – ' + item.year_to
            : t({ historical: '曾有关联', disjoint: '不重叠', unknown: '时间依据不足' }[item.time_status])}</strong>
          {[item.left, item.right].map(({ relation: edge, reverse }, index) => <details key={index}>
            <summary>{result.names[reverse ? edge.target_id : edge.source_id]} · {t(reverse ? '反向' : '正向')} · {t(roles[edge.semantic][reverse ? 1 : 0])}</summary>
            <div>{[edge.scope, edge.position, edge.condition, edge.term, ...relationDetails(edge)].filter(Boolean).join(' · ')}</div>
            <div>{edge.start_year ?? '?'} – {edge.end_year ?? '?'}</div>
            <small>{t('关系编号')}</small><div>{edge.id}</div>
            <small>{t('独立设定依据')}</small><div>{edge.evidence}</div>
            {locate(result.basis, edge.id)}
          </details>)}
        </article>)}
        {result.next_cursor && <WorkbenchButton onClick={() => find(result.next_cursor)}>{t('下一页联系')}</WorkbenchButton>}
      </div>}
    </fieldset>
  </details>
}
