import { useRef, useState } from 'react'
import type { CanvasSnapshot, CanvasAssistantGenerationApproval, CanvasAssistantGenerationInput, CanvasAssistantGenerationRead } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchChatDecision } from '../../../components/workbench/WorkbenchChatDecision'
import { useUiText } from '../../../uiText'
import { CancellationStatus } from './CancellationStatus'
import { CanvasAssistantEvidence } from './CanvasAssistantAttachments'

/** Present the authorization and its existing canvas run receipts. */
export function AssistantGeneration({ generation, runs, openRun, cancelRun, reapprove, approvalDisabled }: {
  runs?: CanvasSnapshot['runs']
  generation: CanvasAssistantGenerationRead
  openRun: (runId: string) => void
  cancelRun: (runId: string) => Promise<void>
  reapprove: (command: CanvasAssistantGenerationApproval) => Promise<void>
  approvalDisabled: boolean
}) {
  const uiText = useUiText()
  const [cancelling, setCancelling] = useState<string>()
  const [cancelError, setCancelError] = useState(false)
  const [approving, setApproving] = useState(false)
  const [approvalError, setApprovalError] = useState(false)
  const pendingApproval = useRef<CanvasAssistantGenerationApproval>()
  const difference = generation.changed_input
  const acceptInput = async () => {
    if (!difference || approving) return
    const { revision, basis_hash } = difference
    if (pendingApproval.current?.revision !== revision || pendingApproval.current.basis_hash !== basis_hash) {
      pendingApproval.current = { revision, basis_hash, decision_id: crypto.randomUUID() }
    }
    setApproving(true)
    setApprovalError(false)
    try {
      await reapprove(pendingApproval.current)
      pendingApproval.current = undefined
    } catch { setApprovalError(true) }
    finally { setApproving(false) }
  }
  const inputDetails = (input: CanvasAssistantGenerationInput) => [
    input.text, uiText('模型及参数'), JSON.stringify(input.model, null, 2),
    ...(input.media.length ? [uiText('生成使用的素材'), JSON.stringify(input.media, null, 2)] : []),
  ].join('\n')
  const cancel = async (runId: string) => {
    setCancelling(runId)
    setCancelError(false)
    try { await cancelRun(runId) }
    catch { setCancelError(true) }
    finally { setCancelling(undefined) }
  }
  const states: Record<CanvasAssistantGenerationRead['state'], string> = {
    waiting_approval: uiText("批准修改后生成"),
    queued: uiText("已排队，等待提交"),
    running: generation.versions?.some(version => version.state === 'unknown')
      ? uiText('已受理，生成结果待核实') : uiText("生成进行中"),
    completed: uiText("已生成"),
    failed: uiText("生成未完成"),
    rejected: uiText("修改未获批准，未生成"),
    stopped: uiText("尚未提交的生成已停止"),
    reapproval_required: difference?.requires_parameter_confirmation ? uiText('待确认本次省略的输入')
      : difference?.requires_reference_confirmation ? uiText('待确认本次省略的参考素材') : uiText('生成输入已变化，待重新批准'),
  }
  const versionStates: Record<string, string> = {
    succeeded: uiText("已生成"),
    queued: uiText("已排队，等待提交"),
    running: uiText("生成进行中"),
    failed: uiText("生成未完成"),
    unknown: uiText('已受理，生成结果待核实'),
    cancelled: uiText("本地已停止"),
  }
  return <div className="canvas-assistant-generation" role="status" aria-label={uiText("生成回执")}>
    <div>{uiText("已授权生成版本数")} {generation.requested_count} · {states[generation.state]}</div>
    {generation.state === 'stopped' && <small>
      {uiText('未提交 {{count}} 版，授权已失效。继续生成需重新授权。', {
        count: generation.requested_count - (generation.versions?.length ?? 0),
      })}
      {!!generation.versions?.length && uiText('已受理的生成可能计费，停止后续执行不会取消这些任务。')}
    </small>}
    {(generation.versions ?? []).map(version => {
      const node = runs?.find(run => run.id === version.run_id)?.nodes[0]
      const cancellingNode = node && (node.stage === 'cancelling' || node.status === 'cancelled')
      return <div key={version.request_id}>
        {uiText("版本")} {version.version} · {cancellingNode ? <CancellationStatus node={node} /> : versionStates[version.state] ?? version.state}
        <WorkbenchButton variant="quiet" onClick={() => openRun(version.run_id)}>{uiText("查看运行")}</WorkbenchButton>
        {!cancellingNode && ['queued', 'running'].includes(version.state) && <WorkbenchButton variant="quiet"
          disabled={Boolean(cancelling)} loading={cancelling === version.run_id}
          onClick={() => { void cancel(version.run_id) }}>{uiText("取消生成")}</WorkbenchButton>}
        {version.error && <small>{version.error}</small>}
      </div>
    })}
    {!!generation.omitted_references?.length && <ul aria-label={uiText('本次省略的参考素材')}>
      {generation.omitted_references.map((item, index) => <li key={index}>{item}</li>)}
    </ul>}
    {!!generation.omitted_parameters?.length && <ul aria-label={uiText('本次省略的参数')}>
      {generation.omitted_parameters.map((item, index) => <li key={index}>{uiText(item)}</li>)}
    </ul>}
    {difference && <WorkbenchChatDecision title={difference.requires_parameter_confirmation ? uiText('核对本次输入及省略项')
      : difference.requires_reference_confirmation ? uiText('核对本次输入与省略的参考素材') : uiText('核对新的生成输入')}
      actions={<WorkbenchButton variant="primary" loading={approving} disabled={approvalDisabled}
        onClick={() => { void acceptInput() }}>{(difference.requires_reference_confirmation || difference.requires_parameter_confirmation)
          ? uiText('确认省略并生成') : uiText('批准按新输入生成')}</WorkbenchButton>}>
      <details open>
        <summary>{uiText('查看差异')}</summary>
        <dl>
          <dt>{uiText('原值')}</dt><dd>{difference.before ? inputDetails(difference.before) : '—'}</dd>
          <dt>{uiText('拟议值')}</dt><dd>{inputDetails(difference.after)}</dd>
        </dl>
      </details>
      {approvalError && <p role="alert">{uiText('未能完成审批，请核对画布状态后重试。')}</p>}
    </WorkbenchChatDecision>}
    {cancelError && <p role="alert">{uiText("暂时无法取消生成")}</p>}
    {generation.error && generation.state !== 'rejected' && <small>{generation.error}</small>}
    {generation.review?.state === 'waiting' && <div>{uiText("等待生成结果以审看")}</div>}
    {generation.review?.state === 'reviewing' && <div>{uiText("正在审看生成结果")}</div>}
    {generation.review?.state === 'stopped' && <div>{uiText("已停止后续审看")}</div>}
    {generation.review?.results?.map(result => <div key={result.run_id}>
      <span>{uiText("审看结果")} · {uiText("版本")} {result.version}</span>
      <WorkbenchButton variant="quiet" onClick={() => openRun(result.run_id)}>{uiText("查看审看的运行")}</WorkbenchButton>
      {!!result.evidence?.length && <CanvasAssistantEvidence attachments={result.evidence} />}
      {!!result.skills?.length && <small>{result.skills.map(skill => skill.name + ' · ' + skill.version).join('、')}</small>}
      <p>{result.reply}</p>
    </div>)}
  </div>
}
