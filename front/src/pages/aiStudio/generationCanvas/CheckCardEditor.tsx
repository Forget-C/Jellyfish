import { AcceptanceRequirementsEditor } from './AcceptanceRequirementsEditor'
import { postCategories } from './postCheckCategories'
import { currentLanguage } from '../../../i18n'
import { uiText, useUiText } from '../../../uiText'
import { CheckStatus } from './CheckStatus'
import { CaretRightOutlined } from '@ant-design/icons'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, ConfigProvider, Input, Select, Switch, Tooltip, theme } from 'antd'
import type { AutomaticCheck, TextModelCard, ImageModelCard, VideoModelCard, CanvasCheckItem, CanvasCheckReportRead, CheckCard } from '../../../services/generated'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { CanvasEditorFooter, CanvasEditorTitle } from './CanvasCardEditor'
import { CanvasEditorTabs } from './CanvasEditorTabs'
import { JointCheckPanel } from './JointCheckPanel'
import { PostCheckPanel } from './PostCheckPanel'
import { BasisDetails, CheckReportDetails, StandardScope } from './CheckReportDetails'
import { checkApplicability, productApplicability, reportPending, useCheckCard } from './CheckCardSession'
import './checkCard.css'

export function checkReportLabel(report: CanvasCheckReportRead) {
  const time = new Date(report.created_at).toLocaleString(currentLanguage(), { hour12: false })
  if (report.joint_products?.length) return `${time} · ${uiText("联合验收")} · ${report.joint_products.map(row => row.source.card_id).join(' → ')}`
  const subject = report.product ? uiText("产物 {{position}} · 运行 {{run}}", { position: report.product.position + 1, run: report.product.run_id.slice(0, 8) }) : uiText("目标 {{id}}", { id: report.basis.target_card_id.slice(0, 8) })
  return `${time} · ${uiText(report.automatic ? '自动生成后' : report.product ? '生成后' : '生成前')} · ${uiText(report.recheck ? '复核' : report.scope === 'item' ? '单项' : '整卡')} · ${subject}`
}

/** 配置变化提示针对选中的历史报告，不改变历史结论及其固定依据。 */
function ReportChanges({ report }: { report: CanvasCheckReportRead }) {
  const uiText = useUiText()
  const { savedCard, comparable, basis, items, preview } = useCheckCard()
  const saved = !report.automatic && savedCard?.type === 'review.check' ? savedCard as CheckCard : undefined
  const config = report.configuration
  const sorted = (values?: string[]) => JSON.stringify([...(values || [])].sort())
  const rangeChanged = saved && config && (sorted(config.categories) !== sorted(report.product ? saved.post_check_categories : saved.enabled_categories)
    || sorted(config.disabled_items) !== sorted(saved.disabled_items?.filter(id => id.startsWith('R') === !!report.product))
    || !report.product && JSON.stringify(Object.entries(config.scope_notes).sort()) !== JSON.stringify(Object.entries(saved.scope_notes || {}).sort()))
  const enabled = items.filter(item => item.enabled).map(item => item.id)
  const selectionChanged = !report.product && comparable && basis?.target_card_id === report.basis.target_card_id && report.enabled_item_ids
    && (enabled.length !== report.enabled_item_ids.length || report.enabled_item_ids.some(id => !enabled.includes(id)))
  return <>
    {selectionChanged && !rangeChanged && <p role="status">{uiText("当前启用项目与报告生成时不同。此报告只覆盖当时执行的项目。")}</p>}
    {!report.automatic && comparable && (preview?.check_model_id ?? null) !== (report.check_model_id ?? null) && <p role="status">{uiText("当前检查模型与本报告使用的模型不同。")}</p>}
    {rangeChanged && <p role="status">{uiText("当前检查范围设置与本报告不同。")}</p>}
  </>
}

type AutomaticTarget = TextModelCard | ImageModelCard | VideoModelCard

