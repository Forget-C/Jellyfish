import { useContext } from 'react'
import { useUiText } from '../../../uiText'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import type { CanvasCheckReportRead } from '../../../services/generated'
import { CanvasEditorTitle } from './CanvasCardEditor'
import { CheckRepairContext } from './PromptEditingContext'

export type RepairContext = {
  onAskRepair?: () => void
  openReview?: (id: string) => void
  disabled?: boolean
}

const states = { pending: '待审批', rejected: '已拒绝', applied: '已应用', conflict: '写入冲突', failed: '写入失败', no_change: '未产生修改', superseded: '已替代' }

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
      {repairContext?.openReview && link.review_ids?.map(id => <Button key={id} variant="quiet" size="small"
        onClick={() => repairContext.openReview?.(id)}>{uiText('查看复验')} · {id}</Button>)}
    </details>)}
  </div>
}
