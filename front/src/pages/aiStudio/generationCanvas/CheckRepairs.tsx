import { useContext, useState } from 'react'
import { Alert, Select } from 'antd'
import { useUiText } from '../../../uiText'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCheckProduct, CanvasCheckRepair, CanvasCheckReportRead } from '../../../services/generated'
import { CanvasEditorTitle } from './CanvasCardEditor'
import { submitCheck } from './submitCheck'
import { CheckRepairContext } from './PromptEditingContext'
import { historicalProductOptionLabel } from './HistoricalCheckProduct'

export type RepairContext = {
  onAskRepair?: () => void
  reports?: CanvasCheckReportRead[]
  openReview?: (id: string) => void
  repairModelId?: string | null
  cardId: string
  projectId: string
  canvasId: string
  disabled?: boolean
  onReport: (report: CanvasCheckReportRead) => void
}

const productKey = (row: CanvasCheckProduct) => JSON.stringify([row.run_id, row.node_id, row.position])
const states = { pending: '待审批', rejected: '已拒绝', applied: '已应用', conflict: '写入冲突', failed: '写入失败', no_change: '未产生修改', superseded: '已替代' }
type Props = RepairContext & { report: CanvasCheckReportRead; itemId: string }

export function CheckRepairs({ report, itemId, repairContext }: { report: CanvasCheckReportRead; itemId: string; repairContext?: RepairContext }) {
  const editor = useContext(CanvasEditorTitle)
  const uiText = useUiText()
  const ask = useContext(CheckRepairContext)
  const index = report.items.findIndex(item => item.id === itemId)
  const pair = report.joint_products?.slice(index, index + 2) ?? []
  const targets = report.materials?.length ? report.materials.filter(row => row.result_set_id).map(row => row.source.card_id)
    : pair.length ? pair.filter(row => 'run_id' in row).map(row => row.source.card_id) : report.content ? [] : [report.basis.target_card_id]
  return <div>
    {ask && repairContext && [...new Set(targets)].map(id => <Button key={id} variant="quiet" size="small" disabled={repairContext.disabled}
      onClick={() => { (repairContext.onAskRepair ?? editor?.onClose)?.(); ask(id, { report_id: report.id, item_id: itemId }) }}>
      {uiText('请助手修改 · {{id}}', { id })}</Button>)}
    {report.repairs?.filter(link => link.item_id === itemId).map(link => <details key={link.id}>
      <summary>{uiText(states[link.state || 'pending'])} · {link.suggestion}</summary>
      {link.changes.map((change, i) => <p key={i}>{change}</p>)}
      {repairContext && link.state === 'applied' && <ReviewProduct {...repairContext} report={report} itemId={itemId} link={link} pair={pair} />}
    </details>)}
  </div>
}

type ReviewCombination = {
  basis_hash: string
  combination: {
    source: CanvasCheckProduct['source']
    changed: boolean
    before: (string | null)[]
    after: (string | null)[]
  }[]
}

function ReviewProduct({ link, pair, cardId, canvasId, projectId, report, onReport, openReview, reports, repairModelId, disabled }:
  Props & { link: CanvasCheckRepair; pair: NonNullable<CanvasCheckReportRead['joint_products']> }) {
  const uiText = useUiText()
  const [products, setProducts] = useState<CanvasCheckProduct[]>()
  const [choice, setChoice] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState<ReviewCombination>()
  const [side, setSide] = useState<'left' | 'right'>(pair[0]?.source.card_id === link.target_id ? 'left' : 'right')
  const product = products?.find(row => productKey(row) === choice)
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (!products) {
        const response = await Canvases.canvasCheckProducts({ projectId, canvasId, cardId })
        setProducts(response.data?.filter(p => p.source.card_id === link.target_id && p.generation_status === 'succeeded'
          && (!report.product || pair.length || report.product.position === p.position)
          && (!pair.length || pair.some(row => row.source.card_id === link.target_id && row.source.position === p.position))
          && p.revision >= link.applied_revision! && (!report.materials?.length || report.materials.some(row =>
            row.source.card_id === link.target_id && row.source.position === p.position))) ?? [])
      } else if (product && repairModelId) {
        const response = await submitCheck(Canvases.canvasRepairReview, { projectId, canvasId, cardId, reportId: report.id, repairId: link.id,
          requestBody: { check_model_id: repairModelId, run_id: product.run_id, node_id: product.node_id, position: product.position,
            expected_calls: 1, confirmed_basis: confirmation?.basis_hash, joint_side: pair.length ? side : undefined } })
        if (response.data) { onReport(response.data); openReview?.(response.data.id) }
      }
      setConfirmation(undefined)
    } catch (reason) {
      const issue = reason instanceof ApiError ? reason.body?.data ?? reason.body?.detail : undefined
      setConfirmation(issue?.code === 'CHECK_REPAIR_BASIS_CHANGED' ? issue.target : undefined)
      setError(issue?.message || uiText('复验未受理，请核对新产物和验收模型'))
    } finally { setBusy(false) }
  }
  return <>
    <p>{uiText('写入修改后，请自行生成并选择新产物。')}</p>
    {link.review_ids?.map(id => {
      const review = reports?.find(entry => entry.id === id)
      return <Button key={id} size="small" variant="quiet" disabled={!review || !openReview}
        onClick={() => openReview?.(id)}>{uiText('查看复验')} · {review?.product?.run_id || id}</Button>
    })}
    {error && <Alert type="warning" message={error} />}
    {products?.length === 0 && <p>{uiText('暂无新产物')}</p>}
    {products?.length ? <>
      <label>{uiText('选择新产物')}<Select aria-label={uiText('选择新产物')} placeholder={uiText('请选择')} value={choice} onChange={value => { setChoice(value); setConfirmation(undefined); setError('') }} disabled={busy}
        options={products.map(row => ({ value: productKey(row), label: historicalProductOptionLabel(row) }))} /></label>
      {confirmation && <ol style={{ overflowWrap: 'anywhere' }}>{confirmation.combination.map(({ source, changed, before, after }) =>
        <li key={JSON.stringify(source)}>{source.card_id} · {source.position + 1} · {uiText(changed ? '材料已更换' : '材料未更换')}
          {changed && <div><del>{before.filter(Boolean).join(' · ')}</del></div>}
          <div>{after.filter(Boolean).join(' · ')}</div>
        </li>)}</ol>}
      {!!pair.length && <Select aria-label={uiText('替换接缝一侧')} value={side} onChange={value => { setSide(value); setConfirmation(undefined); setError('') }} disabled={busy}
        options={pair.map((row, i) => ({ value: i ? 'right' : 'left', label: historicalProductOptionLabel(row), disabled: row.source.card_id !== link.target_id }))} />}
      <p>{uiText('预计调用 {{count}} 次', { count: 1 })}</p>
      <Button size="small" disabled={disabled || !product || !repairModelId} loading={busy} onClick={() => void submit()}>{uiText(confirmation ? '确认当前组合并发起新验收' : '按原问题复验新产物')}</Button>
    </> : <Button variant="quiet" size="small" disabled={disabled} loading={busy}
      onClick={() => { if (products) setProducts(undefined); else void submit() }}>{uiText(products ? '返回' : '选择新产物')}</Button>}
  </>
}
