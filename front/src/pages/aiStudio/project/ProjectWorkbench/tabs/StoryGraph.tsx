import { relationDetails } from './storyRelationDetails'
import { type RefObject, useMemo, useEffect, useRef, useState } from 'react'
import type { Graph, IElementEvent } from '@antv/g6'
import { Alert, Button } from 'antd'
import { StudioStoryIdentitiesService as api, StudioStoryRelationsService, type CandidatePage, type DirectQuery, type DirectRelations, type StoryIdentity, type StoryRelation } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

export const relationTime = { match: '明确匹配', disjoint: '不重叠', unknown: '时间依据不足' }

const kinds: Record<string, [string, string]> = {
  person: ['人物', 'M8 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M4 21a8 8 0 0 1 16 0'],
  group: ['群体或组织', 'M6 4h12v16H6z M10 8h4m-4 4h4m-2 4v4'],
  creature: ['生物', 'M4 4l6 4h4l6-4v10a8 8 0 0 1-16 0z M9 13v1m6-1v1'],
  place: ['场所', 'M12 22C0 10 5 3 12 3s12 7 0 19 M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0'],
  object: ['物件', 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5m-9 5v10'],
  other: ['其他独立存在', 'M12 2l10 10-10 10L2 12z'],
  '': ['待定', 'M7 8a5 5 0 1 1 7 5q-2 1-2 3m0 3v2'],
}
const kind = (person: StoryIdentity) => kinds[String(person.attributes.kind)] ?? kinds['']
const short = (text: string) => Array.from(text).length > 10 ? Array.from(text).slice(0, 9).join('') + '…' : text
type Props = {
  query: DirectQuery
  current: StoryIdentity
  result: DirectRelations
  node: string
  relation?: string
  preview: RefObject<HTMLDivElement>
  onReturn: () => void
  onDisplay: (data?: DirectRelations) => void
  investigating: boolean
  onRelation: (item: StoryRelation) => void
  onNode: (id: string, previewEdge?: string) => void
}

// Bound the canvas independently of server pagination and scan limits.
const maxPeople = 30
const maxEdges = 60

type View = { people: StoryIdentity[]; result: DirectRelations; anchor: string }

/** Only append authorized pages from the same reading basis. */
async function expand(view: View, query: DirectQuery, anchor: string, signal: AbortSignal): Promise<View> {
  const projectId = view.people[0].project_id
  const people = new Map(view.people.map(item => [item.id, item]))
  const edges = new Map(view.result.items.map(item => [item.id, item]))
  const names = { ...view.result.names }
  const time_status = { ...view.result.time_status }
  let cursor
  do {
    const { data }: { data?: DirectRelations | null } = await StudioStoryRelationsService.queryStoryRelations({
      projectId, requestBody: { ...query, identity: anchor, cursor, limit: 20 },
    })
    signal.throwIfAborted()
    if (!data || data.basis !== view.result.basis) throw new Error()
    for (const item of data.items) edges.set(item.id, item)
    Object.assign(names, data.names)
    Object.assign(time_status, data.time_status)
    if (data.status === 'limited') throw new RangeError('query')
    if (edges.size > maxEdges) throw new RangeError()
    cursor = data.next_cursor
  } while (cursor)
  const ids = new Set([...edges.values()].flatMap(edge => [edge.source_id, edge.target_id]))
  const missing = [...ids].filter(id => !people.has(id))
  if (missing.length + people.size > maxPeople) throw new RangeError()
  const rows = await Promise.all(missing.map(identityId => api.getStoryIdentity({ projectId, identityId })))
  for (const { data } of rows) {
    if (!data) throw new Error()
    people.set(data.id, data)
  }
  return { people: [...people.values()], result: { ...view.result, items: [...edges.values()], names, time_status }, anchor }
}

/** Include disconnected identities. Never publish a partial traversal as the whole graph. */
async function fullGraph(local: View, query: DirectQuery, signal: AbortSignal) {
  const projectId = local.people[0].project_id
  const people: StoryIdentity[] = []
  let cursor
  do {
    const response = await api.searchStoryIdentities({ projectId, requestBody: { queries: [{ cursor }], limit: 20 } })
    signal.throwIfAborted()
    const page: CandidatePage | undefined = response.data?.pages[0]
    if (!page?.items) throw new Error()
    people.push(...page.items)
    if (page.status === 'limited') throw new RangeError('query')
    if (people.length > maxPeople) throw new RangeError()
    cursor = page.next_cursor
  } while (cursor)
  if (!people.some(item => item.id === query.identity)) throw new Error()
  let next = { ...local, people }
  for (const person of people) next = await expand(next, query, person.id, signal)
  return next
}

export function StoryGraph(props: Props) {
  const { current, node, relation, onNode, onDisplay } = props
  const t = useUiText()
  const [view, setView] = useState<View>()
  const [local, setLocal] = useState<View>()
  const extraRow = useRef<HTMLButtonElement>(null)
  const [failed, setFailed] = useState(false)
  const [warning, setWarning] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController>()
  useEffect(() => {
    onDisplay(failed ? undefined : view?.result)
    return () => onDisplay(undefined)
  }, [view, failed, onDisplay])
  useEffect(() => {
    const result = props.result
    const peers = new Set(result.items.map(edge => edge.source_id === current.id ? edge.target_id : edge.source_id))
    if (peers.size >= maxPeople || result.items.length > maxEdges) {
      setWarning('图谱超出显示范围，请缩小筛选范围或使用列表')
      return
    }
    const requests = Array.from(peers, identityId => api.getStoryIdentity({ projectId: current.project_id, identityId }))
    void Promise.all(requests).then(rows => {
      const people = [current, ...rows.map(({ data }) => {
        if (!data) throw new Error()
        return data
      })]
      setView({ people, result, anchor: current.id })
    }).catch(() => { if (!requests.some(request => request.isCancelled)) setFailed(true) })
    return () => {
      request.current?.abort()
      requests.forEach(request => request.cancel())
    }
  }, [current, props.result])
  async function load(full: boolean, view: View, anchor: string) {
    const controller = new AbortController()
    request.current?.abort()
    request.current = controller
    setBusy(true)
    setWarning('')
    try {
      const next = await (full ? fullGraph(view, props.query, controller.signal)
        : expand(view, props.query, anchor, controller.signal))
      if (controller.signal.aborted) return
      if (full) setLocal(view)
      setView(next)
    } catch (error) {
      if (!controller.signal.aborted) setWarning(error instanceof RangeError
        ? error.message === 'query' ? '已达关系读取上限，结果不完整，请缩小筛选范围' : '图谱超出显示范围，请缩小筛选范围或使用列表'
        : '查询失败，请重新查阅')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  if (failed) return <Alert type="warning" message={t('图谱加载失败，请使用列表')} />
  if (!view) return warning ? <Alert type="warning" message={t(warning)} /> : <small>{t('查阅中')}</small>
  const { people, result } = view
  const extraEdges = result.items.slice(props.result.items.length)
  const edge = result.items.find(item => item.id === relation)
  const extra = extraEdges.find(item => item.id === relation)
  function selectEdge(item: StoryRelation) {
    // Only a row in the current identity's list can open its editor.
    if (extraEdges.includes(item)) onNode(node, item.id)
    else props.onRelation(item)
  }
  const back = () => extra && !props.investigating ? extraRow.current?.focus() : props.onReturn()
  const selected = people.find(item => item.id === node) ?? current
  const name = (person: StoryIdentity) => result.names[person.id] ?? String(person.attributes.display_name)
  const description = (person: StoryIdentity) => String(person.attributes.identification || person.id)
  const endpoint = (id: string) => {
    const person = people.find(item => item.id === id)
    return person ? name(person) + ' · ' + description(person) : id
  }
  return <>
    <div className="story-property-row">
      {local ? <Button onClick={() => {
        setView(local)
        setLocal(undefined)
      }}>{t('返回局部图')}</Button> : <>
        <Button disabled={busy || !!edge} onClick={() => void load(false, view, selected.id)}>{t('展开邻居')}</Button>
        <Button disabled={busy} onClick={() => void load(true, view, selected.id)}>{t('查看全图')}</Button>
      </>}
      {busy && <small>{t('查阅中')}</small>}
      <small role="status">{t(local ? '当前筛选全图' : '局部图')} · {people.length} {t('身份')} · {result.items.length} {t('关系')}</small>
    </div>
    {warning && <Alert type="warning" message={t(warning)} />}
    <GraphCanvas key={String(!!local)} {...props} full={!!local} onRelation={selectEdge} result={result} anchor={view.anchor} people={people} selected={edge?.id ?? selected.id} onFailure={() => setFailed(true)} />
    <div role="region" aria-label={t('图谱详情')} aria-live="polite" className="story-preview"
      ref={props.preview} tabIndex={-1} onKeyDown={event => {
        if (edge && event.key === 'Escape') {
          event.stopPropagation()
          back()
        }
      }}>
      {edge ? <>
        <strong>{result.names[edge.source_id]} {edge.symmetric ? '↔' : '→'} {result.names[edge.target_id]} · {t(result.roles[edge.semantic][0])}</strong>
        <div>{endpoint(edge.source_id)} / {endpoint(edge.target_id)}</div>
        <div>{[edge.scope, edge.condition, edge.position, ...relationDetails(edge), edge.term].filter(Boolean).join(' · ')}</div>
        {(edge.start_year !== null && edge.start_year !== undefined || edge.end_year !== null && edge.end_year !== undefined) && <div>{edge.start_year ?? '?'} – {edge.end_year ?? '?'}</div>}
        {result.time_status[edge.id] && <div>{t(relationTime[result.time_status[edge.id]])}</div>}
        <div>{t('独立设定依据')} · {edge.evidence}</div>
        <small>{edge.id}</small>
        <div><button type="button" className="story-source" onClick={back}>{t('返回')}</button></div>
      </> : <>
        <strong>{name(selected)} · {t(kind(selected)[0])}</strong>
        <div>{description(selected)}</div>
        <small>{t('人工设定')} · {selected.request_id}</small>
      </>}
    </div>
    <div className="story-property-row">
      {people.map(person => <button type="button" key={person.id} className="story-source"
        aria-pressed={!edge && selected.id === person.id} onClick={() => onNode(person.id)}>
        {name(person)} · {description(person)}
      </button>)}
    </div>
    {extraEdges.map(item => <button type="button" key={item.id} className="story-source"
      ref={extra?.id === item.id ? extraRow : undefined} aria-pressed={extra?.id === item.id} onClick={() => selectEdge(item)}>
      {result.names[item.source_id]} {item.symmetric ? '↔' : '→'} {result.names[item.target_id]} · {(item.name || t(result.roles[item.semantic][0]))} · {item.id}
      {result.time_status[item.id] && ' · ' + t(relationTime[result.time_status[item.id]])}
    </button>)}
  </>
}

function GraphCanvas(props: Props & { full: boolean; anchor: string; people: StoryIdentity[]; selected: string; onFailure: () => void }) {
  const { people, result, current, selected } = props
  const t = useUiText()
  const host = useRef<HTMLDivElement>(null)
  const ready = useRef<Graph>()
  const latest = useRef(props)
  latest.current = props
  const data = useMemo(() => ({
    nodes: people.map(person => {
      const [, path] = kind(person)
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" stroke="white" stroke-width="2" fill="none"/></svg>`
      return { id: person.id, style: {
        iconSrc: 'data:image/svg+xml,' + encodeURIComponent(svg),
        labelText: short(result.names[person.id] ?? String(person.attributes.display_name)) + '\n' +
          short(String(person.attributes.identification || person.id)),
      } }
    }),
    edges: result.items.map(item => ({
      id: item.id, source: item.source_id, target: item.target_id, style: {
        labelText: (item.name || t(result.roles[item.semantic][0])) + (item.symmetric ? ' ↔' : ''),
        endArrow: !item.symmetric,
      },
    })),
  }), [people, result, t])
  // Expansion appends to the live graph without resetting its viewport.
  const initial = useRef({ data, full: props.full })
  const [zoom, setZoom] = useState(100)
  const [instance, setInstance] = useState<Graph>()
  useEffect(() => {
    const container = host.current!
    let disposed = false
    let graph: Graph | undefined
    const resize = new ResizeObserver(() => {
      if (!graph || disposed || !container.clientWidth || !container.clientHeight) return
      graph.resize(container.clientWidth, container.clientHeight)
      void graph.fitView({}, false)
    })
    async function draw() {
      const { Graph } = await import('@antv/g6')
      if (disposed) return
      graph = new Graph({
        container, animation: false, autoFit: 'view', padding: 24, zoomRange: [0.05, initial.current.data.nodes.length === 1 ? 1 : 4],
        behaviors: ['drag-canvas', 'zoom-canvas', 'auto-adapt-label'],
        transforms: [{ type: 'process-parallel-edges', mode: 'bundle', distance: 82 }],
        layout: initial.current.full ? { type: 'force', preventOverlap: true, nodeSize: 120, linkDistance: 200, animation: false }
          : { type: 'concentric', nodeSize: 160, nodeSpacing: 50, preventOverlap: true,
          sortBy: (item: { id: string }) => item.id === current.id ? 2 : 1 },
        node: { style: { size: 40, fill: '#39566f', stroke: '#fff', lineWidth: 2, iconWidth: 24, iconHeight: 24,
          labelFill: '#243f57', labelFontSize: 13, labelBackground: true, labelBackgroundFill: '#f4f8fd' },
          state: { selected: { stroke: '#1677ff', lineWidth: 4, fill: '#1454ac' } } },
        edge: { style: { stroke: '#536e87', lineWidth: 2, increasedLineWidthForHitTesting: 14,
          labelAutoRotate: false, labelBackground: true, labelBackgroundFill: '#fff', labelFill: '#243f57', labelFontSize: 13 },
          state: { selected: { stroke: '#1677ff', lineWidth: 4 } } },
        data: initial.current.data,
      })
      graph.on<IElementEvent>('node:click', event => { if (!disposed) latest.current.onNode(event.target.id) })
      graph.on<IElementEvent>('edge:click', event => {
        const item = latest.current.result.items.find(edge => edge.id === event.target.id)
        if (!disposed && item) latest.current.onRelation(item)
      })
      const updateZoom = () => {
        if (!disposed && graph) setZoom(Math.round(graph.getZoom() * 100))
      }
      await graph.render()
      if (disposed) return
      graph.on('aftertransform', updateZoom)
      updateZoom()
      ready.current = graph
      setInstance(graph)
      resize.observe(container)
      await graph.setElementState(latest.current.selected, 'selected', false)
    }
    const pending = draw().catch(() => { if (!disposed) latest.current.onFailure() })
    return () => {
      resize.disconnect()
      disposed = true
      ready.current = undefined
      void pending.then(() => graph?.destroy())
    }
  }, [current, t])
  useEffect(() => {
    if (!instance || ready.current !== instance) return
    const existing = new Set(instance.getNodeData().map(item => item.id))
    const known = new Set(instance.getEdgeData().map(item => item.id))
    const nodes = data.nodes.filter(item => !existing.has(item.id))
    const edges = data.edges.filter(item => !known.has(item.id))
    if (!nodes.length && !edges.length) return
    const [x, y] = instance.getElementPosition(props.anchor)
    const occupied = [...existing].map(id => instance.getElementPosition(id))
    // Seed only new neighbours, leaving the viewport and previous positions untouched.
    let slot = 0
    const additions = nodes.map(item => {
      let px: number, py: number
      do {
        const angle = slot * Math.PI / 4
        const radius = 180 * (1 + Math.floor(slot++ / 8))
        px = x + Math.cos(angle) * radius
        py = y + Math.sin(angle) * radius
      } while (occupied.some(([a, b]) => Math.hypot(a - px, b - py) < 120))
      occupied.push([px, py])
      return { ...item, style: { ...item.style, x: px, y: py } }
    })
    instance.addData({ nodes: additions, edges })
    void instance.draw().catch(() => { if (ready.current === instance) latest.current.onFailure() })
  }, [instance, data, props.anchor])
  useEffect(() => {
    const graph = ready.current
    if (!graph) return
    const previous = graph.getElementDataByState('node', 'selected')
    const states: Record<string, string[]> = {}
    for (const item of [...previous, ...graph.getElementDataByState('edge', 'selected')]) states[item.id!] = []
    states[selected] = ['selected']
    void graph.setElementState(states, false)
  }, [selected])
  return <>
    <div className="story-property-row">
      <Button disabled={!instance} onClick={() => instance?.focusElement(selected, false)}>{t(props.relation === selected ? '定位关系' : '定位身份')}</Button>
      <Button disabled={!instance} aria-label={t('缩小图谱')} onClick={() => instance?.zoomBy(0.8, false)}>−</Button>
      <output aria-label={t('图谱缩放比例')}>{zoom}%</output>
      <Button disabled={!instance} aria-label={t('放大图谱')} onClick={() => instance?.zoomBy(1.25, false)}>+</Button>
      <Button disabled={!instance} onClick={() => instance?.fitView({}, false)}>{t('适应视图')}</Button>
      <Button disabled={!instance} onClick={() => instance?.render()}>{t('重新布局')}</Button>
    </div>
    <div className="story-graph" ref={host} />
  </>
}
