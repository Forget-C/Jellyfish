import { CanvasModelSelect } from './CanvasModelSelect'
import { AcceptanceCandidates } from './AcceptanceCandidates'
import { JointCheckPanel } from './JointCheckPanel'
import { BatchCheck } from './BatchCheck'
import { designPhaseLabel } from './designScope'
import { AcceptanceRequirementsEditor } from './AcceptanceRequirementsEditor'
import { currentLanguage } from '../../../i18n'
import { uiText, useUiText } from '../../../uiText'
import { CheckStatus } from './CheckStatus'
import { CaretRightOutlined } from '@ant-design/icons'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, ConfigProvider, Input, Select, Switch, Tooltip, theme } from 'antd'
import type { CanvasCheckItem, CanvasCheckReportRead, CheckCard } from '../../../services/generated'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { CanvasEditorFooter, CanvasEditorTitle } from './CanvasCardEditor'
import { CanvasEditorTabs } from './CanvasEditorTabs'
import { PostCheckPanel, QualityChoices } from './PostCheckPanel'
import { BasisDetails, CheckReportDetails, FixedContent, StandardScope } from './CheckReportDetails'
import { checkApplicability, productApplicability, reportPending, useCheckCard } from './CheckCardSession'
import './checkCard.css'

function isPostReport(report: CanvasCheckReportRead) {
  return !!(report.joint_products?.length || report.product || report.content || report.materials?.length)
}

export function checkReportLabel(report: CanvasCheckReportRead) {
  const time = new Date(report.created_at).toLocaleString(currentLanguage(), { hour12: false })
  if (report.joint_products?.length) return `${time} · ${uiText("衔接检查")} · ${report.joint_products.map(row => row.source.card_id).join(' → ')}`
  if (report.materials?.length) return `${time} · ${uiText("多材料验收")} · ${report.materials.map(row => row.token).join(' → ')}`
  if (report.content) return `${time} · ${uiText("产物验收")} · ${report.content.card_id} · ${uiText("修订")} ${report.basis.revision}`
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
  const post = isPostReport(report)
  const rangeChanged = saved && config && (sorted(config.categories) !== sorted(post ? saved.post_check_categories : saved.enabled_categories)
    || sorted(config.disabled_items) !== sorted(saved.disabled_items?.filter(id => id.startsWith('R') === post))
    || !post && JSON.stringify(Object.entries(config.scope_notes).sort()) !== JSON.stringify(Object.entries(saved.scope_notes || {}).sort()))
  const enabled = items.filter(item => item.enabled).map(item => item.id)
  const selectionChanged = !post && comparable && basis?.target_card_id === report.basis.target_card_id && report.enabled_item_ids
    && (enabled.length !== report.enabled_item_ids.length || report.enabled_item_ids.some(id => !enabled.includes(id)))
  return <>
    {selectionChanged && !rangeChanged && <p role="status">{uiText("当前启用项目与报告生成时不同。此报告只覆盖当时执行的项目。")}</p>}
    {!report.automatic && comparable && (preview?.check_model_id ?? null) !== (report.check_model_id ?? null) && <p role="status">{uiText("当前检查模型与本报告使用的模型不同。")}</p>}
    {rangeChanged && <p role="status">{uiText("当前检查范围设置与本报告不同。")}</p>}
  </>
}

