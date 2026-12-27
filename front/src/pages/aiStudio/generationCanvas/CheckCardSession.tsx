import { submitCheck } from './submitCheck'
import { useUiText } from '../../../uiText'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCheckProduct, CanvasJointChoices, CanvasPostCheckRequest, CanvasContentCheckPreview, CanvasCheckItem, CanvasCheckPreview, CanvasCheckReportRead, CheckCard } from '../../../services/generated'
import type { CardRendererProps } from './rendererRegistry'
import { useGraphRules } from './CanvasCatalogContext'
import { designFieldEntries, isReferenceDesign } from './designFieldReferences'
import type { CanvasInspectTarget } from './canvasDiagnosticNavigation'

export const checkOutcomes = { conforming: '符合', nonconforming: '明确问题', risk: '风险建议', indeterminate: '无法判断' }
export const checkExecutions = { queued: '排队中', running: '检查中', succeeded: '已完成', failed: '执行失败', cancelled: '已取消' }
const priority: Record<string, number> = { '明确问题': 0, '无法判断': 1, '执行失败': 1, '待重查': 2, '风险建议': 3, '未检查': 4, '暂不可执行': 4, '已取消': 4, '符合': 5 }
export const reportPending = (report: CanvasCheckReportRead) => report.executions?.some(item => item.status === 'queued' || item.status === 'running')
const orderedReports = (reports: CanvasCheckReportRead[]) => [...reports].sort((a, b) => b.created_at.localeCompare(a.created_at))

export function checkApplicability(previous: CanvasCheckItem | undefined, current: CanvasCheckItem | undefined, sameTarget: boolean) {
  if (!sameTarget) return '原生成目标已变更或断开'
  if (previous?.standard && (!current || previous.input_stamp !== current.input_stamp)) return '验收要求或输入已变化，待复核'
  if (!current) return '此项已不在当前检查范围'
  if (!previous?.input_stamp || !current.input_stamp) return '缺少逐项比较依据，可重新检查'
  if (current.availability === 'unavailable') return '依据已变化，当前暂不可执行'
  return previous.input_stamp === current.input_stamp ? '仍适用于当前输入' : '依据已变化，请重新检查'
}

/** 历史产物始终固定，只对照该条标准的来源、适用范围和内容。 */
export function productApplicability(report: CanvasCheckReportRead, item: CanvasCheckItem | undefined, document: CardRendererProps['document'], modelOutputs?: CardRendererProps['modelOutputs']) {
  if (report.materials?.some(row => {
    const source = document.cards?.find(card => card.id === row.source.card_id)
    if (row.result_set_id) return !modelOutputs?.[row.source.card_id]?.some(output =>
      output.source.position === row.source.position && output.result_set_id === row.result_set_id)
    return !source || (row.file_id ? !('file_id' in source) || source.file_id !== row.file_id
      : !('text' in source) || source.text !== row.text)
  })) return '材料已变化，原结论待复核'
  if (report.content) {
    const source = document.cards?.find(card => card.id === report.content?.card_id)
    const same = source && (report.content.file_id ? 'file_id' in source && source.file_id === report.content.file_id
      : 'text' in source && source.text === report.content.text)
    if (!same) return '内容已变化，原结论待复核'
  }
  const standard = item?.standard
  if (!standard || !item || standard.id === report.id || standard.id === report.recheck?.report_id) return ''
  const target = report.basis.target_card_id
  const owner = item.source.card_id
  const linked = document.edges?.some(edge =>
    edge.source_card === target && edge.target_card === owner && edge.target_port === 'check_basis')
  const source = document.cards?.find(card => card.id === owner)
  const current = linked && source && 'acceptance_requirements' in source
    ? source.acceptance_requirements?.find(entry => entry.id === standard.id) : undefined
  if (!current || current.enabled === false || current.content !== standard.content || current.source !== standard.source
    || JSON.stringify(current.document?.segments) !== JSON.stringify(standard.document?.segments)
    || current.stage !== standard.stage || current.importance !== standard.importance || current.scope !== standard.scope) {
    return '验收标准已变化，原结论待复核'
  }
  return ''
}

/** 一张卡只有一个保留会话；详情关闭、编组隐藏不影响已受理检查的观察。 */
type CheckSessionProps = CardRendererProps & { disconnectTarget?: (id: string) => void; linkShotTargets?: (shotId: string) => Promise<string>; reportTarget?: CanvasInspectTarget; lastTab?: MutableRefObject<string> }

