import { useDrawerLocation, type LocateFromDrawer } from './useDrawerLocation'
import { useUiText } from '../../../uiText'
import { currentLanguage } from '../../../i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Empty, Segmented } from 'antd'
import { ArrowLeftOutlined, RightOutlined } from '@ant-design/icons'
import { WorkbenchButton as Button, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasCatalog, CanvasDocument, CanvasNodeRead, CanvasResolvedOutput, CanvasRunRead } from '../../../services/generated'
import { WorkbenchDetails } from '../../../components/workbench/WorkbenchDetails'
import { RunHistoryNode } from './RunHistoryNode'
import { activeNode, canvasNodeLabel } from './useGenerationCanvasRuntime'

type CardRun = { runId: string; acceptedAt?: string | null; nodes: CanvasNodeRead[] }
type HistoryFilter = 'all' | 'active'
type HistoryPage = { cardId?: string; runId?: string }

function cardHistory(runs: CanvasRunRead[]) {
  const cards = new Map<string, Map<string, CardRun>>()
  for (const run of [...runs].reverse()) for (const node of run.nodes) {
    const records = cards.get(node.card_id) || new Map<string, CardRun>()
    const record = records.get(run.id) || { runId: run.id, acceptedAt: run.accepted_at, nodes: [] }
    record.nodes.push(node)
    records.set(run.id, record)
    cards.set(node.card_id, records)
  }
  return cards
}

/**
 * 只合并当前画布已观察到的终态变化，首次加载历史或收到进度心跳时不提醒。
 * 单次变化已有卡面反馈，连续变化共用一处入口，不自动打开详情。
 */
export function RunUpdates({ canvasId, runs, show }: {
  canvasId: string; runs: CanvasRunRead[]; show: () => void
}) {
  const t = useUiText()
  const previous = useRef(new Map<string, string>())
  const [updates, setUpdates] = useState<string[]>([])
  useEffect(() => {
    const current = new Map<string, string>()
    const changed: string[] = []
    for (const run of runs) {
      if (run.canvas_id !== canvasId) continue
      const status = run.nodes.map(node => node.status + ':' + node.stage).join('|')
      const before = previous.current.get(run.id)
      if (before && status !== before && run.nodes.every(node => !activeNode(node) || node.stage === 'submission_unknown')) {
        changed.push(run.id)
      }
      current.set(run.id, status)
    }
    previous.current = current
    if (changed.length) setUpdates(ids => [...new Set([...ids, ...changed])])
  }, [canvasId, runs])
  if (updates.length < 2) return null
  return <div role="status">
    {t('{{count}} 条运行有更新', { count: updates.length })}
    <Button size="small" onClick={() => { setUpdates([]); show() }}>{t('查看更新')}</Button>
    <Button size="small" variant="quiet" onClick={() => setUpdates([])}>{t('知道了')}</Button>
  </div>
}