function AutomaticCheckSettings({ target }: { target: AutomaticTarget }) {
  const uiText = useUiText()
  const { document, disabled, onChange, models, cardName } = useCheckCard()
  const settings = target.automatic_check ?? {}
  const selected = settings.post_check_categories ?? postCategories.map(category => category.id)
  const update = (patch: AutomaticCheck) => onChange({ ...target, automatic_check: { ...settings, ...patch } })
  const linked = new Set(document.edges?.filter(edge => edge.source_card === target.id && edge.target_port === 'check_basis').map(edge => edge.target_card))
  const profiles = document.cards?.filter((card): card is CheckCard => linked.has(card.id) && card.type === 'review.check')
  const options = (models || []).filter(model => model.category === 'text').map(model => ({ value: model.id, label: model.name }))
  if (settings.check_model_id && !options.some(option => option.value === settings.check_model_id)) {
    options.push({ value: settings.check_model_id, label: uiText("已保存的模型暂不可用") })
  }
  return <section className="canvas-editor-tab-page generation-check-page generation-check-report" aria-label={uiText("自动验收")}>
    <label className="generation-check-category-toggle">{uiText("完整交付后自动检查")}
      <Switch aria-label={uiText("完整交付后自动检查")} checked={!!settings.enabled} disabled={disabled}
        onChange={enabled => update({ enabled })} /></label>
    {profiles?.map(profile => <Button key={profile.id} disabled={disabled} onClick={() => update({
      check_model_id: profile.check_model_id ?? null,
      post_check_categories: postCategories.filter(category => profile.post_check_categories?.includes(category.id) ?? true).map(category => category.id),
      disabled_items: profile.disabled_items ?? [],
    })}>{uiText("复制检查配置")} · {cardName(profile.id)}</Button>)}
    <label>{uiText("自动验收模型")}<Select aria-label={uiText("自动验收模型")} placeholder={uiText("沿用默认验收模型")}
      allowClear disabled={disabled} value={settings.check_model_id ?? undefined} options={options}
      onChange={value => update({ check_model_id: value ?? null })} /></label>
    <fieldset className="generation-check-post-scope" aria-label={uiText("生成后检查项目范围")}>
      {postCategories.map(category => <label key={category.id}>{uiText(category.label)}
        <Switch size="small" aria-label={uiText(category.label)} checked={selected.includes(category.id)} disabled={disabled}
          onChange={checked => update({ post_check_categories: checked ? [...selected, category.id] : selected.filter(id => id !== category.id) })} />
      </label>)}
    </fieldset>
  </section>
}