function useCheckSession(props: CheckSessionProps) {
  const uiText = useUiText()
  const { card: raw, document, savedRevision, documentPending, disabled, modelOutputs, reportTarget, editorOpen } = props
  const card: CheckCard = raw as CheckCard
  const { cardTitles, cardDefinitions } = useGraphRules()
  const [preview, setPreview] = useState<CanvasCheckPreview & Partial<Pick<CanvasContentCheckPreview, 'content' | 'observation_method'>>>()
  const checkModelId = card.check_model_id ?? undefined
  const [reports, setReports] = useState<CanvasCheckReportRead[]>([])
  const [reportSelection, setReportSelection] = useState<{ id: string; itemId?: string }>()
  const selectedReportId = reportSelection?.id
  const setSelectedReportId = useCallback((id?: string) => setReportSelection(id ? { id } : undefined), [])
  const { lastTab } = props
  const [tab, setTab] = useState(lastTab?.current ?? 'pre')
  useEffect(() => { if (lastTab) lastTab.current = tab }, [tab, lastTab])
  const [reportFilter, setReportFilter] = useState('all')
  const [itemTarget, setItemTarget] = useState<{ id: string; serial: number }>()
  const [postTarget, setPostTarget] = useState<{ reportId: string; serial: number }>()
  const [running, setRunning] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const { id: canvasId } = document
  const projectId = document.project_id || ''
  const cardId = card.id
  const targets = (document.edges || [])
    .filter(edge => edge.target_card === cardId && edge.target_port === 'check_basis').map(edge => edge.source_card)
  const [selectedTarget, setTargetId] = useState<string>()
  const generationTargets = targets.filter(id => document.cards?.some(row => row.id === id && row.type?.startsWith('model.')))
  const eligible = tab === 'pre' && generationTargets.length ? generationTargets : targets
  const targetId = selectedTarget && eligible.includes(selectedTarget) ? selectedTarget : eligible.length === 1 ? eligible[0] : ''
  const contentTarget = document.cards?.find(row => row.id === targetId && ['content.text', 'content.image', 'content.video'].includes(row.type || ''))
  type Selection = { product?: CanvasCheckProduct; quality?: NonNullable<CanvasPostCheckRequest['quality']> }
  const [postSelections, setPostSelections] = useState<Record<string, Selection>>({})
  const postSelection = postSelections[targetId] || {}
  const updateSelection = (change: Selection) => setPostSelections(previous => ({
    ...previous, [targetId]: { ...previous[targetId], ...change },
  }))
  const contentQuality = contentTarget ? postSelection.quality : undefined
  const [joint, setJoint] = useState(false)
  const [jointSelection, setJointSelection] = useState<CanvasJointChoices["products"]>([])
  const saved = props.savedCard?.type === raw.type && props.savedCard?.id === cardId
  const observedIds = preview?.basis?.observed_model_inputs || []
  const observedKey = JSON.stringify(observedIds)
  const observedStamp = JSON.stringify(observedIds.map(id => modelOutputs?.[id]?.map(output =>
    [output.result_set_id, output.basis_current, output.available, output.source.position, output.file_id])))
  const observed = useRef<{ key: string; stamp: string }>()
  const outputChanged = observed.current?.key === observedKey && observed.current.stamp !== observedStamp
  useEffect(() => {
    observed.current = { key: observedKey, stamp: observedStamp }
    if (outputChanged) { setPreview(undefined); setRefresh(value => value + 1) }
  }, [observedKey, observedStamp, outputChanged])
  useEffect(() => {
    const target = reportTarget?.diagnostic
    const reportId = reportTarget?.reportId || (typeof target?.report_id === 'string' ? target.report_id : undefined)
    const itemId = typeof target?.item_id === 'string' && target.item_id ? target.item_id : undefined
    if (reportId) { setReportSelection({ id: reportId, itemId }); setReportFilter('all'); setTab('history') }
    else if (target && Array.isArray(target.path) && target.path[0] === 'acceptance_requirements') setTab('requirements')
    else if (itemId && reportTarget) { setTab('pre'); setItemTarget({ id: itemId, serial: reportTarget.serial }) }
  }, [reportTarget])
  const contentTargetId = contentTarget?.id
  const mergeReports = (history: CanvasCheckReportRead[]) => setReports(previous => orderedReports([
    ...history, ...previous.filter(entry => !history.some(row => row.id === entry.id)),
  ]))
  useEffect(() => {
    if (!saved || savedRevision === undefined) { setLoading(false); return }
    let active = true
    setLoading(true)
    const request = !targetId ? Promise.resolve({ data: undefined }) : contentTargetId
      ? Canvases.canvasContentCheckPreview({ projectId, canvasId, cardId, targetCardId: contentTargetId, checkModelId, quality: contentQuality })
      : Canvases.canvasCheckPreview({ projectId, canvasId, cardId, checkModelId, targetCardId: targetId })
    Promise.all([request, Canvases.canvasCheckReports({ projectId, canvasId, cardId })])
      .then(([basis, history]) => {
        if (active) {
          setError(''); setPreview(basis.data || undefined)
          mergeReports(history.data || [])
        }
      })
      .catch(() => { if (active) { setPreview(undefined); setError(uiText("读取检查依据或报告失败，请重试")) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [uiText, projectId, canvasId, cardId, savedRevision, saved, refresh, editorOpen, checkModelId, targetId, contentQuality, contentTargetId])

  const checking = reports.some(reportPending)
  // 仅保留浏览位置，指定产物只属于本次打开的会话。
  useEffect(() => {
    if (!editorOpen) {
      setPostTarget(undefined); setTargetId(undefined); setPostSelections({})
      setJoint(false); setJointSelection([])
    }
  }, [editorOpen])
  useEffect(() => {
    if (!saved || cancelling || !checking) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const response = await Canvases.canvasCheckReports({ projectId, canvasId, cardId })
        if (active && response.data) mergeReports(response.data)
      } catch { /* 保留已有报告，下一轮恢复读取。 */ }
      finally {
        if (active) timer = setTimeout(() => void poll(), 1200)
      }
    }
    timer = setTimeout(() => void poll(), 1200)
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, canvasId, cardId, saved, checking, cancelling, refresh])

  const modelName = (id?: string | null) => props.models?.find(model => model.id === id)?.name || id || uiText("未选择验收模型")
  const basis = preview?.basis?.target_card_id === targetId ? preview?.basis : undefined
  const items = basis ? preview?.items || [] : []
  const categories = basis ? preview?.categories || [] : []
  const selectedCategories = card.enabled_categories || categories.filter(entry => entry.enabled).map(entry => entry.id)
  const included = (id: string) => !card.disabled_items?.includes(id)
  const enabledItems = items.filter(item => contentTarget ? item.enabled : selectedCategories.includes(item.category) && included(item.id))
  const basisCurrent = !documentPending && !outputChanged && !!basis && basis.target_card_id === targetId && basis.revision === savedRevision
  const comparable = !loading && basisCurrent
  const blocked = !!disabled || running || cancelling || !comparable
  const ready = enabledItems.some(item => item.availability !== 'unavailable')
  const reason = disabled ? uiText("当前只读") : documentPending || !saved ? uiText("保存修改后可检查") : loading ? uiText("正在读取检查依据")
    : !targetId && targets.length ? uiText('请选择本次验收目标') : error || preview?.reason || (!basis ? uiText("请连接模型生成卡的生成检查依据") : !ready ? uiText("没有可执行的已启用检查项，请检查配置") : '')
  const showReport = (accepted: CanvasCheckReportRead) => {
    mergeReports([accepted])
  }
  const run = async (itemId?: string) => {
    if (blocked || submitting.current || !basis) return
    submitting.current = true; setRunning(true); setError('')
    try {
      const requestBody = {
        expected_revision: basis.revision, basis_hash: basis.basis_hash, item_id: itemId,
        check_model_id: preview?.check_model_id,
        expected_calls: (itemId ? items.find(item => item.id === itemId)?.estimated_calls : preview?.estimated_calls) || 0,
      }
      const response = contentTarget
        ? await submitCheck(Canvases.canvasContentCheckRun, { projectId, canvasId, cardId, targetCardId: contentTarget.id, requestBody: { ...requestBody, quality: contentQuality } })
        : await submitCheck(Canvases.canvasCheckRun, { projectId, canvasId, cardId, requestBody: { ...requestBody, target_card_id: targetId } })
      if (response.data) {
        showReport(response.data)
        if (contentTarget) {
          updateSelection({ quality: undefined })
          openReport(response.data.id)
        }
      }
    } catch (issue) {
      setError(issue instanceof ApiError && issue.status === 409 ? uiText("检查依据已变，请核对更新后的内容再重查") : uiText("本次检查未完成，历史报告保留"))
      setRefresh(value => value + 1)
    } finally { submitting.current = false; setRunning(false) }
  }
  const cancel = async (reportId: string) => {
    if (cancelling || disabled) return
    setCancelling(true); setError('')
    try {
      const response = await Canvases.canvasCheckCancel({ projectId, canvasId, cardId: reports.find(row => row.id === reportId)?.check_card_id || cardId, reportId })
      if (response.data) mergeReports([response.data])
    } catch { setError(uiText("取消请求结果待核实，请查看刷新后的检查状态")); setRefresh(value => value + 1) }
    finally { setCancelling(false) }
  }
  // 批量报告里的关闭记录不覆盖该项已执行的报告。
  const latest = (id: string) => reports.find(report => !report.product
    && report.basis.target_card_id === targetId && report.check_card_id === cardId && (report.results.some(result => result.item_id === id)
    || report.executions?.some(item => item.item_id === id) || report.omitted?.some(item => item.item_id === id && item.status !== 'disabled')))
  const itemState = (item: CanvasCheckItem) => {
    const report = latest(item.id)
    const execution = report?.executions?.find(row => row.item_id === item.id)
    const result = report?.results.find(row => row.item_id === item.id)
    if (report && !basisCurrent) return '待核对'
    if (report && checkApplicability(report.items.find(row => row.id === item.id), item, report.basis.target_card_id === basis?.target_card_id) !== '仍适用于当前输入') return '待重查'
    if (execution && ['queued', 'running'].includes(execution.status)) return execution.cancel_requested ? '正在取消' : checkExecutions[execution.status]
    if (execution && ['failed', 'cancelled'].includes(execution.status)) return checkExecutions[execution.status]
    if (result) return checkOutcomes[result.outcome]
    return item.availability === 'unavailable' ? '暂不可执行' : '未检查'
  }
  const currentExecution = (report: CanvasCheckReportRead, id: string) => basisCurrent && report.check_card_id === cardId && report.basis.target_card_id === basis?.target_card_id
    && checkApplicability(report.items.find(item => item.id === id), items.find(item => item.id === id), true) === '仍适用于当前输入'
    && report.executions?.some(execution => execution.item_id === id && ['queued', 'running'].includes(execution.status))
  const itemChecking = (item: CanvasCheckItem) => reports.some(report => !report.product && currentExecution(report, item.id))
  const currentPending = reports.find(report => !report.product && report.executions?.some(execution => currentExecution(report, execution.item_id)))
  const order = useRef<string[]>([])
  const busy = running || !!currentPending
  const sorted = [...enabledItems].sort((a, b) => (priority[itemState(a)] ?? 4) - (priority[itemState(b)] ?? 4))
  if (!busy || !order.current.length) order.current = sorted.map(item => item.id)
  const faceItems = busy ? [...enabledItems].sort((a, b) => {
    const index = (id: string) => { const found = order.current.indexOf(id); return found < 0 ? order.current.length : found }
    return index(a.id) - index(b.id)
  }) : sorted
  const cardName = (id?: string) => {
    const source = document.cards?.find(row => row.id === id)
    return source ? ('name' in source && source.name) || cardTitles[source.type || ''] || '未命名卡片' : '未连接生成目标'
  }
  const itemName = (item: CanvasCheckItem) => {
    if (item.standard) return `${uiText(item.label)} · ${item.requirement}`
    const source = document.cards?.find(row => row.id === item.source.card_id)
    const field = source && cardDefinitions[source.type || '']?.fields.find(row => row.id === item.field_id)
    return `${cardName(item.source.card_id)} · ${field?.label || item.label}`
  }
  const canLocateSource = (item: CanvasCheckItem) => {
    const source = item.source.canvas_id === canvasId && document.cards?.find(row => row.id === item.source.card_id)
    return !!props.onLocateDesign && !!source && isReferenceDesign(source)
      && (cardDefinitions[source.type || '']?.fields.some(field => field.id === item.field_id)
        || designFieldEntries(source).some(([field]) => field === item.field_id))
  }
  const openItem = (id: string) => { setTab('pre'); setItemTarget({ id, serial: Date.now() }) }
  const openReport = (id: string, itemId?: string) => { setReportFilter('all'); setReportSelection({ id, itemId }); setTab('history') }
  const report = reports.find(row => row.id === selectedReportId) || reports[0]
  return { ...props, contentTarget, postSelection, updateSelection, joint, setJoint, jointSelection, setJointSelection,
    raw, modelName, checkModelId, card, projectId, canvasId, cardId, preview, basis, reports, report, items, categories, selectedCategories,
    enabledItems, included, comparable, blocked, ready, reason, running, cancelling, checking, loading, error, run, cancel, showReport,
    refresh: () => setRefresh(value => value + 1), tab: targets.length && !generationTargets.length && tab === 'pre' ? 'post' : tab, setTab, itemTarget, openItem, postTarget, setPostTarget,
    selectedReportId, reportSelection, setSelectedReportId, currentPending, itemChecking, reportFilter, setReportFilter, latest, itemState, faceItems, cardName, itemName, targets, generationTargets, targetId, setTargetId, openReport, canLocateSource }
}

const CheckContext = createContext<ReturnType<typeof useCheckSession> | undefined>(undefined)
export function CheckCardSession({ children, ...props }: CheckSessionProps & { children: ReactNode }) {
  const session = useCheckSession(props)
  return <CheckContext.Provider value={session}>{children}</CheckContext.Provider>
}
export function useCheckCard() {
  const uiText = useUiText()
  const state = useContext(CheckContext)
  if (!state) throw new Error(uiText("验收卡必须位于自己的保留会话中"))
  return state
}