/** 单会话的详情投影；页签浏览不会提交任务或替换正在阅读的报告。 */
export function CheckCardEditor({ onAskRepair }: { onAskRepair?: () => void }) {
  const uiText = useUiText()
  const state = useCheckCard()
  const { contentTarget, card, items, categories, reports, basis, selectedCategories, included, disabled, running, cancelling,
    loading, blocked, ready, comparable, projectId, canvasId, cardId, savedRevision, editorOpen, documentPending,
    onChange, run, cancel, showReport, itemName, itemState, latest, tab, setTab } = state
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const visible = useContext(CanvasEditorTitle)?.open ?? !!editorOpen
  const { token } = theme.useToken()
  const owner = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState<string[]>([])
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const scrollPositions = useRef<Record<string, number>>({})
  const handledItem = useRef<typeof state.itemTarget>()
  const { reportFilter: filter, setReportFilter: setFilter } = state
  const [multi, setMulti] = useState({ pre: false, post: false })
  useEffect(() => { if (!visible) setMulti({ pre: false, post: false }) }, [visible])
  const execution = tab === 'pre' || tab === 'post'
  const selecting = execution && multi[tab]
  const toggle = (stage: 'pre' | 'post', enabled: boolean) => setMulti(previous => ({ ...previous, [stage]: enabled }))
  const selectedModel = state.models?.find(model => model.id === state.checkModelId)
  const visibleReports = reports.filter(report => filter === 'all' || (filter === 'post') === isPostReport(report))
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
  const connected = report && (report.materials?.length ? report.materials.every(row => state.targets.includes(row.source.card_id))
    : report.joint_products?.length ? report.joint_products.every(row => state.targets.includes(row.source.card_id))
    : state.targets.includes(report.basis.target_card_id))
  const repairContext = { disabled: disabled || cancelling || documentPending, onAskRepair, openReview: state.openReport }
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

  const groupKey = useCallback((category: string) => JSON.stringify([state.targetId, category]), [state.targetId])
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
    setOpenGroups(previous => previous[groupKey(targetItem.category)] === true ? previous : { ...previous, [groupKey(targetItem.category)]: true })
    setExpanded(previous => previous.includes(target.id) ? previous : [...previous, target.id])
    return () => cancelAnimationFrame(frame)
  }, [state.itemTarget, targetItem, visible, tab, groupKey])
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
      : <Button variant="primary" loading={running} disabled={blocked || !ready} onClick={() => void run()}>{contentTarget ? uiText(state.postSelection.quality ? "开始审看" : "验收内容") : reports.some(row => !isPostReport(row)) ? uiText("重新检查") : uiText("检查")}</Button>}
  </WorkbenchDialogActions>
  const groups = categories.map(category => {
    const children = items.filter(item => item.category === category.id)
    const enabled = selectedCategories.includes(category.id)
    const count = enabled ? children.filter(item => included(item.id)).length : 0
    const attentionCount = children.filter(item => item.availability === 'unavailable'
      || ['明确问题', '无法判断', '执行失败', '待重查', '风险建议'].includes(itemState(item))).length
    return { category, children, enabled, count, attentionCount, empty: !children.length && category.availability === 'not_applicable' }
  })
  const empty = groups.filter(group => group.empty)
  // 首次查看按待关注项排序。后续轮询只更新计数，避免打断阅读和手动折叠。
  const [priority, setPriority] = useState<{ target?: string; ids: string[] }>()
  useLayoutEffect(() => {
    if (!visible || loading || tab !== 'pre' || !basis || priority?.target === state.targetId) return
    setPriority({ target: state.targetId, ids: groups.filter(group => group.attentionCount || group.category.availability === 'unavailable').map(group => group.category.id) })
  }, [visible, loading, tab, basis, priority, state.targetId, groups])
  const rank = (id: string) => priority?.ids.includes(id) ? 0 : 1
  const pre = <section className="canvas-editor-tab-page generation-check-page" aria-label={uiText("生成前检查")}>
    <div className="generation-check-intro"><span>{uiText("仅核对本次采用的要求，结论供生成决策参考。")}</span><Button variant="quiet" size="small" disabled={loading || running || documentPending} onClick={state.refresh}>{uiText("刷新检查依据")}</Button></div>
    {!state.targets.length && <p role="status">{uiText("请将生成卡或内容卡连接到本验收卡。")}</p>}
    {basis && <BasisDetails basis={basis} label={uiText("生成检查依据")} />}
    {state.itemTarget && !targetItem && !loading && <p role="status">{uiText("指定检查项暂不可用")}</p>}
    {!items.length && !state.reason && !loading && <p>{uiText("当前没有适用检查项")}</p>}
    {groups.filter(group => !group.empty).sort((a, b) => rank(a.category.id) - rank(b.category.id)).map(({ category, children, enabled, count, attentionCount }) => {
      const groupOpen = openGroups[groupKey(category.id)] ?? true
      return <section key={category.id} aria-label={uiText(category.label)} className="generation-check-category">
        <div className="generation-check-category-heading">
          <Button variant="quiet" className="generation-check-item-title" title={uiText(category.label)} aria-expanded={groupOpen}
            onClick={() => setOpenGroups(previous => ({ ...previous, [groupKey(category.id)]: !groupOpen }))}
            icon={<CaretRightOutlined rotate={groupOpen ? 90 : 0} />}>{uiText(category.label)}</Button>
          <small>{children.length > 0 && (count ? `${uiText("启用")} ${count}／${children.length}` : uiText("全部关闭"))}{attentionCount > 0 && uiText(" · 待关注 {{attentionCount}}", { attentionCount })}</small>
          <Switch size="small" aria-label={uiText("启用类别：{{label}}", { label: uiText(category.label) })} checked={enabled} disabled={disabled || running} onChange={checked => onChange({ ...card, enabled_categories: checked ? [...new Set([...selectedCategories, category.id])] : selectedCategories.filter(id => id !== category.id) })} />
        </div>
        <div hidden={!groupOpen} className="generation-check-category-content">
          {category.availability !== 'ready' && <p>{category.availability === 'not_applicable' ? uiText("不适用") : uiText("暂不可执行")} · {category.reason}</p>}
          {children.map(item => {
            const previous = latest(item.id)
            const checking = state.itemChecking(item)
            return <div key={item.id} className="generation-check-item" data-check-item={item.id}>
              <div className="generation-check-item-heading">
                <Switch size="small" aria-label={uiText("纳入整卡检查：{{value1}}", { value1: itemName(item) })} checked={included(item.id)} disabled={disabled || running} onChange={checked => onChange({ ...card, disabled_items: checked ? (card.disabled_items || []).filter(id => id !== item.id) : [...(card.disabled_items || []), item.id] })} />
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
                {item.scope_editable && <label>{uiText("检查范围说明")}<Input.TextArea rows={2} maxLength={500} disabled={disabled || running} value={card.scope_notes?.[item.id] || ''} onChange={event => updateScope(item.id, event.currentTarget.value)} /></label>}
                {previous && <div className="generation-check-item-result"><strong>{uiText("最近检查结果")}</strong><CheckReportDetails report={previous} itemId={item.id} applicability={applicability(previous)} repairContext={repairContext} />
                  <Button size="small" variant="quiet" onClick={() => state.openReport(previous.id, item.id)}>{uiText("查看对应报告")}</Button></div>}
              </div>
            </div>
          })}
        </div>
      </section>
    })}
    {empty.length > 0 && <details className="generation-check-empty" aria-label={uiText("空分类")}>
      <summary>{uiText("空分类")} · {empty.length}</summary>
      {empty.map(({ category }) => <p key={category.id}><strong>{uiText(category.label)}</strong> · {uiText(category.reason || "不适用")}</p>)}
    </details>}
  </section>
  // 仅按报告的固定来源定位本画布卡片，避免同名或同文件的现稿替代旧证据。
  const sources = report?.materials?.length ? report.materials : report?.joint_products?.length ? report.joint_products : null
  const sourceIds = new Set(sources ? sources.filter(row => row.source.canvas_id === canvasId).map(row => row.source.card_id)
    : report ? [report.content?.card_id ?? report.basis.target_card_id] : [])
  for (const input of report?.basis.input.used ?? []) {
    if (input.source.canvas_id === canvasId) sourceIds.add(input.source.card_id)
  }
  const history = <section className="canvas-editor-tab-page generation-check-page generation-check-report" aria-label={uiText("检查报告")}>
    <label>{uiText("记录范围")}<Select aria-label={uiText("检查记录筛选")} value={filter} onChange={value => { setFilter(value); state.setSelectedReportId(reports.find(row => value === 'all' || (value === 'post') === isPostReport(row))?.id) }} options={[{ value: 'all', label: uiText("全部") }, { value: 'pre', label: uiText("生成前") }, { value: 'post', label: uiText("生成后") }]} /></label>
    {visibleReports.length > 0 && <label>{uiText("检查报告")}<Select aria-label={uiText("选择检查报告")} placeholder={uiText("请选择检查报告")} value={report?.id} onChange={selectReport} options={visibleReports.map(entry => ({ value: entry.id, label: checkReportLabel(entry) }))} /></label>}
    {report ? <>
      <ReportChanges report={report} />
      {[...sourceIds].map(id => state.onLocateDesign && state.document.cards?.some(row => row.id === id)
        ? <Button key={id} size="small" variant="quiet" onClick={() => state.onLocateDesign?.(id, '')}>
          {uiText('定位当前卡片 · {{name}}', { name: state.document.display_titles?.[`card:${id}`] || state.cardName(id) + ' · ' + id.slice(0, 8) })}
        </Button>
        : <small key={id}>{uiText("当前来源不可定位")} · {id}</small>)}
      {reportPending(report) && <Button size="small" loading={cancelling} disabled={disabled || cancelling} onClick={() => void cancel(report.id)}>{uiText("取消本轮检查")}</Button>}
      {!connected && <p role="status">{uiText("请在连接全部原目标的验收卡中重验。")}</p>}
      {connected && !!report.joint_products?.length && <Button size="small" disabled={disabled || running || cancelling || documentPending}
        onClick={() => {
          toggle('post', false)
          state.setJointSelection([])
          state.setJoint(true)
          setTab('post')
        }}>{uiText("按当前要求选择材料重验")}</Button>}
      {connected && !report.joint_products?.length && <BatchCheck key={report.id} stage={isPostReport(report) ? 'post' : 'pre'} original={report} />}
      {hasReportItem ? <CheckReportDetails report={report} notes={state.document.material_notes} itemId={selectedItemId} showContext active={visible && tab === 'history'} models={state.models} applicability={isPostReport(report) ? item => productApplicability(report, item, state.document, state.modelOutputs) : applicability(report)} repairContext={connected ? repairContext : undefined}
        sourceAction={item => <>
          {!isPostReport(report) && state.targets.includes(report.basis.target_card_id) &&
            <Button size="small" variant="quiet" onClick={() => {
              state.setTargetId(report.basis.target_card_id)
              state.openItem(item.id)
            }}>{uiText("定位检查项")}</Button>}
          {!item.standard && sourceAction(item, true)}
        </>} />
        : <p role="status">{uiText("指定报告条目暂不可用")}</p>}
      {selectedItemId && <Button variant="quiet" onClick={() => selectReport(report.id)}>{uiText("查看整份报告")}</Button>}
      {reports[0] && report.id !== reports[0].id && <Button variant="quiet" onClick={() => { setFilter('all'); state.openReport(reports[0].id) }}>{uiText("查看最新报告")}</Button>}
    </> : <p role="status">{selectedId ? loading ? uiText("正在读取指定报告") : uiText("指定报告暂不可用") : uiText("暂无此范围的检查记录")}</p>}
  </section>
  const legacy = card.legacy_criterion
  const targetName = state.cardName(state.targetId)
  return <ConfigProvider componentDisabled={false}><section ref={owner} className="generation-check-editor" aria-label={uiText("验收卡配置")} onScrollCapture={event => {
    const page = event.target
    if (page instanceof HTMLElement && page.matches('.ant-tabs-tabpane-active .canvas-editor-tab-page') && page.getClientRects().length) {
      scrollPositions.current[tab] = page.scrollTop
    }
  }}>
    <AcceptanceCandidates>{candidates => <>
    <div className="generation-check-settings">
      {selecting ? <p>{uiText("逐份验收")}</p> : tab === 'history' ? <p>{report && <span>{uiText("验收目标")} · {report.basis.target_card_id}</span>}</p>
        : state.targets.length > 1 ? <label>{uiText(contentTarget ? "验收目标" : "生成目标")}
        <Select aria-label={uiText(contentTarget ? "验收目标" : "生成目标")} value={state.targetId || undefined}
          placeholder={uiText('请选择本次验收目标')} disabled={running}
          onChange={id => {
            if (tab === 'pre' && !state.generationTargets.includes(id)) setTab('post')
            state.setTargetId(id)
          }}
          options={state.targets.map(id => ({ value: id, label: state.document.display_titles?.[`card:${id}`] || `${state.cardName(id)} · ${id.slice(0, 8)}` }))} />
      </label> : <p>{uiText(contentTarget ? "验收目标" : "生成目标")} <Tooltip title={targetName} trigger={['hover', 'focus', 'click']}><span tabIndex={0}>{targetName}</span></Tooltip></p>}
      {execution && !!state.targets.length && !(state.joint && tab === 'post') && <label>
        <Switch aria-label={uiText("多选材料")} checked={selecting} disabled={running || !!pending} onChange={enabled => toggle(tab, enabled)} />
        {uiText("多选材料")}
      </label>}
    </div>
    <ConfigProvider theme={{ components: { Switch: { colorPrimary: token.colorTextSecondary, colorPrimaryHover: token.colorText } } }}>
      <CanvasEditorFooter.Provider value={footer}>
        <CanvasEditorTabs activeKey={tab} onChange={setTab} items={[
          { key: 'requirements', label: uiText("验收要求"), children:
            <section className="canvas-editor-tab-page generation-check-page">
              <small>{uiText('已关联 {{count}} 张卡，通用要求仅覆盖本次选择的材料。既有报告 {{reports}} 份。', {
                count: state.targets.length, reports: reports.length,
              })}</small>
              {legacy && (legacy.scope?.description || legacy.scope?.phase || legacy.scope?.condition || legacy.source_locator) && <details>
                <summary>{uiText("旧卡限制与来源（仅供回看，不参与验收）")}</summary>
                {legacy.scope?.description && <p>{uiText("适用范围：")}{legacy.scope.description}</p>}
                {legacy.scope?.phase && <p>{uiText("制作阶段：")}{uiText(designPhaseLabel(legacy.scope.phase))}</p>}
                {legacy.scope?.condition && <p>{uiText("适用条件：")}{legacy.scope.condition}</p>}
                {legacy.source_locator && <p>{uiText("卡片原始来源")} · {legacy.source_locator}</p>}
              </details>}
              <AcceptanceRequirementsEditor inspect={state.reportTarget} sessionOpen={visible} candidates={candidates} footer={tab === 'requirements' && visible ? footer : null}
                onUndoDesign={state.onUndoDesign} card={card} document={state.document} disabled={disabled} onChange={onChange} />
            </section> },
          ...state.targets.length && !state.generationTargets.length ? [] : [{ key: 'pre', label: uiText("生成前检查"), forceRender: true, children: multi.pre ? <BatchCheck stage="pre" onClose={() => toggle('pre', false)} /> : pre }],
          ...multi.post ? [{ key: 'post', label: uiText("产物验收"), forceRender: true, children:
            <BatchCheck stage="post" onClose={() => toggle('post', false)} /> }]
          : state.joint ? [{ key: 'post', label: uiText("产物验收"), children: <JointCheckPanel onBack={() => state.setJoint(false)} /> }]
          : !state.targetId && state.targets.length ? [{ key: 'post', label: uiText("产物验收"), children:
            <section className="canvas-editor-tab-page generation-check-page">
              <QualityChoices modalities={[]} running={running} onJoint={() => state.setJoint(true)}
                chooseMode={quality => state.updateSelection({ quality })} />
            </section> }]
          : contentTarget ? [{ key: 'post', label: uiText("产物验收"), children:
            <section className="canvas-editor-tab-page generation-check-page">
              <strong>{targetName} · {contentTarget.id}</strong>
              <QualityChoices modalities={[contentTarget.type === 'content.video' ? 'video' : contentTarget.type === 'content.image' ? 'image' : 'text']}
                running={running} onJoint={() => state.setJoint(true)} quality={state.postSelection.quality} chooseMode={quality => state.updateSelection({ quality })} />
              {state.postSelection.quality && <p>{uiText("专业审看只提供风险和改进建议，不改变验收要求。")}</p>}
              {state.preview?.content?.file_id
                ? <FixedContent content={state.preview.content} active={visible && tab === 'post'} />
                : <p style={{ whiteSpace: 'pre-wrap' }}>{state.preview?.content?.text}</p>}
              {state.preview?.observation_method === 'video_frame' && <p>{uiText("只观察实际解码的静帧。其他时刻、动作过程和音轨未核验。")}</p>}
              {(state.preview?.observation_method === 'video_sequence' || state.preview?.observation_method === 'video_mixed')
                && <p>{uiText("视频序列按采样画面核对可见过程，证据时间为模型估计。音轨和声画同步未核验。")}</p>}
              {items.map(item => <div className="generation-check-item" key={item.id}>
                <span>{state.postSelection.quality ? item.requirement : itemName(item)}</span>
                {item.reason && <p>{item.reason}</p>}
                <Button size="small" disabled={blocked || !!pending || item.availability !== 'ready'}
                  onClick={() => void run(item.id)}>{uiText("检查此项")}</Button>
              </div>)}
            </section> }] : [
          { key: 'post', label: uiText("产物验收"), forceRender: true, children: editorOpen && <PostCheckPanel key={state.targetId} checkModelId={state.checkModelId} modelName={state.modelName}
            projectId={projectId} canvasId={canvasId} cardId={cardId} savedRevision={savedRevision}
            active={!!editorOpen && tab === 'post'} disabled={!!disabled || !!documentPending || cancelling} reports={reports} onReport={showReport}
            card={card} updateCard={onChange} configDisabled={!!disabled || cancelling}
            targetReportId={state.postTarget?.reportId} targetSerial={state.postTarget?.serial} onOpenReport={state.openReport} onCancel={cancel} cancelling={cancelling}
            onRefreshReports={state.refresh} /> }],
          { key: 'history', label: uiText("检查记录"), forceRender: true, children: history },
        ]} />
      </CanvasEditorFooter.Provider>
    </ConfigProvider>
    </>}</AcceptanceCandidates>
    {state.error && <Alert type="warning" showIcon message={state.error} action={<Button size="small" onClick={state.refresh}>{uiText("刷新")}</Button>} />}
    <footer className="generation-check-footer">
      {tab === 'history' && <p>{report && <span>{uiText("检查模型")} · {state.modelName(report.check_model_id)}</span>}</p>}
      {tab !== 'history' && <div className="check-model-picker">
        <label>{uiText("验收模型")}
        <CanvasModelSelect className="generation-material-model" category="text" size="small" variant="borderless"
          modelName={state.checkModelId ? selectedModel?.name || uiText("已保存的模型暂不可用") : undefined}
          aria-label={uiText("验收模型")} allowClear disabled={disabled || running}
          value={state.checkModelId} placeholder={state.preview?.check_model_id ? state.modelName(state.preview.check_model_id) : uiText("沿用默认验收模型")}
          onChange={value => onChange({ ...card, check_model_id: value ?? null })} />
        </label>
        {tab === 'post' && <p>{uiText("费用未知")}</p>}
      </div>}
      <div ref={setFooter}>
        {!selecting && (tab === 'pre' || (tab === 'post' && !state.joint && contentTarget)) && action}
        {tab === 'history' && <Button variant="quiet" disabled={loading} onClick={state.refresh}>{uiText("刷新")}</Button>}
      </div>
    </footer>
  </section></ConfigProvider>
}
