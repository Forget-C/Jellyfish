import { submitCheck } from './submitCheck'
import { Alert, Checkbox, Flex, Select, Spin } from 'antd'
import { createPortal } from 'react-dom'
import { CanvasEditorFooter } from './CanvasCardEditor'
import { useContext, useEffect, useRef, useState } from 'react'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasBatchEntry, CanvasCheckReportRead } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { checkExecutions, useCheckCard } from './CheckCardSession'
import { BasisDetails, FixedContent, MaterialList } from './CheckReportDetails'
import { HistoricalCheckProduct, historicalProductOptionLabel } from './HistoricalCheckProduct'
import { observationLabels, QualityChoices, type Quality } from './PostCheckPanel'

// 一份输出可同时用于逐份验收与多条共同要求，数量按实际材料去重。
function materialKeys(row: CanvasBatchEntry) {
  if (row.materials?.length) return row.materials.map(({ source }) => JSON.stringify([source.card_id, source.position]))
  return [JSON.stringify([row.target_card_id, row.product?.source.position ?? 0])]
}

function usableSingle(rows: CanvasBatchEntry[]) {
  const available = rows.filter(row => !row.reason)
  return new Set(available.flatMap(materialKeys)).size === 1 ? available.map(row => row.key) : []
}

function selectionIdentity(row: CanvasBatchEntry) {
  return JSON.stringify([row.target_card_id, row.product, row.content, row.materials,
    row.items?.filter(item => item.enabled).map(item => [item.id, item.requirement]), row.estimated_calls])
}

