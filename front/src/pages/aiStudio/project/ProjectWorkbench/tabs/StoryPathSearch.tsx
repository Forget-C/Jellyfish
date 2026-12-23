import { relationDetails } from './storyRelationDetails'
import type { LocateStep } from './StoryNeighbors'
import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox } from 'antd'
import { useUiText } from '../../../../../uiText'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import {
  type CandidatePage, type DirectQuery, type StoryPaths,
  StudioStoryIdentitiesService as people, StudioStoryRelationsService as relations,
} from '../../../../../services/generated'

const limits = { nodes: '展开身份数', relations: '检查关系数', paths: '返回路径数' }

export function StoryPathSearch({ projectId, query, roles, locate }: {
  locate: LocateStep
  projectId: string; query: DirectQuery; roles: Record<string, string[]>
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState<string | null>()
  const [page, setPage] = useState<CandidatePage>()
  const [peer, setPeer] = useState('')
  const [hops, setHops] = useState(3)
  const [result, setResult] = useState<StoryPaths>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { identity, semantic, category, direction, year_from, year_to } = query
  const [simultaneous, setSimultaneous] = useState(year_from !== null && year_from !== undefined)
  useEffect(() => {
    if (!open) return
    setError('')
    const request = people.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    void request.then(({ data }) => setPage(data?.pages[0])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId, open, cursor])

  function turn(next?: string | null) {
    setPeer('')
    setResult(undefined)
    setPage(undefined)
    setCursor(next)
  }

  async function find() {
    setBusy(true)
    setResult(undefined)
    setError('')
    try {
      const range = simultaneous ? { year_from, year_to } : {}
      const { data } = await relations.findStoryPaths({ projectId, requestBody: {
        identity, semantic, category, direction, peer, hops, simultaneous, ...range,
      } })
      if (!data) throw new Error(t('查询失败，请重新查阅'))
      setResult(data)
    } catch (reason) { setError(apiErrorMessage(reason)) }
    finally { setBusy(false) }
  }

  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('最短路径')}</summary>
    <fieldset disabled={busy}>
      <small>{t('从当前身份出发，沿用关系类型、具体含义和方向。')}</small>
      <label>{t('路径终点')}<select aria-label={t('路径终点')} value={peer} onChange={event => {
        setPeer(event.target.value)
        setResult(undefined)
      }}>
        <option value="">{t('请选择身份')}</option>
        {page?.items?.filter(item => item.id !== identity).map(item =>
          <option key={item.id} value={item.id}>{String(item.attributes.display_name)} · {String(item.attributes.identification ?? '')} · {item.id.slice(0, 8)}</option>)}
      </select></label>
      {page?.previous_cursor && <Button onClick={() => turn(page.previous_cursor)}>{t('上一页')}</Button>}
      {page?.next_cursor && <Button onClick={() => turn(page.next_cursor)}>{t('下一页')}</Button>}
      <label>{t('最多跳数')}<select aria-label={t('最多跳数')} value={hops} onChange={event => {
        setHops(Number(event.target.value))
        setResult(undefined)
      }}>{[1, 2, 3].map(n => <option key={n}>{n}</option>)}</select></label>
      <Checkbox checked={simultaneous} onChange={event => {
        setSimultaneous(event.target.checked)
        setResult(undefined)
        setError('')
      }}>{t('整条路径同时成立')}</Checkbox>
      <small>{simultaneous
        ? t('共同有效年份') + ' · ' + (year_from === null || year_from === undefined ? t('不限') : year_from + ' – ' + year_to)
        : t('各段曾经成立即可，不限剧情年份。')}</small>
      <Button loading={busy} disabled={!peer} onClick={find}>{t('查找路径')}</Button>
      {error && <Alert type="error" message={error} />}
      {result && <div aria-live="polite">
        <small title={result.basis}>{t('读取依据')} · {result.basis.slice(0, 12)}</small>
        {result.reason && <Alert type="warning" message={t(limits[result.reason]) + t('已达上限，结果不完整，请收窄条件。')} />}
        {result.status === 'no_match' && <p>{t('限定范围内没有路径')}</p>}
        {result.status === 'complete' && result.paths.length > 0 && <p>{t('已显示全部最短路径')}</p>}
        {[...result.paths, ...result.uncertain_paths].map((path, index) => <div key={index}>
          <strong>{index < result.paths.length ? t('路径') : t('待核对路径')} {index + 1}</strong>
          {index >= result.paths.length && <div>{t('时间依据不足')}</div>}
          {result.periods[index] && <div>{t('共同有效')} {result.periods[index].year_from} – {result.periods[index].year_to}</div>}
          {path.map(({ relation: edge, reverse }) => {
            const { source_id: source, target_id: target } = edge
            return <details key={edge.id}>
              <summary>{result.names[reverse ? target : source]} → {result.names[reverse ? source : target]} · {t(reverse ? '反向经过' : '正向经过')}</summary>
              <div>{result.names[source]} ({source}) · {t(roles[edge.semantic][0])} → {result.names[target]} ({target})</div>
              <div>{[edge.scope, edge.position, edge.condition, edge.term, ...relationDetails(edge)].filter(Boolean).join(' · ')}</div>
              {(simultaneous || edge.start_year !== null && edge.start_year !== undefined || edge.end_year !== null && edge.end_year !== undefined) && <div>{edge.start_year ?? '?'} – {edge.end_year ?? '?'}</div>}
              <small>{t('关系编号')}</small><div>{edge.id}</div>
              <small>{t('独立设定依据')}</small><div>{edge.evidence}</div>
              {locate(result.basis, edge.id)}
            </details>
          })}
        </div>)}
      </div>}
    </fieldset>
  </details>
}
