import { submitCheck } from './submitCheck'
import { useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { Alert, Select } from 'antd'
import { useUiText } from '../../../uiText'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasJointChoices, CanvasJointPreview } from '../../../services/generated'
import { useCheckCard } from './CheckCardSession'
import { historicalProductOptionLabel } from './HistoricalCheckProduct'

type JointClip = CanvasJointChoices['products'][number]
const identity = (item: JointClip) => 'run_id' in item ? `${item.run_id}:${item.node_id}:${item.position}` : JSON.stringify([item.source.card_id, item.file_id])

export function JointCheckPanel({ onBack }: { onBack: () => void }) {
  const uiText = useUiText()
  const state = useCheckCard()
  const footer = useContext(CanvasEditorFooter)
  const { projectId, canvasId, cardId, checkModelId, cardName } = state
  const [choices, setChoices] = useState<CanvasJointChoices>()
  const [refresh, setRefresh] = useState(0)
  const { jointSelection: selected, setJointSelection: setSelected } = state
  const [preview, setPlan] = useState<{ basis: string; data: CanvasJointPreview }>()
  const basis = JSON.stringify([state.savedRevision, checkModelId, selected.map(identity)])
  const active = state.tab === 'post'
  // 衔接检查有自己的顺序、材料与预览，无需另选单份验收目标。
  const blocked = state.disabled || state.running || state.cancelling || state.documentPending
    || state.savedRevision === undefined || state.savedCard?.id !== cardId
  const available = choices?.products ?? []
  const availableIds = new Set(available.map(identity))
  const missing = !!choices && selected.some(row => !availableIds.has(identity(row)))
  const plan = preview?.basis === basis && !missing ? preview.data : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (preview && !plan) {
      setPlan(undefined)
      setError(uiText("检查依据或预计调用已变化，请重新确认"))
    }
  }, [preview, plan, uiText])
  useEffect(() => {
    if (!active) return
    let current = true
    setChoices(undefined)
    Canvases.canvasJointChoices({ projectId, canvasId, cardId }).then(response => {
      if (current && response.data) setChoices(response.data)
    }).catch(() => { if (current) setError(uiText("读取当前视频失败")) })
    return () => { current = false }
  }, [projectId, canvasId, cardId, uiText, active, state.savedRevision, checkModelId, refresh])

  const suggestions = choices?.segment_order.map(id => available.find(row =>
    row.source.card_id === id && 'run_id' in row && row.generation_status === 'succeeded')) ?? []
  const label = (row: JointClip) => `${cardName(row.source.card_id)} · ${historicalProductOptionLabel(row)}`
  const move = (index: number, step: number) => {
    const order = [...selected]
    order.splice(index + step, 0, ...order.splice(index, 1))
    setSelected(order)
  }
  const review = async () => {
    setBusy(true)
    setError('')
    const products = selected.map(row => 'run_id' in row
      ? { run_id: row.run_id, node_id: row.node_id, position: row.position }
      : { card_id: row.source.card_id, file_id: row.file_id })
    const options = { projectId, canvasId, cardId }
    try {
      if (!plan) {
        const { data } = await Canvases.canvasJointPreview({ ...options, requestBody: { products, check_model_id: checkModelId } })
        if (data) {
          setPlan({ basis, data })
          if (!data.estimated_calls) setRefresh(value => value + 1)
        }
      } else {
        const { data } = await submitCheck(Canvases.canvasJointRun, { ...options, requestBody: {
          products, check_model_id: checkModelId, expected_calls: plan.estimated_calls, basis_hash: plan.basis_hash,
        } })
        if (data) {
          state.setJoint(false)
          setSelected([])
          state.updateSelection({ quality: undefined })
          state.showReport(data)
          state.openReport(data.id)
        }
      }
    } catch {
      setRefresh(value => value + 1)
      setPlan(undefined)
      setError(uiText("检查依据或预计调用已变化，请重新确认"))
    } finally {
      setBusy(false)
    }
  }
  return <section className="canvas-editor-tab-page generation-check-page generation-check-report" aria-label={uiText("衔接检查")}>
    <Button size="small" variant="quiet" disabled={busy} onClick={onBack}>{uiText("返回单份产物")}</Button>
    <strong>{uiText("专业质量审看")} · {uiText("衔接检查")}</strong>
    <p>{uiText("请按播放顺序选择至少两份当前视频，只检查相邻接缝。")}</p>
    {error && !missing && <Alert type="warning" showIcon message={error} />}
    {!plan && <>
      <label>{uiText("添加当前视频")}
        <Select aria-label={uiText("添加当前视频")} showSearch optionFilterProp="label" value={null}
          disabled={busy} loading={!choices && !error} placeholder={uiText("请选择要检查的具体产物")}
          options={available.filter(row => !selected.some(item => identity(item) === identity(row))).map(row => ({ value: identity(row), label: label(row) }))}
          onChange={key => {
            const row = available.find(item => identity(item) === key)
            if (row) setSelected([...selected, row])
          }} />
      </label>
      {suggestions.length >= 2 && <Button variant="quiet" size="small" disabled={busy || suggestions.some(row => !row)}
        onClick={() => setSelected(suggestions.filter((row): row is JointClip => !!row))}>{uiText("按制作片段预填")}</Button>}
    </>}
    <ol aria-label={uiText("接缝顺序")}>
      {selected.map((row, index) => <li key={identity(row)} className="generation-check-item">
        <span>{index + 1} · {label(row)}</span>
        {choices && !availableIds.has(identity(row)) && <p role="alert">{uiText("所选产物已失效，请重新选择")}</p>}
        {!plan && <div>
          <Button size="small" variant="quiet" disabled={busy || !index} onClick={() => move(index, -1)}>{uiText("上移")}</Button>
          <Button size="small" variant="quiet" disabled={busy || index === selected.length - 1} onClick={() => move(index, 1)}>{uiText("下移")}</Button>
          <Button size="small" variant="quiet" disabled={busy} onClick={() => setSelected(selected.filter(item => item !== row))}>{uiText("移除")}</Button>
        </div>}
      </li>)}
    </ol>
    {plan && <>
      <p>{plan.scope}</p>
      {plan.reason && <Alert type="warning" showIcon message={plan.reason} />}
    </>}
    {active && footer && createPortal(<WorkbenchDialogActions className="generation-check-actions" secondary={plan &&
      <p>{plan.check_model_name || uiText("未选择验收模型")} · {uiText("预计调用 {{count}} 次", { count: plan.estimated_calls })}</p>}>
      {plan && <Button disabled={busy} onClick={() => setPlan(undefined)}>{uiText("取消确认")}</Button>}
      {plan
        ? <Button variant="primary" loading={busy} disabled={blocked || !choices || !plan.estimated_calls} onClick={() => void review()}>{uiText("确认衔接检查")}</Button>
        : <Button variant="primary" loading={busy} disabled={blocked || !choices || missing || selected.length < 2}
          onClick={() => void review()}>{uiText("核对衔接检查")}</Button>}
    </WorkbenchDialogActions>, footer)}
  </section>
}