export function BatchCheck({ stage, original, onClose }: { onClose?: () => void; stage: 'pre' | 'post'; original?: CanvasCheckReportRead }) {
  const footer = useContext(CanvasEditorFooter)
  const t = useUiText()
  const state = useCheckCard()
  const { projectId, canvasId, cardId, checkModelId, disabled, documentPending, running } = state
  const [quality, setQuality] = useState<Quality>()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [entries, setEntries] = useState<CanvasBatchEntry[]>([])
  const [items, setItems] = useState<Record<string, string>>({})
  const [keys, setKeys] = useState<string[]>([])
  const [completedGroups, setCompletedGroups] = useState<string[]>([])
  const [reports, setReports] = useState<Map<string, string>>()
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const selected = entries.filter(row => keys.includes(row.key))
  const available = entries.filter(row => !row.reason)
  const unavailable = selected.some(row => row.reason)
  const modalities = selected.flatMap(row => row.materials?.length ? row.materials.map(item => item.modality)
    : [row.content?.modality ?? row.product?.modality ?? 'text'])
  // 补齐共同要求只授权它所需的材料，不额外勾选逐份验收。
  const included = new Set(selected.flatMap(row => !row.materials?.length || completedGroups.includes(row.key)
    ? materialKeys(row) : []))
  const missing = new Map<string, string[]>()
  for (const row of selected) {
    if (!row.materials?.length) continue
    const sources = materialKeys(row)
    const tokens = row.materials.filter((_, i) => !included.has(sources[i])).map(material => material.token)
    if (tokens.length) missing.set(row.key, tokens)
  }
  const allSelected = available.length > 0 && selected.length === available.length
  const calls = selected.reduce((total, row) => total + (missing.has(row.key) ? 0 : row.estimated_calls || 0), 0)
  const deselect = (key: string) => {
    setKeys(previous => previous.filter(value => value !== key))
    setCompletedGroups(previous => previous.filter(value => value !== key))
  }
  const selectAll = () => {
    const next = allSelected ? [] : available
    setKeys(next.map(row => row.key))
    const singles = new Set(next.filter(row => !row.materials?.length).flatMap(materialKeys))
    setCompletedGroups(next.filter(row => materialKeys(row).some(source => !singles.has(source))).map(row => row.key))
  }
  const previewSerial = useRef(0)
  const preview = async (refresh = false, mode?: Quality, conflict = false) => {
    const serial = ++previewSerial.current
    const switching = quality !== mode
    setOpen(true); setBusy(true); setReports(undefined)
    setError('')
    if (!refresh && !switching) { setEntries([]); setKeys([]); setItems({}); setCompletedGroups([]) }
    try {
      const response = await Canvases.canvasCheckBatchPreview({ projectId, canvasId, cardId, checkModelId, stage, quality: mode })
      if (previewSerial.current !== serial) return
      const rows = (response.data || []).filter(row => {
        if (!original) return true
        if (original.product) return original.product.source.card_id === row.product?.source.card_id
          && original.product.source.position === row.product.source.position
        if (stage === 'pre') return original.basis.target_card_id === row.target_card_id
        if (original.content) return original.content.card_id === row.content?.card_id
        const before = original.materials || []
        return !!row.materials?.length && before.length === row.materials.length && before.every(({ source }) =>
          row.materials?.some(current => current.source.card_id === source.card_id &&
            current.source.position === source.position && current.source.port_id === source.port_id))
      })
      setEntries(rows)
      if (switching) {
        const active = rows.filter(row => !row.materials?.length && included.has(materialKeys(row)[0]))
        setQuality(mode)
        setCompletedGroups([])
        setItems({})
        setKeys(active.length || selected.length ? active.map(row => row.key) : usableSingle(rows))
        return
      }
      const previous = new Map(selected.map(row => [selectionIdentity(row), row.key]))
      const usable = rows.filter(row => !row.reason)
      const single = usableSingle(rows).length > 0
      const kept = refresh ? rows.filter(row => previous.has(selectionIdentity(row))) : single ? usable : []
      setKeys(kept.map(row => row.key))
      if (refresh) {
        const oldKey = (row: CanvasBatchEntry) => previous.get(selectionIdentity(row))!
        setCompletedGroups(kept.filter(row => completedGroups.includes(oldKey(row))).map(row => row.key))
        setItems(Object.fromEntries(kept.map(row => [row.key, items[oldKey(row)] || ''])))
        const removed = selected.filter(old => !kept.some(row => selectionIdentity(row) === selectionIdentity(old)))
        const targets = removed.map(row => row.materials?.map(material => material.token).join(' · ')
          || (row.product && historicalProductOptionLabel(row.product)) || state.cardName(row.target_card_id))
        if (conflict || removed.length) setError([t("检查依据已变，请核对更新后的内容再重查"), ...targets].join(' · '))
      }
    } catch {
      if (previewSerial.current !== serial) return
      setEntries([]); setKeys([]); setError(t("读取检查依据或报告失败，请重试"))
    } finally { if (previewSerial.current === serial) setBusy(false) }
  }
  const submit = async () => {
    if (busy || submitting.current || !selected.length || missing.size || unavailable || reports) return
    submitting.current = true; setBusy(true); setError('')
    try {
      const response = await submitCheck(Canvases.canvasCheckBatchRun, { projectId, canvasId, cardId, requestBody: {
        item_ids: Object.fromEntries(selected.filter(row => items[row.key]).map(row => [row.key, items[row.key]])),
        stage, quality, keys: selected.map(row => row.key), check_model_id: checkModelId, expected_calls: calls,
      } })
      const accepted = response.data || []
      accepted.forEach(state.showReport)
      setQuality(undefined)
      setReports(new Map(accepted.map((report, index) => [selected[index].key, report.id])))
    } catch (issue) {
      if (issue instanceof ApiError && issue.status === 409) {
        setError(t("检查依据已变，请核对更新后的内容再重查"))
        await preview(true, quality, true)
      } else {
        setError(t("本次检查未完成，历史报告保留"))
        state.refresh()
      }
    } finally { submitting.current = false; setBusy(false) }
  }
  const load = useRef<() => void>()
  load.current = () => {
    if (!reports && !submitting.current) void preview(entries.length > 0, quality)
  }
  const inline = !original
  useEffect(() => {
    if (inline) load.current?.()
  }, [inline, stage, checkModelId, state.savedRevision])
  const close = () => {
    if (busy) return
    setOpen(false)
    onClose?.()
  }
  const actions = <WorkbenchDialogActions className="generation-check-actions" secondary={<span>{t("已选 {{count}} 份 · 预计调用 {{calls}} 次", { count: included.size, calls })}</span>}>
    <Button disabled={busy} onClick={close}>{t(reports ? '关闭' : '取消')}</Button>
    {!reports && <Button variant="primary" disabled={!selected.length || !!missing.size || unavailable || disabled || documentPending} loading={busy}
      onClick={() => void submit()}>{t("确认逐份验收")}</Button>}
  </WorkbenchDialogActions>
  const body = <Flex vertical gap="middle">
        <strong>{t(stage === 'post' ? '产物验收' : '生成前检查')} · {t('按要求验收')}</strong>
        {error && <Alert type="warning" message={error} />}
        {busy && <Spin />}
        {stage === 'post' && !original && !reports && <QualityChoices modalities={modalities} quality={quality}
          running={busy} chooseMode={mode => void preview(false, mode)} />}
        {unavailable && <Alert type="warning" message={t('所选材料与验收方式不兼容，请调整选择')} />}
        {!busy && !entries.length && !error && <p>{t(original ? "当前没有适用于原材料的要求，请核对连线和引用。" : "尚无生成结果")}</p>}
        {!busy && !reports && available.length > 1 && <Button size="small" variant="quiet"
          onClick={selectAll}>
          {t(allSelected ? '取消全选' : '全选')}
        </Button>}
        {!busy && entries.length > 0 && !available.length && <p role="status">{t('当前没有可执行的验收项目')}</p>}
        {entries.map((row, index) => {
          const product = row.product
          const materials = product ? [product] : (row.materials || [])
          const changedInput = materials.some(({ source, result_set_id }) => result_set_id &&
            state.modelOutputs?.[source.card_id]?.some(output => output.result_set_id === result_set_id &&
              output.source.position === source.position && output.basis_current === false))
          const reportId = reports?.get(row.key)
          const report = state.reports.find(item => item.id === reportId)
          const target = state.document.display_titles?.[`card:${row.target_card_id}`] || `${state.cardName(row.target_card_id)} · ${row.target_card_id.slice(0, 8)}`
          return <section key={row.key}>
            <Checkbox disabled={busy || (!!row.reason && !keys.includes(row.key) && !(quality && (row.product || row.content))) || !!reports} checked={keys.includes(row.key)}
              onChange={event => event.target.checked ? setKeys(previous => [...previous, row.key]) : deselect(row.key)}>
              {index + 1}. {row.materials?.length ? row.items?.map(item => item.requirement).join(' · ') : target}{product && <> · {t('当前输出')} · {historicalProductOptionLabel(product)}</>}
            </Checkbox>
            {!!row.materials?.length && !row.reason && (row.items?.length || 0) > 1 && <label>{t("选择验收要求")}
              <Select disabled={busy || !!reports} value={items[row.key] || ''} aria-label={t("选择验收要求")}
                options={[{ value: '', label: t("全部要求") }, ...(row.items || []).map(item => ({ value: item.id, label: item.requirement }))]}
                onChange={id => setItems(previous => ({ ...previous, [row.key]: id }))} />
            </label>}
            {missing.has(row.key) && <Flex wrap gap="small" align="center">
              <span role="alert">{t('缺少材料')} · {missing.get(row.key)?.join(' · ')}</span>
              <Button size="small" disabled={busy} onClick={() => setCompletedGroups(previous => [...previous, row.key])}>
                {t('补齐所需材料')}
              </Button>
              <Button size="small" variant="quiet" disabled={busy} onClick={() => deselect(row.key)}>{t('本次取消该要求')}</Button>
            </Flex>}
            {!!row.materials?.length && <MaterialList materials={row.materials} active={open} />}
            {changedInput && <Alert type="warning" showIcon message={t('生成输入已变化，仍按产出该结果时的输入验收。')} />}
            {row.reason && <p role="status">{row.reason}</p>}
            {row.basis && <details open={original ? true : undefined}>
              <summary>{state.modelName(row.check_model_id)} · {t(observationLabels[row.observation_method || 'text'])} · {t("{{count}} 次", { count: row.estimated_calls || 0 })}</summary>
              {!row.materials?.length && (product ? <HistoricalCheckProduct product={product} active={open} /> : row.content
                ? <FixedContent content={row.content} active={open} /> : <BasisDetails basis={row.basis} label={t("生成检查依据")} />)}
              <ul>{row.items?.filter(item => item.enabled && (!items[row.key] || item.id === items[row.key])).map(item => <li key={item.id}>{item.requirement || state.itemName(item)} {item.reason}</li>)}</ul>
            </details>}
            {reportId && <>
              {Array.from(new Set(report?.executions?.map(item => t(checkExecutions[item.status])))).join(' · ')}
              <Button size="small" onClick={() => { close(); state.openReport(reportId) }}>{t("查看报告")}</Button>
            </>}
          </section>
        })}
      </Flex>
  if (inline) return <section className="canvas-editor-tab-page generation-check-page generation-check-report">
    {body}
    {state.tab === stage && footer && createPortal(actions, footer)}
  </section>
  return <>
    <Button size="small" disabled={disabled || running || documentPending || busy} onClick={() => void preview(false, quality)}>{t("按当前要求选择材料重验")}</Button>
    <WorkbenchModal open={open} width={720} onCancel={close} title={t("逐份验收")} footer={actions}>{body}</WorkbenchModal>
  </>
}
