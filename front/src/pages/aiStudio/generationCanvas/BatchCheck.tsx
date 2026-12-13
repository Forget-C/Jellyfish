import { submitCheck } from './submitCheck'
import { Alert, Checkbox, Flex, Select, Spin } from 'antd'
import { useRef, useState } from 'react'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasBatchEntry, CanvasCheckReportRead, OutputIdentity } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { checkExecutions, useCheckCard } from './CheckCardSession'
import { BasisDetails, FixedContent, MaterialList } from './CheckReportDetails'
import { HistoricalCheckProduct, historicalProductOptionLabel } from './HistoricalCheckProduct'
import { observationLabels } from './PostCheckPanel'

function sourceKey(source: OutputIdentity) {
  return JSON.stringify([source.canvas_id, source.card_id, source.port_id, source.object_id ?? source.position])
}

function selectionIdentity(row: CanvasBatchEntry) {
  return JSON.stringify([row.target_card_id, row.product, row.content, row.materials, row.check_model_id,
    row.items?.filter(item => item.enabled).map(item => [item.id, item.requirement]), row.estimated_calls])
}

export function BatchCheck({ stage, original }: { stage: 'pre' | 'post'; original?: CanvasCheckReportRead }) {
  const t = useUiText()
  const state = useCheckCard()
  const { projectId, canvasId, cardId, checkModelId, disabled, documentPending, running } = state
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [entries, setEntries] = useState<CanvasBatchEntry[]>([])
  const [products, setProducts] = useState<CanvasBatchEntry[]>([])
  const [versions, setVersions] = useState<Record<string, string>>({})
  const [items, setItems] = useState<Record<string, string>>({})
  const [keys, setKeys] = useState<string[]>([])
  const [reports, setReports] = useState<Map<string, string>>()
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const selected = entries.filter(row => keys.includes(row.key))
  const calls = selected.reduce((total, row) => total + (row.estimated_calls || 0), 0)
  const preview = async (refresh = false, choices: Record<string, string> = {}) => {
    setOpen(true); setBusy(true); setReports(undefined)
    setError(''); setVersions(choices)
    if (!refresh) { setEntries([]); setKeys([]); setItems({}) }
    try {
      const response = await Canvases.canvasCheckBatchPreview({ projectId, canvasId, cardId, checkModelId, stage, versionKeys: Object.values(choices) })
      setProducts((response.data || []).filter(row => row.product))
      const rows = (response.data || []).filter(row => {
        if (!original) return true
        if (original.content) return original.content.card_id === row.content?.card_id
        const before = original.materials || []
        return !!row.materials?.length && before.length === row.materials.length && before.every(({ source }) =>
          row.materials?.some(current => current.source.card_id === source.card_id &&
            current.source.position === source.position && current.source.port_id === source.port_id))
      })
      setEntries(rows)
      const previous = new Map(selected.map(row => [selectionIdentity(row), items[row.key]]))
      const kept = rows.filter(row => !row.reason && (refresh ? previous.has(selectionIdentity(row)) : !original && row.current))
      setKeys(kept.map(row => row.key))
      if (refresh) {
        setItems(Object.fromEntries(kept.map(row => [row.key, previous.get(selectionIdentity(row)) || ''])))
        const removed = selected.filter(old => !kept.some(row => selectionIdentity(row) === selectionIdentity(old)))
        const targets = removed.map(row => row.materials?.map(material => material.token).join(' · ')
          || (row.product && historicalProductOptionLabel(row.product)) || state.cardName(row.target_card_id))
        if (removed.length || !Object.keys(choices).length) setError([t("检查依据已变，请核对更新后的内容再重查"), ...targets].join(' · '))
      }
    } catch {
      setEntries([]); setKeys([]); setError(t("读取检查依据或报告失败，请重试"))
    } finally { setBusy(false) }
  }
  const submit = async () => {
    if (busy || submitting.current || !selected.length || reports) return
    submitting.current = true; setBusy(true); setError('')
    try {
      const response = await submitCheck(Canvases.canvasCheckBatchRun, { projectId, canvasId, cardId, requestBody: {
        version_keys: Object.values(versions),
        item_ids: Object.fromEntries(selected.filter(row => items[row.key]).map(row => [row.key, items[row.key]])),
        stage, keys: selected.map(row => row.key), check_model_id: checkModelId, expected_calls: calls,
      } })
      const accepted = response.data || []
      accepted.forEach(state.showReport)
      setReports(new Map(accepted.map((report, index) => [selected[index].key, report.id])))
      state.setCheckModelId(undefined)
    } catch (issue) {
      if (issue instanceof ApiError && issue.status === 409) {
        setError(t("检查依据已变，请核对更新后的内容再重查"))
        await preview(true)
      } else {
        setError(t("本次检查未完成，历史报告保留"))
        state.refresh()
      }
    } finally { submitting.current = false; setBusy(false) }
  }
  const close = () => { if (!busy) setOpen(false) }
  return <>
    <Button size="small" disabled={disabled || running || documentPending || busy} onClick={() => void preview()}>{t(original ? "按当前要求选择材料重验" : "批量验收")}</Button>
    <WorkbenchModal open={open} width={720} onCancel={close} title={t("逐份验收")}
      footer={<WorkbenchDialogActions secondary={<span>{t("已选 {{count}} 份 · 预计调用 {{calls}} 次", { count: selected.length, calls })}</span>}>
        <Button disabled={busy} onClick={close}>{t(reports ? '关闭' : '取消')}</Button>
        {!reports && <Button variant="primary" disabled={!selected.length || disabled || documentPending} loading={busy}
          onClick={() => void submit()}>{t("确认逐份验收")}</Button>}
      </WorkbenchDialogActions>}>
      <Flex vertical gap="middle">
        {error && <Alert type="warning" message={error} />}
        {busy && <Spin />}
        {!busy && !entries.length && !error && <p>{t(original ? "当前没有适用于原材料的要求，请核对连线和引用。" : "尚无生成结果")}</p>}
        {entries.map((row, index) => {
          const product = row.product
          const reportId = reports?.get(row.key)
          const report = state.reports.find(item => item.id === reportId)
          const target = state.document.display_titles?.[`card:${row.target_card_id}`] || `${state.cardName(row.target_card_id)} · ${row.target_card_id.slice(0, 8)}`
          return <section key={row.key}>
            <Checkbox disabled={busy || !!row.reason || !!reports} checked={keys.includes(row.key)}
              onChange={event => setKeys(previous => event.target.checked ? [...previous, row.key] : previous.filter(key => key !== row.key))}>
              {index + 1}. {row.materials?.length ? row.items?.map(item => item.requirement).join(' · ') : target}{product && <> · {t(row.current ? '当前输出' : '历史产物')} · {historicalProductOptionLabel(product)}</>}
            </Checkbox>
            {!reports && row.materials?.map(material => {
              const source = sourceKey(material.source)
              const options = products.filter(entry => entry.product && sourceKey(entry.product.source) === source)
              if (!options.length || (options.length === 1 && options[0].current)) return null
              return <label key={source}>{material.token} · {t("材料版本")}
                <Select disabled={busy} value={versions[source] || ''} aria-label={`${material.token} ${t("材料版本")}`}
                  options={[{ value: '', label: t("当前输出") }, ...options.filter(entry => !entry.current).map(entry => ({
                    value: entry.key, label: historicalProductOptionLabel(entry.product!),
                  }))]} onChange={key => {
                    const next = { ...versions }
                    if (key) next[source] = key
                    else delete next[source]
                    void preview(true, next)
                  }} />
              </label>
            })}
            {!!row.materials?.length && !row.reason && (row.items?.length || 0) > 1 && <label>{t("选择验收要求")}
              <Select disabled={busy || !!reports} value={items[row.key] || ''} aria-label={t("选择验收要求")}
                options={[{ value: '', label: t("全部要求") }, ...(row.items || []).map(item => ({ value: item.id, label: item.requirement }))]}
                onChange={id => setItems(previous => ({ ...previous, [row.key]: id }))} />
            </label>}
            {!!row.materials?.length && <MaterialList materials={row.materials} active={open} />}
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
    </WorkbenchModal>
  </>
}
