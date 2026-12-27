import { submitCheck } from './submitCheck'
import { postCategories } from './postCheckCategories'
import { useUiText } from '../../../uiText'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { createPortal } from 'react-dom'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { BasisDetails, CheckReportDetails, StandardScope, VideoAudioBasis } from './CheckReportDetails'
import { productApplicability, reportPending, useCheckCard } from './CheckCardSession'
import { useContext, useEffect, useState } from 'react'
import { Alert, Switch, Select } from 'antd'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasCheckProduct, CanvasCheckReportRead, CanvasPostCheckPreview, CanvasPostCheckRequest, CheckCard } from '../../../services/generated'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { HistoricalCheckProduct, historicalProductOptionLabel } from './HistoricalCheckProduct'

export type Quality = NonNullable<CanvasPostCheckRequest['quality']>
const qualityLabels = { artifacts: '画面异常', continuity: '穿帮', motion: '动作自然度', consistency: '文本一致性' }
const qualityCategories: Record<NonNullable<CanvasCheckProduct['modality']>, Quality[]> = {
  text: ['consistency'], image: ['artifacts', 'continuity'], video: ['artifacts', 'continuity', 'motion'],
}

type Modality = NonNullable<CanvasCheckProduct['modality']>

export function QualityChoices({ modalities, quality, running, chooseMode, onJoint }: {
  onJoint?: () => void
  modalities: Modality[]; quality?: Quality; running: boolean; chooseMode: (value?: Quality) => void
}) {
  const uiText = useUiText()
  const modes = (Object.keys(qualityLabels) as Quality[]).map(mode => ({
    value: mode, label: uiText(qualityLabels[mode]),
    disabled: (!!onJoint && !modalities.length) || modalities.some(modality => !qualityCategories[modality].includes(mode)),
  }))
  return <label>{uiText("验收方式")}
    <Select<Quality | 'standard' | 'joint'> aria-label={uiText("验收方式")} disabled={running} value={quality || 'standard'}
      options={[{ value: 'standard', label: uiText("按要求验收") }, ...modes, ...onJoint ? [{ value: 'joint' as const, label: uiText("衔接检查") }] : []]}
      onChange={value => value === 'joint' ? onJoint?.() : chooseMode(value === 'standard' ? undefined : value)} />
  </label>
}

export const observationLabels: Record<string, string> = {
  materials: '多材料验收', text: '文字模型检查', image: '图片模型检查', video_frame: '视频静帧检查',
  video_sequence: '视频序列检查', video_mixed: '视频序列与静帧检查',
}
const productKey = (product: CanvasCheckProduct) => `${product.run_id}:${product.node_id}:${product.position}`

type Props = {
  checkModelId?: string
  modelName: (id?: string | null) => string
  projectId: string
  canvasId: string
  cardId: string
  savedRevision?: number
  active: boolean
  disabled: boolean
  card: CheckCard
  updateCard: (card: CheckCard) => void
  configDisabled: boolean
  onRefreshReports: () => void
  targetReportId?: string
  targetSerial?: number
  onOpenReport: (id: string) => void
  onCancel: (id: string) => Promise<void>
  cancelling: boolean
  reports: CanvasCheckReportRead[]
  onReport: (report: CanvasCheckReportRead) => void
}