/** 单会话的详情投影；页签浏览不会提交任务或替换正在阅读的报告。 */
export function CheckCardEditor({ onAskRepair }: { onAskRepair?: () => void }) {
  const uiText = useUiText()
  const state = useCheckCard()
  const { direct, card, items, categories, reports, basis, selectedCategories, included, disabled, running, cancelling,
    loading, blocked, ready, comparable, projectId, canvasId, cardId, savedRevision, editorOpen, documentPending,
    automaticCheckRunId, onChange, run, cancel, showReport, itemName, itemState, latest, tab, setTab } = state
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const visible = useContext(CanvasEditorTitle)?.open ?? !!editorOpen
  const { token } = theme.useToken()
  const owner = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState<string[]>([])
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const scrollPositions = useRef<Record<string, number>>({})
  const handledItem = useRef<typeof state.itemTarget>()
  const { reportFilter: filter, setReportFilter: setFilter } = state
  const models = (state.models || []).filter(model => model.category === 'text')
  const modelOptions = models.map(model => ({ value: model.id, label: model.name }))
  if (card.check_model_id && !models.some(model => model.id === card.check_model_id)) modelOptions.push({ value: card.check_model_id, label: uiText("已保存的模型暂不可用") })
  const visibleReports = reports.filter(report => filter === 'all' || (filter === 'post') === !!report.product)
  const selectedId = state.selectedReportId
  const { reportSelection } = state
  const selectedItemId = reportSelection?.itemId
  const report = selectedId ? visibleReports.find(row => row.id === selectedId) : visibleReports[0]
  const hasReportItem = !selectedItemId || !!report?.items.some(item => item.id === selectedItemId)
    || !!report?.omitted?.some(item => item.item_id === selectedItemId)
  const pending = state.currentPending
  const firstVisibleId = visibleReports[0]?.id
  const selectReport = state.setSelectedReportId
  useEffect(() => {
    if (tab === 'history' && !selectedId && firstVisibleId) selectReport(firstVisibleId)
  }, [tab, selectedId, firstVisibleId, selectReport])
  const recheck = { projectId, canvasId, disabled: disabled || cancelling, onReport: showReport,
    onAskRepair, reports, openReview: state.openReport, repairModels: models }
  // The retained editor may be display:none while another card is open.
  useLayoutEffect(() => {
    if (!visible) return
    const page = owner.current?.querySelector<HTMLElement>('.ant-tabs-tabpane-active .canvas-editor-tab-page')
    if (page) page.scrollTop = scrollPositions.current[tab] ?? 0
  }, [tab, visible])
  useLayoutEffect(() => {
    if (reportSelection?.itemId) {
      scrollPositions.current.history = 0
      const page = owner.current?.querySelector<HTMLElement>('.ant-tabs-tabpane-active .canvas-editor-tab-page')
      if (page) page.scrollTop = 0
    }
  }, [reportSelection])

  const targetItem = items.find(item => item.id === state.itemTarget?.id)
  useLayoutEffect(() => {
    const target = state.itemTarget
    if (!target || target === handledItem.current || !targetItem || !visible || tab !== 'pre') return
    const frame = requestAnimationFrame(() => {
      const row = owner.current?.querySelector<HTMLElement>(`[data-check-item="${CSS.escape(target.id)}"]`)
      if (!row?.getClientRects().length) return
      handledItem.current = target
      row.scrollIntoView({ block: 'nearest' })
      row.querySelector<HTMLElement>('.generation-check-item-title')?.focus({ preventScroll: true })
    })
    setOpenGroups(previous => previous[targetItem.category] === true ? previous : { ...previous, [targetItem.category]: true })
    setExpanded(previous => previous.includes(target.id) ? previous : [...previous, target.id])
    return () => cancelAnimationFrame(frame)
  }, [state.itemTarget, targetItem, visible, tab])
  const applicability = (selected: CanvasCheckReportRead) => (item: typeof items[number] | undefined) => comparable
    ? checkApplicability(item, items.find(row => row.id === item?.id), selected.basis.target_card_id === basis?.target_card_id)
    : '待核对当前检查依据'
  const sourceAction = (item: CanvasCheckItem, historical = false) => state.canLocateSource(item)
    ? <Button size="small" variant="quiet" onClick={() => state.onLocateDesign?.(item.source.card_id, item.field_id)}>{historical ? uiText("定位当前来源") : uiText("定位来源")}</Button>
    : <small>{uiText("当前来源不可定位")}</small>
  const updateScope = (id: string, value: string) => {
    const notes = { ...card.scope_notes }
    if (value.trim()) notes[id] = value
    else delete notes[id]
    onChange({ ...card, scope_notes: notes })
  }
  const action = <WorkbenchDialogActions className="generation-check-actions" secondary={<div role="status">{state.reason || uiText("本次已启用 {{length}} 项 · 预计调用 {{calls}} 次", { length: state.enabledItems.length, calls: state.preview?.estimated_calls || 0 })}{pending && <small>{uiText("本轮完成")} {pending.executions?.filter(row => !['queued', 'running'].includes(row.status)).length || 0}／{pending.executions?.length || 0} {uiText("项模型检查")}</small>}</div>}>
    {pending ? <Button loading={cancelling} disabled={disabled || cancelling || pending.executions?.every(row => !['queued', 'running'].includes(row.status) || row.cancel_requested)} onClick={() => void cancel(pending.id)}>{uiText("取消本轮检查")}</Button>
      : <Button variant="primary" loading={running} disabled={blocked || !ready} onClick={() => void run()}>{reports.some(row => !row.product) ? uiText("重新检查") : uiText("检查")}</Button>}
  </WorkbenchDialogActions>
  const pre = <section className="canvas-editor-tab-page generation-check-page" aria-label={uiText("生成前检查")}>
    <div className="generation-check-intro"><span>{uiText("仅核对本次采用的要求，结论供生成决策参考。")}</span><Button variant="quiet" size="small" disabled={loading || running || documentPending} onClick={state.refresh}>{uiText("刷新检查依据")}</Button></div>
    {basis && <BasisDetails basis={basis} label={uiText("生成检查依据")} />}
    {state.itemTarget && !targetItem && !loading && <p role="status">{uiText("指定检查项暂不可用")}</p>}
    {!items.length && !state.reason && !loading && <p>{uiText("当前没有适用检查项")}</p>}
    {categories.filter(category => !direct || category.availability !== 'not_applicable').map(category => {
      const children = items.filter(item => item.category === category.id)
      const enabled = selectedCategories.includes(category.id)
      const groupOpen = openGroups[category.id] ?? children.length > 0
      const attentionCount = children.filter(item => ['明确问题', '无法判断', '执行失败', '待重查', '风险建议'].includes(itemState(item))).length
      return <section key={category.id} aria-label={uiText(category.label)} className="generation-check-category">
        <div className="generation-check-category-heading">
          <Button variant="quiet" className="generation-check-item-title" title={uiText(category.label)} aria-expanded={groupOpen}
            onClick={() => setOpenGroups(previous => ({ ...previous, [category.id]: !groupOpen }))}
            icon={<CaretRightOutlined rotate={groupOpen ? 90 : 0} />}>{uiText(category.label)}</Button>
          <small>{uiText("启用")} {enabled ? children.filter(item => included(item.id)).length : 0}／{children.length}{attentionCount > 0 && uiText(" · 待关注 {{attentionCount}}", { attentionCount })}</small>
          {!direct && <Switch size="small" aria-label={uiText("启用类别：{{label}}", { label: uiText(category.label) })} checked={enabled} disabled={disabled || running} onChange={checked => onChange({ ...card, enabled_categories: checked ? [...new Set([...selectedCategories, category.id])] : selectedCategories.filter(id => id !== category.id) })} />}
        </div>
        <div hidden={!groupOpen} className="generation-check-category-content">
          {category.availability !== 'ready' && <p>{category.availability === 'not_applicable' ? uiText("不适用") : uiText("暂不可执行")} · {category.reason}</p>}
          {children.map(item => {
            const previous = latest(item.id)
            const checking = state.itemChecking(item)
            return <div key={item.id} className="generation-check-item" data-check-item={item.id}>
              <div className="generation-check-item-heading">
                {!direct && <Switch size="small" aria-label={uiText("纳入整卡检查：{{value1}}", { value1: itemName(item) })} checked={included(item.id)} disabled={disabled || running} onChange={checked => onChange({ ...card, disabled_items: checked ? (card.disabled_items || []).filter(id => id !== item.id) : [...(card.disabled_items || []), item.id] })} />}
                <Button variant="quiet" className="generation-check-item-title" title={itemName(item)} aria-expanded={expanded.includes(item.id)}
                  onClick={() => setExpanded(previous => previous.includes(item.id) ? previous.filter(id => id !== item.id) : [...previous, item.id])}
                  icon={<CaretRightOutlined rotate={expanded.includes(item.id) ? 90 : 0} />}>{itemName(item)}</Button>
                <CheckStatus status={itemState(item)} />
                {item.availability === 'ready' && <small>{uiText("{{count}} 次", { count: item.estimated_calls || 0 })}</small>}
                <Button size="small" disabled={blocked || checking || item.availability === 'unavailable'} aria-label={`${uiText(previous ? '重新检查此项' : '检查此项')}：${itemName(item)}`} onClick={() => void run(item.id)}>{previous ? uiText("重新检查此项") : uiText("检查此项")}</Button>
              </div>
              <div className="generation-check-item-body" hidden={!expanded.includes(item.id)}>
                <p className="generation-check-requirement">{item.requirement}</p>
                {item.standard ? <StandardScope item={item} /> : sourceAction(item)}
                {!enabled || !included(item.id) ? <p>{uiText("未纳入整卡检查，仍可明确执行单项检查。")}</p> : null}
                {item.availability === 'unavailable' && <p>{item.reason}</p>}
                {!direct && item.scope_editable && <label>{uiText("检查范围说明")}<Input.TextArea rows={2} maxLength={500} disabled={disabled || running} value={card.scope_notes?.[item.id] || ''} onChange={event => updateScope(item.id, event.currentTarget.value)} /></label>}
                {previous && <div className="generation-check-item-result"><strong>{uiText("最近检查结果")}</strong><CheckReportDetails report={previous} itemId={item.id} applicability={applicability(previous)} recheck={recheck} />
                  <Button size="small" variant="quiet" onClick={() => state.openReport(previous.id, item.id)}>{uiText("查看对应报告")}</Button></div>}
              </div>
            </div>
          })}
        </div>
      </section>
    })}
  </section>
  const history = <section className="canvas-editor-tab-page generation-check-page generation-check-report" aria-label={uiText("检查报告")}>
    <label>{uiText("记录范围")}<Select aria-label={uiText("检查记录筛选")} value={filter} onChange={value => { setFilter(value); state.setSelectedReportId(reports.find(row => value === 'all' || (value === 'post') === !!row.product)?.id) }} options={[{ value: 'all', label: uiText("全部") }, { value: 'pre', label: uiText("生成前") }, { value: 'post', label: uiText("生成后") }]} /></label>
    {visibleReports.length > 0 && <label>{uiText("检查报告")}<Select aria-label={uiText("选择检查报告")} placeholder={uiText("请选择检查报告")} value={report?.id} onChange={selectReport} options={visibleReports.map(entry => ({ value: entry.id, label: checkReportLabel(entry) }))} /></label>}
    {report ? <>
      <ReportChanges report={report} />
      {reportPending(report) && <Button size="small" loading={cancelling} disabled={disabled || cancelling} onClick={() => void cancel(report.id)}>{uiText("取消本轮检查")}</Button>}
      {report.product && !report.joint_products?.length && report.basis.target_card_id === state.targetId && <Button size="small" disabled={!!documentPending}
        onClick={() => { state.setPostTarget({ reportId: report.id, serial: Date.now() }); setTab('post') }}>
        {uiText("按当前标准重验此产物")}
      </Button>}
      {hasReportItem ? <CheckReportDetails report={report} itemId={selectedItemId} showContext active={visible && tab === 'history'} models={state.models} applicability={report.product ? item => productApplicability(report, item, state.document) : applicability(report)} recheck={recheck}
        sourceAction={item => sourceAction(item, true)}
        retry={id => !report.product && items.some(item => item.id === id && item.availability === 'ready') && <Button size="small" disabled={blocked} onClick={() => void run(id)}>{uiText("重新检查此项")}</Button>} />
        : <p role="status">{uiText("指定报告条目暂不可用")}</p>}
      {selectedItemId && <Button variant="quiet" onClick={() => selectReport(report.id)}>{uiText("查看整份报告")}</Button>}
      {reports[0] && report.id !== reports[0].id && <Button variant="quiet" onClick={() => { setFilter('all'); state.openReport(reports[0].id) }}>{uiText("查看最新报告")}</Button>}
    </> : <p role="status">{selectedId ? loading ? uiText("正在读取指定报告") : uiText("指定报告暂不可用") : uiText("暂无此范围的检查记录")}</p>}
  </section>
  const targetName = state.cardName(state.targetId)
  return <ConfigProvider componentDisabled={false}><section ref={owner} className="generation-check-editor" aria-label={uiText("验收卡配置")} onScrollCapture={event => {
    const page = event.target
    if (page instanceof HTMLElement && page.matches('.ant-tabs-tabpane-active .canvas-editor-tab-page') && page.getClientRects().length) {
      scrollPositions.current[tab] = page.scrollTop
    }
  }}>
    <div className="generation-check-settings">
      <p>{uiText("生成目标")} <Tooltip title={targetName} trigger={['hover', 'focus', 'click']}><span tabIndex={0}>{targetName}</span></Tooltip></p>
      {!direct && (tab === 'history'
        ? <p style={{ height: token.controlHeight }}>{report && <span>{uiText("检查模型")} · {state.modelName(report.check_model_id)}</span>}</p>
        : <label>{uiText("本卡默认模型")}<Select aria-label={uiText("本卡默认模型")} placeholder={uiText("沿用默认验收模型")} allowClear disabled={disabled || running} value={card.check_model_id ?? undefined} options={modelOptions} onChange={value => onChange({ ...card, check_model_id: value ?? null })} /></label>)}
    </div>
    <ConfigProvider theme={{ components: { Switch: { colorPrimary: token.colorTextSecondary, colorPrimaryHover: token.colorText } } }}>
      <CanvasEditorFooter.Provider value={footer}>
        <CanvasEditorTabs activeKey={tab} onChange={setTab} items={[
          ...direct ? [] : [{ key: 'requirements', label: uiText("验收要求"), children:
            <section className="canvas-editor-tab-page generation-check-page">
              <AcceptanceRequirementsEditor card={card} document={state.document} disabled={disabled} onChange={onChange} />
            </section> }],
          { key: 'pre', label: uiText("生成前检查"), forceRender: true, children: pre },
          ...direct ? [{ key: 'automatic', label: uiText("自动验收"), children: <AutomaticCheckSettings target={state.raw as AutomaticTarget} /> }] : [],
          { key: 'post', label: uiText("生成后检查"), forceRender: true, children: editorOpen && <PostCheckPanel key={state.targetId} checkModelId={state.checkModelId} modelName={state.modelName}
            projectId={projectId} canvasId={canvasId} cardId={cardId} savedRevision={savedRevision}
            active={!!editorOpen && tab === 'post'} disabled={!!disabled || !!documentPending || cancelling} reports={reports} onReport={accepted => {
              showReport(accepted)
              state.setCheckModelId(undefined)
              if (direct) state.openReport(accepted.id)
            }}
            card={card} updateCard={onChange} configDisabled={!!disabled || cancelling} automaticCheckRunId={automaticCheckRunId}
            automaticWaitExpired={state.automaticWaitExpired} targetReportId={state.postTarget?.reportId} targetSerial={state.postTarget?.serial} onOpenReport={state.openReport} onCancel={cancel} cancelling={cancelling}
            onRefreshReports={state.refresh} /> },
          { key: 'joint', label: uiText("联合验收"), children: editorOpen &&
            <JointCheckPanel key={state.targetId} /> },
          { key: 'history', label: uiText("检查记录"), forceRender: true, children: history },
        ]} />
      </CanvasEditorFooter.Provider>
    </ConfigProvider>
    {state.error && <Alert type="warning" showIcon message={state.error} action={<Button size="small" onClick={state.refresh}>{uiText("刷新")}</Button>} />}
    <footer className="generation-check-footer">
      {tab !== 'history' && tab !== 'automatic' && tab !== 'requirements' && <label>{uiText("本次验收模型")}
        <Select aria-label={uiText("本次验收模型")} allowClear disabled={disabled || running}
          value={state.checkModelId} placeholder={state.modelName(state.preview?.check_model_id)}
          options={modelOptions} onChange={state.setCheckModelId} />
      </label>}
      <div ref={setFooter}>
        {tab === 'requirements' && <Button variant="quiet" disabled={disabled || !state.onUndoDesign} onClick={state.onUndoDesign}>{uiText("撤销")}</Button>}
        {tab === 'pre' && action}
        {tab === 'history' && <Button variant="quiet" disabled={loading} onClick={state.refresh}>{uiText("刷新")}</Button>}
        {tab === 'automatic' && <p>{uiText("设置只影响之后提交的生成。联合验收和临时专项需要手动发起。")}</p>}
      </div>
    </footer>
  </section></ConfigProvider>
}
