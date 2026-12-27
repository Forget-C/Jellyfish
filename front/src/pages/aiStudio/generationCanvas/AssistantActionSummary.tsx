import type { CanvasAssistantExchange } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import { useUiText } from '../../../uiText'
import { groupIsPending } from './AssistantProposal'

export function AssistantActionSummary({ turn, locate }: {
  turn: CanvasAssistantExchange
  locate: (label: string) => void
}) {
  const uiText = useUiText()
  const { proposal, layout, generation } = turn
  const edits = proposal?.groups ?? (proposal ? [{ id: '', state: proposal.state }] : [])
  const pending = edits.filter(group => groupIsPending(group, turn.approval_audit)).length
  if (Number(pending > 0) + Number(!!layout) + Number(!!generation) < 2) return null
  const layoutState = layout?.state === 'applied' ? uiText('布局已执行')
    : layout?.state === 'executing' ? uiText('布局已批准，执行结果待核实')
    : layout?.state === 'waiting' ? uiText('布局已批准，等待画布执行')
      : layout?.state === 'proposed' ? uiText('待审批') :
        layout?.state === 'stale' ? uiText('布局未执行，请核对当前卡片和位置') : uiText('建议已拒绝')
  const generationState = generation?.state === 'reapproval_required' ? uiText('生成输入已变化，待重新批准')
    : generation?.state === 'completed' ? uiText('已生成')
    : generation?.versions?.length ? uiText('已提交 {{count}} 版', { count: generation.versions.length })
      : generation?.state === 'waiting_approval' ? uiText('批准修改后生成')
        : generation?.state === 'failed' ? uiText('生成未完成')
          : generation?.state === 'stopped' ? uiText('尚未提交的生成已停止')
            : generation?.state === 'rejected' ? uiText('修改未获批准，未生成') : uiText('已排队，等待提交')
  return <WorkbenchChatDecision title={uiText('本轮执行摘要')}>
    <ul>
      {pending > 0 && <li>
        <span>{uiText('修改建议')} · </span>
        <span>{uiText('{{count}} 组待审批', { count: pending })}</span>
      </li>}
      {layout && <li>
        <WorkbenchButton variant="quiet" onClick={() => locate(uiText('布局建议'))}>{uiText('布局建议')}</WorkbenchButton>
        <span>{layoutState}</span>
      </li>}
      {generation && <li>
        <WorkbenchButton variant="quiet" onClick={() => locate(uiText('生成回执'))}>{uiText('生成回执')}</WorkbenchButton>
        <span>{generationState}</span>
      </li>}
    </ul>
  </WorkbenchChatDecision>
}