/** Preview the chosen product before any provider work, with the call count visible. */
export function PostCheckPanel({ checkModelId, modelName, projectId, canvasId, cardId, savedRevision, active, disabled, reports, onReport, card, updateCard, configDisabled, onRefreshReports, targetReportId, targetSerial, onOpenReport, onCancel, cancelling }: Props) {
  const uiText = useUiText()
  const { document, basis, comparable, targetId, modelOutputs, postSelection,
    updateSelection, setJoint, setPostTarget } = useCheckCard()
  const { product: selection, quality } = postSelection
  const footer = useContext(CanvasEditorFooter)
  const [products, setProducts] = useState<CanvasCheckProduct[]>()
  const selected = selection && productKey(selection)
  const chooseMode = (value?: Quality) => {
    updateSelection({ quality: value })
    setPreview(undefined)
    setError('')
  }
  const [preview, setPreview] = useState<CanvasPostCheckPreview>()
  const [refresh, setRefresh] = useState(0)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!active || savedRevision === undefined) return
    let current = true
    Canvases.canvasCheckProducts({ projectId, canvasId, cardId }).then(response => {
      if (!current) return
      const rows = (response.data || []).filter(row => row.source.card_id === targetId)
      setProducts(rows)
    }).catch(() => {
      if (current) { setProducts(undefined); setError(uiText("读取当前输出失败")) }
    })
    return () => { current = false }
  }, [uiText, projectId, canvasId, cardId, savedRevision, refresh, active, targetId])

  useEffect(() => {
    if (active && products?.length === 1 && !('product' in postSelection) && !targetReportId) {
      updateSelection({ product: products[0] })
    }
  }, [active, products, postSelection, targetReportId, updateSelection])

  useEffect(() => {
    if (!targetReportId || !products) return
    const report = reports.find(row => row.id === targetReportId)
    if (report?.product?.source.card_id === targetId) {
      setJoint(false); updateSelection({ product: report.product, quality: undefined })
      setPostTarget(undefined)
    }
  }, [targetReportId, targetSerial, reports, products, targetId, setJoint, updateSelection, setPostTarget])
  const currentOutputs = targetId ? modelOutputs?.[targetId] : undefined
  const currentOutput = (row: CanvasCheckProduct) => currentOutputs?.find(output => row.result_set_id &&
    output.result_set_id === row.result_set_id && output.source.position === row.source.position)
  const productLabel = (row: CanvasCheckProduct) => {
    const current = currentOutput(row)
    return (current ? uiText('当前输出') + ' · ' : '') + historicalProductOptionLabel(row)
  }
  const product = products?.find(row => productKey(row) === selected)
  const unavailable = !!selection && !!products && !product
  const incompatible = !!quality && !!product && !qualityCategories[product.modality ?? 'text'].includes(quality)
  const runId = incompatible ? undefined : product?.run_id
  const nodeId = product?.node_id
  const position = product?.position
  useEffect(() => {
    if (!active || runId === undefined || nodeId === undefined || position === undefined) return
    let current = true
    setPreview(undefined)
    Canvases.canvasPostCheckPreview({ projectId, canvasId, cardId, runId, nodeId, position, checkModelId, quality }).then(response => {
      if (current) setPreview(response.data || undefined)
    }).catch(() => { if (current) setError(uiText("读取所选当前输出失败")) })
    return () => { current = false }
  }, [uiText, projectId, canvasId, cardId, savedRevision, runId, nodeId, position, refresh, active, checkModelId, quality])
  const fixed = !incompatible && product && preview && preview.revision === savedRevision && productKey(preview.product) === selected ? preview : undefined
  const alreadyChecked = reports.some(report => report.product && productKey(report.product) === selected)
  const submit = async (itemId?: string) => {
    if (disabled || running || !fixed) return
    setRunning(true)
    setError('')
    try {
      const { run_id: selectedRun, node_id: selectedNode, position: selectedPosition } = fixed.product
      const response = await submitCheck(Canvases.canvasPostCheckRun, { projectId, canvasId, cardId, runId: selectedRun, nodeId: selectedNode,
        position: selectedPosition, requestBody: { quality, expected_revision: fixed.revision, basis_hash: fixed.basis.basis_hash,
          check_model_id: fixed.check_model_id, expected_calls: itemId ? 1 : fixed.estimated_calls, item_id: itemId } })
      if (response.data) {
        onReport(response.data)
        if (quality) chooseMode()
      }
    } catch (issue) {
      setError(issue instanceof ApiError && issue.status === 409 ? uiText("检查依据或预计调用已变化，请重新确认") : uiText("当前输出检查未受理"))
      setPreview(undefined)
      setRefresh(value => value + 1)
    } finally {
      setRunning(false)
    }
  }

  const report = reports.find(row => !row.joint_products?.length && row.product && productKey(row.product) === selected
    && (quality ? row.basis.basis_hash === fixed?.basis.basis_hash : true))
  const pending = reports.find(row => !row.joint_products?.length && row.product && productKey(row.product) === selected && reportPending(row))
  const selectedCategories = card.post_check_categories ?? postCategories.map(item => item.id)
  const action = <WorkbenchDialogActions className="generation-check-actions" secondary={<div role="status">{pending ? uiText("正在检查所选产物") : fixed ? <>{modelName(fixed.check_model_id)} · {uiText("产物 1 份 · {{value1}} · 预计调用 {{estimated_calls}} 次", { value1: uiText(observationLabels[fixed.observation_method ?? 'text']), estimated_calls: fixed.estimated_calls })}</> : uiText("请选择具体产物")}{fixed?.reason && <small>{fixed.reason}</small>}</div>}>
      {pending ? <Button loading={cancelling} disabled={configDisabled || cancelling || pending.executions?.every(row => !['queued', 'running'].includes(row.status) || row.cancel_requested)} onClick={() => void onCancel(pending.id)}>{uiText("取消本轮检查")}</Button>
        : <Button variant="primary" disabled={disabled || running || !fixed} loading={running} onClick={() => void submit()}>{fixed && !fixed.estimated_calls ? uiText("记录未执行原因") : quality ? uiText("开始审看") : alreadyChecked ? uiText("重新检查所选产物") : uiText("检查所选产物")}</Button>}
    </WorkbenchDialogActions>
  return <section className="canvas-editor-tab-page generation-check-page generation-check-report" aria-label={uiText("产物验收")}>
    {!quality && <fieldset className="generation-check-post-scope" aria-label={uiText("生成后检查项目范围")}>{postCategories.map(category => <label key={category.id}>{uiText(category.label)}<Switch size="small" aria-label={uiText(category.label)} checked={selectedCategories.includes(category.id)} disabled={configDisabled || running}
      onChange={checked => updateCard({ ...card, post_check_categories: checked ? [...new Set([...selectedCategories, category.id])] : selectedCategories.filter(id => id !== category.id) })} /></label>)}</fieldset>}
    {product && currentOutput(product)?.basis_current === false &&
      <Alert type="warning" showIcon message={uiText('生成输入已变化，仍按产出该结果时的输入验收。')} />}
    <p>{uiText("仅验收当前输出。新生成未完成、失败或取消时，仍使用上次正式结果。要验收历史成果，请在运行历史中另存为内容卡，再连接到这张验收卡。")}</p>
    {error && <Alert type="warning" showIcon message={error} />}
    <label>{uiText("当前输出")}
      <Select aria-label={uiText("当前输出")} placeholder={uiText("请选择要检查的具体产物")} value={unavailable ? historicalProductOptionLabel(selection) : selected} allowClear
        disabled={running} onChange={value => {
          updateSelection({ product: products?.find(row => productKey(row) === value) })
          setPreview(undefined)
          setError('')
        }}
        options={products?.map(row => ({ value: productKey(row),
          label: productLabel(row) }))} />
    </label>
    <Button size="small" variant="quiet" disabled={running}
      onClick={() => { setPreview(undefined); setError(''); setRefresh(value => value + 1); onRefreshReports() }}>{uiText("刷新当前输出和报告")}</Button>
    <QualityChoices modalities={product ? [product.modality ?? 'text'] : []} quality={quality} running={running}
      chooseMode={chooseMode} onJoint={() => setJoint(true)} />
    {quality && <p>{uiText("专业审看只提供风险和改进建议，不改变验收要求。")}</p>}
    {products?.length === 0 && <p>{uiText("尚无生成结果")}</p>}
    {unavailable && <p role="alert">{uiText("所选产物已失效，请重新选择")}</p>}
    {incompatible && <Alert type="warning" message={uiText('所选材料与验收方式不兼容，请调整选择')} />}
    {selected && !unavailable && !incompatible && !fixed && !error && <p role="status">{uiText("正在读取所选产物")}</p>}
    {fixed && <>
      <HistoricalCheckProduct product={fixed.product} active={active} />
      {fixed.observation_method === 'video_frame' && <p>{uiText("只观察实际解码的静帧。其他时刻、动作过程和音轨未核验。")}</p>}
      {(fixed.observation_method === 'video_sequence' || fixed.observation_method === 'video_mixed')
        && <p>{uiText("视频序列按采样画面核对可见过程，证据时间为模型估计。音轨和声画同步未核验。")}</p>}
      <VideoAudioBasis basis={fixed.basis} />
      <section aria-label={uiText("产出依据与现稿")}>
        <BasisDetails basis={fixed.basis} label={uiText("产出时输入")} />
        {comparable && basis && currentOutput(fixed.product)?.basis_current === false &&
          <BasisDetails basis={basis} label={uiText("现稿输入")} />}
      </section>
      {fixed.reason && <p>{fixed.reason}</p>}
      {quality ? fixed.items.map(item => <p key={item.id}>{item.requirement} {item.reason !== fixed.reason && item.reason}</p>)
        : fixed.items.map(item => <div className="generation-check-item" key={item.id}>
        <div className="generation-check-item-heading"><Switch size="small" aria-label={uiText("纳入生成后检查：{{card_id}}/{{field_id}}", { card_id: item.source.card_id, field_id: item.field_id })} checked={!card.disabled_items?.includes(item.id)} disabled={configDisabled || running}
          onChange={checked => updateCard({ ...card, disabled_items: checked ? (card.disabled_items || []).filter(id => id !== item.id) : [...(card.disabled_items || []), item.id] })} /><span>{item.label}</span></div>
        <details><summary>{item.requirement}</summary><StandardScope item={item} /><p>{uiText("原要求：")}{item.requirement}</p><details><summary>{uiText("历史来源身份")}</summary><p>{item.source.card_id} / {item.field_id}</p></details>
        {(() => {
          const latest = reports.find(row => !row.joint_products?.length && row.product && productKey(row.product) === selected && (row.results.some(result => result.item_id === item.id) || row.executions?.some(execution => execution.item_id === item.id)))
          return latest && <><CheckReportDetails report={latest} itemId={item.id} applicability={previous => productApplicability(latest, previous, document)} repairContext={{ projectId, canvasId, cardId, disabled: disabled || configDisabled || cancelling, onReport, reports, openReview: onOpenReport, repairModelId: fixed.check_model_id }} /><Button variant="quiet" size="small" onClick={() => onOpenReport(latest.id)}>{uiText("查看对应报告")}</Button></>
        })()}</details>
        {!item.enabled && <p>{uiText("未纳入整份产物检查，可单项执行")}</p>}
        {item.availability === 'ready' ? <small>{uiText("单项预计调用 1 次")}</small> : <p>{uiText("无法判断 ·")} {item.reason}</p>}
        <Button size="small" disabled={disabled || running || !!pending || item.availability !== 'ready'}
          onClick={() => void submit(item.id)}>{alreadyChecked ? uiText("重新检查此项") : uiText("检查此项")}</Button>
      </div>)}

    </>}
    {report && <section aria-label={uiText("所选产物检查结果")} className="generation-check-item-result">
      {report.items.some(item => item.label === '专业审看') && <CheckReportDetails report={report} applicability={previous => productApplicability(report, previous, document)} />}
      <p>{uiText("最近一次")}{report.scope === 'item' ? uiText("单项") : uiText("整份产物")}{uiText("检查 ·")} {report.results.length} {uiText("项结论，仅适用于所选固定产物")}</p>
      <Button variant="quiet" onClick={() => onOpenReport(report.id)}>{uiText("查看对应报告")}</Button>
    </section>}
    {active && footer && createPortal(action, footer)}
  </section>
}