/** 历史按原卡片身份分组，筛选与预览只改变阅读位置。 */
export function RunHistory({ onLocate, request, runs, canvas, catalog, currentOutputs, targetRun, targetNode, disabled, onSave, onCancel, cancelling, onClose }: {
  onLocate: LocateFromDrawer
  request?: HistoryPage
  runs: CanvasRunRead[]; canvas: CanvasDocument; catalog?: CanvasCatalog; currentOutputs?: Record<string, CanvasResolvedOutput[]>
  targetRun?: string | null; targetNode?: string | null; disabled: boolean
  onSave: (node: CanvasNodeRead, position: number) => Promise<boolean>
  onCancel: (runId: string, nodeId?: string) => Promise<void>; cancelling: Set<string>; onClose: () => void
}) {
  const uiText = useUiText()
  const locale = currentLanguage()
  const timeFormat = useMemo(() => {
    const options = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const
    return {
      recent: new Intl.DateTimeFormat(locale, options),
      archive: new Intl.DateTimeFormat(locale, { ...options, year: 'numeric' }),
    }
  }, [locale])
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<HistoryPage>({})
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const [saving, setSaving] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const root = useRef<HTMLElement>(null)
  const scroll = useRef({ cards: 0, runs: 0 })
  const focus = useRef<string>()
  const handledTarget = useRef<string>()
  const groups = cardHistory(runs)
  const group = page.cardId ? groups.get(page.cardId) : undefined
  const record = page.runId ? group?.get(page.runId) : undefined
  const actualCards = new Map(canvas.cards?.map(card => [card.id, card]))
  const target = runs.find(run => run.id === targetRun)
  const linkedNode = target?.nodes.find(node => node.id === targetNode) || target?.nodes[0]
  const targetKey = targetRun ? JSON.stringify([targetRun, targetNode]) : undefined
  const close = () => { setOpen(false); setPage({}); setFilter('all'); scroll.current = { cards: 0, runs: 0 }; onClose() }

  useEffect(() => {
    if (!request) return
    setFilter('all')
    setPage({ cardId: request.cardId })
    scroll.current = { cards: 0, runs: 0 }
    setOpen(true)
  }, [request])
  useEffect(() => {
    if (!targetKey) { handledTarget.current = undefined; return }
    if (handledTarget.current !== targetKey) setOpen(true)
  }, [targetKey])
  useEffect(() => {
    if (!open || !targetKey || handledTarget.current === targetKey || !linkedNode || !targetRun) return
    handledTarget.current = targetKey
    setPage({ cardId: linkedNode.card_id, runId: targetRun })
  }, [open, targetKey, linkedNode, targetRun])

  useLayoutEffect(() => {
    if (!open || !root.current) return
    const scroller = root.current.closest<HTMLElement>('.wb-details-body')
    const selector = focus.current
    focus.current = undefined
    const target = selector ? scroller?.parentElement?.querySelector<HTMLElement>(selector) : undefined
    if (scroller) scroller.scrollTop = page.runId ? 0 : page.cardId ? scroll.current.runs : scroll.current.cards
    if (selector) (target || scroller?.parentElement?.querySelector<HTMLElement>('header h2'))?.focus({ preventScroll: true })
  }, [open, page.cardId, page.runId])

  const scrollTop = () => root.current?.closest<HTMLElement>('.wb-details-body')?.scrollTop || 0
  const openCard = (cardId: string) => {
    scroll.current = { cards: scrollTop(), runs: 0 }
    setFilter('all')
    focus.current = 'header h2'
    setPage({ cardId })
  }
  const openRun = (runId: string) => {
    scroll.current.runs = scrollTop()
    focus.current = '[data-history-node]'
    setPage({ cardId: page.cardId, runId })
  }
  const back = () => {
    focus.current = page.runId ? `[data-history-run="${CSS.escape(page.runId)}"]`
      : `[data-history-card="${CSS.escape(page.cardId || '')}"]`
    setPage(page.runId ? { cardId: page.cardId } : {})
  }
  const status = (node: CanvasNodeRead) => uiText(node.stage === 'cancelling' || cancelling.has(node.id) ? "取消中" : canvasNodeLabel(node) || node.status)
  const showing = (item: CardRun) => filter === 'all' || item.nodes.some(activeNode)
  const cardName = (id: string, node: CanvasNodeRead) => {
    const card = actualCards.get(id)
    const type = card?.type || node.basis?.card?.type
    const titles: Record<string, string> = { 'model.text': '文本生成卡', 'model.image': '图片生成卡', 'model.video': '视频生成卡' }
    return canvas.display_titles?.['card:' + id] || (card && 'name' in card && card.name?.trim())
      || uiText(catalog?.cards.find(definition => definition.type === type)?.title || titles[type] || "生成卡")
  }
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setMessage(uiText("正文已复制")); setError('') }
    catch { setError(uiText("复制失败，可选中正文手动复制")) }
  }
  const save = async (node: CanvasNodeRead, position: number) => {
    if (saving || disabled) return
    setSaving(`${node.id}:${position}`); setMessage(''); setError('')
    try { if (await onSave(node, position)) setMessage(uiText("已另存为独立内容卡，保留原运行来源")) }
    catch { setError(uiText("另存失败，当前编辑已保留，请重试")) }
    finally { setSaving('') }
  }

  const currentYear = new Date().getFullYear()
  const cardRuns = group ? [...group.values()] : []
  const latest = cardRuns[0]?.nodes[0]
  const ordered = cardRuns.map((item, index) => ({ item, number: cardRuns.length - index }))
  const filtered = ordered.filter(({ item }) => showing(item))
  const selected = ordered.find(({ item }) => item === record)
  const title = selected ? uiText("第 {{value1}} 次运行", { value1: selected.number })
    : page.cardId && latest ? cardName(page.cardId, latest) : uiText("运行历史")
  const targetFocus = record?.runId === targetRun && linkedNode
    ? { fieldId: `run-history-node-${linkedNode.id}`, serial: 0 } : undefined
  const feedback = <>{message && <p role="status" className="generation-history-feedback">{message}</p>}{error && <Alert type="error" message={error} />}</>
  const location = useDrawerLocation(onLocate, close)
  return <>
    {location.suspended && <Button size="small" onClick={location.resume}>{uiText('返回运行记录')}</Button>}
    <WorkbenchDetails drawer ariaLabel={uiText("运行历史")} title={title} open={open && !location.suspended} onClose={close}
      focusTarget={targetFocus}
      headerLeading={page.cardId && <WorkbenchIconButton variant="quiet" icon={<ArrowLeftOutlined />} onClick={back}
        label={page.runId ? uiText("返回运行列表") : uiText("返回卡片汇总")} />}>
      {open && <section ref={root} aria-label={uiText("画布运行历史")} className="generation-run-history">
        {!record && feedback}
        {targetRun && !target && <p role="status">{uiText("正在恢复目标运行记录；若记录不存在，请核实画布来源")}</p>}
        {!page.cardId && <div className="generation-history-list" aria-label={uiText("卡片汇总")} role="region">
          {groups.size === 0 && <Empty description={uiText("尚无运行记录")} />}
          {[...groups].map(([id, records]) => {
            const latestRun = records.values().next().value!
            const node = latestRun.nodes[0]
            const acceptedAt = latestRun.acceptedAt && new Date(latestRun.acceptedAt)
            const time = acceptedAt && Number.isFinite(acceptedAt.getTime())
              ? (acceptedAt.getFullYear() === currentYear ? timeFormat.recent : timeFormat.archive).format(acceptedAt) : undefined
            return <Button key={id} variant="quiet" className="generation-drawer-row generation-history-row generation-history-card-row" data-history-card={id} onClick={() => openCard(id)}>
              <strong>{cardName(id, node)}</strong><span>{status(node)} <RightOutlined aria-hidden /></span>
              <small>
                <span>{uiText("{{count}} 次运行", { count: records.size })}{!actualCards.has(id) && ` · ${uiText("源卡已删除")}`}{node.basis?.model?.name && ` · ${node.basis.model.name}`}</span>
                {time && latestRun.acceptedAt && <span> · <time dateTime={latestRun.acceptedAt}>{uiText("最近 {{time}}", { time })}</time></span>}
              </small>
            </Button>
          })}
        </div>}
        {page.cardId && latest && <>
          {!actualCards.has(page.cardId) && <small>{uiText("源卡已删除")}</small>}
          {!record ? <>
            <Segmented<HistoryFilter> aria-label={uiText("筛选运行")} value={filter} onChange={setFilter} options={[
              { value: 'all', label: uiText("全部") }, { value: 'active', label: uiText("进行中") },
            ]} />
            <div className="generation-history-list">
              {!filtered.length && <Empty description={uiText("没有符合筛选的运行记录")} />}
              {filtered.map(({ item, number }) => {
                const node = item.nodes[0]
                const count = item.nodes.reduce((total, value) => total + (value.outputs.length || Number(!!value.text && !activeNode(value))), 0)
                return <Button key={item.runId} variant="quiet" className="generation-drawer-row generation-history-row" data-history-run={item.runId} onClick={() => openRun(item.runId)}>
                  <strong>{uiText("第 {{value1}} 次运行", { value1: number })}</strong><span>{status(node)} <RightOutlined aria-hidden /></span>
                  <small>{[node.basis?.model?.name, count > 0 && uiText("{{value}} 份产物", { value: count }), node.error_message].filter(Boolean).join(' · ')}</small>
                </Button>
              })}
            </div>
          </> : <div data-history-run={record.runId}>
            {targetNode && targetRun === record.runId && !target?.nodes.some(node => node.id === targetNode) && <p role="status">{uiText("目标节点不可用，已打开运行记录")}</p>}
            {actualCards.has(page.cardId)
              ? <Button size="small" onClick={() => location.locate(page.cardId!)}>{uiText('定位原卡')}</Button>
              : <p role="status">{uiText('源卡已删除，可返回运行列表')}</p>}
            {record.nodes.map((node, index) => <RunHistoryNode notes={canvas.material_notes} onWait={close} key={node.id} node={node} disabled={disabled} saving={saving} cancelling={cancelling.has(node.id)}
              feedback={index === 0 ? feedback : undefined}
              currentResult={!!node.result_set_id && !!currentOutputs?.[node.card_id]?.some(output => output.result_set_id === node.result_set_id)}
              onSave={(value, position) => void save(value, position)} onCopy={value => void copy(value)}
              onCancel={() => void onCancel(record.runId, node.id)} />)}
          </div>}
        </>}
      </section>}
    </WorkbenchDetails>
  </>
}
