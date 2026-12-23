import { type RefObject, useEffect, useRef, useState } from 'react'
import type { Graph, IElementEvent } from '@antv/g6'
import { Alert } from 'antd'
import { StudioStoryIdentitiesService as api, type DirectRelations, type StoryIdentity, type StoryRelation } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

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
  current: StoryIdentity
  result: DirectRelations
  node: string
  relation?: string
  preview: RefObject<HTMLDivElement>
  onReturn: () => void
  onRelation: (item: StoryRelation) => void
  onNode: (id: string) => void
}

/** The graph only projects the loaded page(s). Never discover edges through the identity picker. */
export function StoryGraph(props: Props) {
  const { current, result, node, relation, onNode } = props
  const t = useUiText()
  const [people, setPeople] = useState<StoryIdentity[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const peers = new Set(result.items.map(edge => edge.source_id === current.id ? edge.target_id : edge.source_id))
    const requests = Array.from(peers, identityId => api.getStoryIdentity({ projectId: current.project_id, identityId }))
    void Promise.all(requests).then(rows => {
      setPeople([current, ...rows.map(({ data }) => {
        if (!data) throw new Error()
        return data
      })])
    }).catch(() => { if (!requests.some(request => request.isCancelled)) setFailed(true) })
    return () => requests.forEach(request => request.cancel())
  }, [current, result])
  if (failed) return <Alert type="warning" message={t('图谱加载失败，请使用列表')} />
  if (!people) return <small>{t('查阅中')}</small>
  const edge = result.items.find(item => item.id === relation)
  const selected = people.find(item => item.id === node) ?? current
  const name = (person: StoryIdentity) => result.names[person.id] ?? String(person.attributes.display_name)
  const description = (person: StoryIdentity) => String(person.attributes.identification || person.id)
  const endpoint = (id: string) => {
    const person = people.find(item => item.id === id)
    return person ? name(person) + ' · ' + description(person) : id
  }
  return <>
    <GraphCanvas {...props} people={people} selected={edge?.id ?? selected.id} onFailure={() => setFailed(true)} />
    <div role="region" aria-label={t('图谱详情')} aria-live="polite" className="story-preview"
      ref={props.preview} tabIndex={-1} onKeyDown={event => {
        if (edge && event.key === 'Escape') {
          event.stopPropagation()
          props.onReturn()
        }
      }}>
      {edge ? <>
        <strong>{result.names[edge.source_id]} {edge.symmetric ? '↔' : '→'} {result.names[edge.target_id]} · {t(result.roles[edge.semantic][0])}</strong>
        <div>{endpoint(edge.source_id)} / {endpoint(edge.target_id)}</div>
        <div>{[edge.scope, edge.condition, edge.position, edge.kinship_type, edge.term].filter(Boolean).join(' · ')}</div>
        {(edge.start_year != null || edge.end_year != null) && <div>{edge.start_year ?? '?'} – {edge.end_year ?? '?'}</div>}
        <div>{t('独立设定依据')} · {edge.evidence}</div>
        <small>{edge.id}</small>
        <div><button type="button" className="story-source" onClick={props.onReturn}>{t('返回')}</button></div>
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
  </>
}

function GraphCanvas(props: Props & { people: StoryIdentity[]; selected: string; onFailure: () => void }) {
  const { people, result, current, selected } = props
  const t = useUiText()
  const host = useRef<HTMLDivElement>(null)
  const ready = useRef<Graph>()
  const latest = useRef(props)
  latest.current = props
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
        container, animation: false, autoFit: 'view', padding: 24, zoomRange: [0.05, people.length === 1 ? 1 : 4],
        behaviors: ['drag-canvas', 'zoom-canvas', 'auto-adapt-label'],
        transforms: [{ type: 'process-parallel-edges', mode: 'bundle', distance: 82 }],
        layout: { type: 'concentric', nodeSize: 160, nodeSpacing: 50, preventOverlap: true,
          sortBy: (item: { id: string }) => item.id === current.id ? 2 : 1 },
        node: { style: { size: 40, fill: '#39566f', stroke: '#fff', lineWidth: 2, iconWidth: 24, iconHeight: 24,
          labelFill: '#243f57', labelFontSize: 13, labelBackground: true, labelBackgroundFill: '#f4f8fd' },
          state: { selected: { stroke: '#1677ff', lineWidth: 4, fill: '#1454ac' } } },
        edge: { style: { stroke: '#536e87', lineWidth: 2, increasedLineWidthForHitTesting: 14,
          labelAutoRotate: false, labelBackground: true, labelBackgroundFill: '#fff', labelFill: '#243f57', labelFontSize: 13 },
          state: { selected: { stroke: '#1677ff', lineWidth: 4 } } },
        data: {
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
              labelText: t(result.roles[item.semantic][0]) + (item.symmetric ? ' ↔' : ''),
              endArrow: !item.symmetric,
            },
          })),
        },
      })
      graph.on<IElementEvent>('node:click', event => { if (!disposed) latest.current.onNode(event.target.id) })
      graph.on<IElementEvent>('edge:click', event => {
        const item = result.items.find(edge => edge.id === event.target.id)
        if (!disposed && item) latest.current.onRelation(item)
      })
      await graph.render()
      if (disposed) return
      ready.current = graph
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
  }, [people, result, current, t])
  useEffect(() => {
    const graph = ready.current
    if (!graph) return
    const previous = graph.getElementDataByState('node', 'selected')
    const states: Record<string, string[]> = {}
    for (const item of [...previous, ...graph.getElementDataByState('edge', 'selected')]) states[item.id!] = []
    states[selected] = ['selected']
    void graph.setElementState(states, false)
  }, [selected])
  return <div className="story-graph" ref={host} />
}
