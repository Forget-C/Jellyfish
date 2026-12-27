import { LoadingOutlined, MoreOutlined, ReloadOutlined } from '@ant-design/icons'
import { confirmationRange, type ConfirmationScope } from './useCandidateEdits'
import { StoryboardMenu } from './StoryboardSecondary'
import { Alert, Button, Card, Checkbox, Empty, Grid, Image, Modal, Select, Space, Tag } from 'antd'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CardListPagination } from '../../../components/layout/CardListPagination'
import { StudioEntitiesService, type AssetSummary, type CrossSceneItem, type AdoptedObject } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { ResourceCreateButton } from '../assets/components/ResourceCreateButton'
import { ResourceEditorDrawer } from '../assets/components/ResourceEditorDrawer'
import { buildFileDownloadUrl } from '../assets/utils'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { ObjectAssociationEditor } from './ObjectAssociationEditor'

type Candidate = AdoptedObject
type Props = {
  projectId: string
  focusId?: string
  onCross: (id: string) => void
  browseKey: string
  review?: CrossSceneItem[]
  adopted?: Candidate[]
  candidates: Candidate[]
  assets: AssetSummary[]
  identities: { kind: string; label: string; value: string }[]
  storyIds: Record<string, string>
  choices: Record<string, string | null>
  onChange: (choices: Props['choices'], storyIds: Props['storyIds'], resource?: AssetSummary) => void
  batch?: SceneBatch
  setBatch: (batch?: SceneBatch) => void
  disabled: boolean
  confirm: (rows: CrossSceneItem[]) => Promise<boolean>
  reloadAssets: () => Promise<AssetSummary[]>
}

export const objectKinds = { character: '人物', scene: '场所', prop: '道具' }
const filters = {
  kind: { all: '全部类型', ...objectKinds },
  association: { all: '全部关联', linked: '已关联', unlinked: '未关联' },
  image: { all: '全部图片状态', ready: '有参考图', missing: '无参考图', expired: '参考不可用' },
}
export const defaultObjectFilters = { kind: 'all', association: 'all', image: 'all', page: 1 }
export const pageSize = 6

export function readFilters(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    return Object.keys(filters).every(name => saved[name] in filters[name as keyof typeof filters])
      && Number.isInteger(saved.page) && saved.page >= 1 ? saved as typeof defaultObjectFilters : defaultObjectFilters
  } catch { return defaultObjectFilters }
}

export function objectPage<T extends { item: Candidate; image: string; association: string }>(view: typeof defaultObjectFilters, items: T[], capacity = pageSize, anchor?: string) {
  const rows = items.filter(row => (view.kind === 'all' || view.kind === row.item.kind) &&
    (view.association === 'all' || view.association === row.association) && (view.image === 'all' || view.image === row.image))
  const index = anchor ? rows.findIndex(row => row.item.id === anchor) : -1
  const page = index < 0 ? Math.min(view.page, Math.max(1, Math.ceil(rows.length / capacity))) : Math.floor(index / capacity) + 1
  const visible = rows.slice((page - 1) * capacity, page * capacity)
  return { rows, page, visible }
}

export function ObjectFilters({ view, setView, count, showCount, showEmpty = true }: {
  view: typeof defaultObjectFilters
  setView: (view: typeof defaultObjectFilters) => void
  count: number
  showCount?: boolean
  showEmpty?: boolean
}) {
  const uiText = useUiText()
  return <>
    <Space wrap>
      {(Object.keys(filters) as (keyof typeof filters)[]).map(key =>
        <Select key={key} aria-label={uiText(filters[key].all)} value={view[key]}
          options={Object.entries(filters[key]).map(([value, label]) => ({ value, label: uiText(label) }))}
          onChange={value => setView({ ...view, [key]: value, page: 1 })} />)}
      {showCount && <span role="status">{uiText("{{count}} 个对象", { count })}</span>}
    </Space>
    {showEmpty && !count && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={uiText("没有匹配的对象")}>
      <Button onClick={() => setView(defaultObjectFilters)}>{uiText("清除筛选")}</Button>
    </Empty>}
  </>
}

/** 更新项只在对象详情中逐项处理，批量选择不能覆盖已采用的描述。 */
export function ObjectUpdateComparison({ previous, item }: { previous: Candidate; item: Candidate }) {
  const uiText = useUiText()
  return <Alert type="warning" message={uiText("请在待确认对象详情中核对新旧描述")} description={<>
    <p>{uiText("当前描述")} · {previous.description}</p>
    <p>{uiText("新描述")} · {item.description}</p>
  </>} />
}

export function ScopeReview({ disabled, accept }: { disabled: boolean; accept: () => void }) {
  const uiText = useUiText()
  return <Alert type="warning" message={uiText("对象范围已变化，仅保留未变化的选择。请重新核对后确认。")}
    action={<Button disabled={disabled} onClick={accept}>{uiText("已核对范围")}</Button>} />
}

export type SceneBatch = {
  view: typeof defaultObjectFilters
  top: number
  scope: ConfirmationScope
  checked: string[]
  previous?: typeof defaultObjectFilters
}

/** 两个本场入口只在本次批量模式内按提取批次和成员保存选择。 */
export function sceneBatchControls({ uiText, section, batch, setBatch, view, setView, review, adopted = [],
  objects, rows, pageSize, disabled, confirm }: Pick<Props, 'review' | 'adopted' | 'batch' | 'setBatch' | 'disabled' | 'confirm'> & {
    uiText: ReturnType<typeof useUiText>
    section: { current: HTMLElement | null }
    view: typeof defaultObjectFilters
    setView: (view: typeof defaultObjectFilters) => void
    objects: Candidate[]
    rows: { item: Candidate }[]
    pageSize: number
  }) {
  const key = (row: CrossSceneItem) => row.task_id + ':' + row.candidate.id
  const range = confirmationRange(review?.filter(row => !row.adopted && !row.read_only && row.candidate.name.trim() &&
    !adopted.some(obj => obj.id === row.candidate.id)) ?? [], batch?.scope)
  const safe = range.valid
  const selected = safe.filter(row => batch?.checked.includes(key(row)))
  const select = (items: CrossSceneItem[], checked: boolean) => {
    if (!batch) return
    const ids = new Set(batch.checked)
    items.forEach(row => checked ? ids.add(key(row)) : ids.delete(key(row)))
    setBatch({ ...batch, checked: [...ids] })
  }
  const matches = new Set(rows.map(row => row.item.id))
  const eligible = safe.filter(row => matches.has(row.candidate.id))
  const hidden = selected.filter(row => !matches.has(row.candidate.id))
  const marked = selected.length - hidden.length
  const revealSelection = () => {
    if (!batch) return
    if (batch.previous) {
      setView(batch.previous)
      setBatch({ ...batch, previous: undefined })
      return
    }
    const id = hidden[0].candidate.id
    const position = objects.findIndex(item => item.id === id)
    setBatch({ ...batch, previous: view })
    setView({ ...defaultObjectFilters, page: Math.floor(position / pageSize) + 1 })
    requestAnimationFrame(() => document.getElementById('view-object-' + id)?.focus())
  }
  const startBatch = () => setBatch({ view, top: section.current?.closest('.app-workspace-scroll')?.scrollTop ?? 0,
    scope: range.snapshot(), checked: eligible.map(key) })
  const endBatch = () => {
    if (!batch) return
    setView(batch.view)
    setBatch(undefined)
    requestAnimationFrame(() => {
      const panel = section.current?.closest('.app-workspace-scroll')
      if (panel) panel.scrollTop = batch.top
    })
  }
  const filtering = [view.kind, view.image, view.association].some(value => value !== 'all')
  const controls = !batch ? <Button disabled={disabled || !safe.length} onClick={startBatch}>{uiText("批量确认")}</Button> : <>
    {range.changed && <ScopeReview disabled={disabled} accept={() => setBatch({ ...batch,
      scope: range.snapshot(), checked: selected.map(key) })} />}
    <Checkbox disabled={disabled || !eligible.length} checked={!!marked && marked === eligible.length}
      indeterminate={!!marked && marked < eligible.length} onChange={event => select(eligible, event.target.checked)}>
      {uiText(filtering ? "全选匹配项" : "全选")}
    </Checkbox>
    <span role="status">{uiText("已选 {{count}}", { count: selected.length })}</span>
    {(!!hidden.length || batch.previous) && <Button type="link" onClick={revealSelection}>
      {batch.previous ? uiText("返回原列表") : uiText("筛选外 {{count}}", { count: hidden.length })}
    </Button>}
    <Button aria-label={uiText("取消")} disabled={disabled} onClick={endBatch}>{uiText("取消")}</Button>
    <Button type="primary" disabled={disabled || range.changed || !selected.length}
      onClick={async () => { if (await confirm(selected)) endBatch() }}>
      {uiText("确认（{{count}}）", { count: selected.length })}
    </Button>
  </>
  const checkbox = (candidate: CrossSceneItem) => batch && safe.includes(candidate) && <Checkbox aria-label={uiText("选择{{name}}", { name: candidate.candidate.name })}
    disabled={disabled} checked={selected.includes(candidate)}
    onChange={event => select([candidate], event.target.checked)} />
  return { controls, checkbox, endBatch }
}

export function StoryboardObjectCards({ focusId, onCross, projectId, candidates, review, adopted, assets, identities, storyIds, choices, onChange,
  browseKey, reloadAssets, batch, setBatch, disabled, confirm }: Props) {
  const uiText = useUiText()
  const compact = !Grid.useBreakpoint().md
  const [view, setView] = useState(() => {
    const index = candidates.findIndex(item => item.id === focusId)
    return index < 0 ? readFilters(browseKey) : { ...defaultObjectFilters, page: Math.floor(index / pageSize) + 1 }
  })
  useEffect(() => {
    if (batch) return
    try { localStorage.setItem(browseKey, JSON.stringify(view)) } catch { /* 禁用存储不影响选择。 */ }
  }, [view, browseKey, batch])
  const pending = review?.filter(row => adopted?.some(obj => obj.id === row.candidate.id) ||
    (row.reason_code && !storyIds[row.candidate.id])) ?? []
  const section = useRef<HTMLElement>(null)
  const [locating, locate] = useState('')
  useEffect(() => {
    if (locating) document.getElementById('review-' + locating)?.focus()
  }, [locating, view])
  const items = candidates.map(item => {
    const id = choices[item.id]
    const asset = assets.find(row => row.kind === item.kind && row.id === id)
    const image = asset?.main_image_file_id ? 'ready' : id && !asset ? 'expired' : 'missing'
    return { item, asset, image, association: id ? 'linked' : 'unlinked' }
  })
  const { rows, page, visible } = objectPage(view, items)
  const { controls, checkbox } = sceneBatchControls({
    uiText, section, batch, setBatch, view, setView, review, adopted, objects: candidates, rows, pageSize, disabled, confirm,
  })
  return <section ref={section} className="storyboard-object-cards" aria-label={uiText("本场对象")}>
    {!!review?.length && <Space wrap>
      {controls}
      {!!pending.length && <Button onClick={() => {
        const index = pending.findIndex(row => row.candidate.id === locating)
        const id = pending[(index + 1) % pending.length].candidate.id
        setView({ ...defaultObjectFilters, page: Math.floor(candidates.findIndex(item => item.id === id) / pageSize) + 1 })
        locate(id)
      }}>{uiText("定位待核对对象")}</Button>}
    </Space>}
    <ObjectFilters view={view} setView={setView} count={rows.length} showCount />
    {visible.map(({ item, asset, image }) => {
      const candidate = review?.find(row => row.candidate.id === item.id)
      const conflict = pending.find(row => row.candidate.id === item.id)
      const previous = adopted?.find(obj => obj.id === item.id)
      const resolveLabel = uiText(conflict?.reason_code === 'image_changed' ? "仅用文字" : conflict?.story_id ? "沿用分组" : "独立为新分组")
      return <Card size="small" key={item.id}>
        <div className="storyboard-object-summary">
          {asset?.main_image_file_id && <Image width={84} height={84} style={{ objectFit: 'contain' }}
            alt={uiText("{{name}}已选参考图", { name: item.name })} src={buildFileDownloadUrl(asset.main_image_file_id)} />}
          <div>
            {candidate && checkbox(candidate)}
            <strong>{item.name}</strong>
            {candidate && !previous && !batch && <Button type="link" disabled={disabled || candidate.read_only || !item.name.trim()}
              onClick={() => void confirm([candidate])}>{uiText("确认")}</Button>}
            <Tag>{uiText(objectKinds[item.kind])}</Tag>
            <p>{item.description || uiText("未填写描述")}</p>
            <small>{item.excerpt ? <>{uiText("原文依据")} · {item.excerpt}</> : uiText("未关联原文")}</small>
          </div>
        </div>
        {previous ? <div id={'review-' + item.id} tabIndex={-1}>
          <ObjectUpdateComparison previous={previous} item={item} />
        </div> : conflict && <Alert type="warning" message={uiText(conflict.reason!)} action={
          <Space wrap>
            <Button type="link" aria-label={uiText("在全场核对{{name}}", { name: item.name })}
              onClick={() => onCross(item.id)}>{uiText("在全场核对")}</Button>
            <Button disabled={disabled || !!batch} id={'review-' + item.id} aria-label={item.name + resolveLabel}
              onClick={() => onChange(conflict.reason_code === 'image_changed' ? { ...choices, [item.id]: null } : choices,
                { ...storyIds, [item.id]: conflict.story_id || item.id })}>{resolveLabel}</Button>
          </Space>
        } />}
        {image === 'expired' && <Alert type="warning" message={uiText("项目参考不可用，请改选或清除关联")} />}
        <Space wrap>
          {!previous && identities.some(option => option.kind === item.kind) &&
            <Select allowClear disabled={disabled || !!batch} aria-label={uiText("{{name}}的所属分组", { name: item.name })}
              placeholder={uiText("沿用已确认的所属分组")} value={storyIds[item.id] === item.id ? undefined : storyIds[item.id] || undefined}
              options={identities.filter(option => option.kind === item.kind)}
              onChange={value => onChange(choices, { ...storyIds, [item.id]: value ?? item.id })} />}
          <ObjectResourceControls projectId={projectId} item={item} assets={assets} assetId={choices[item.id]}
            disabled={disabled || !!batch || !!previous} onChoose={(id, resource) => onChange({ ...choices, [item.id]: id }, storyIds, resource)} reloadAssets={reloadAssets} />
        </Space>
      </Card>
    })}
    <CardListPagination label={uiText("本场对象分页")} compact={compact} disabled={false}
      page={page} pageSize={pageSize} total={rows.length} onChange={page => setView({ ...view, page })} />
  </section>
}

export function ObjectResourceControls({ pickerForm, emptyReference, projectId, item, assets, assetId, groupReferences, disabled, onChoose, reloadAssets, compact, expired, remove }: {
  pickerForm?: string
  emptyReference?: boolean
  groupReferences?: AssetSummary[]
  remove?: () => void
  compact?: boolean; expired?: boolean
  projectId: string
  item: Pick<Candidate, 'kind' | 'name' | 'description'>
  assets?: AssetSummary[]
  assetId?: string | null
  disabled: boolean
  onChoose: (id: string | null, resource?: AssetSummary) => void | Promise<boolean>
  reloadAssets: Props['reloadAssets']
}) {
  const uiText = useUiText()
  const controls = useRef<HTMLDivElement>(null)
  const [capacity, setCapacity] = useState(2)
  useEffect(() => {
    if (!controls.current) return
    const observer = new ResizeObserver(([entry]) => setCapacity(entry.contentRect.width >= 140 ? 2 : 1))
    observer.observe(controls.current)
    return () => observer.disconnect()
  }, [])
  const [picker, setPicker] = useState<'same' | 'all' | 'group'>()
  const alternatives = groupReferences?.filter(row => row.id !== assetId)
  const [editor, setEditor] = useState<{ assetId?: string; kind?: Candidate['kind']; name?: string; description?: string }>()
  const seed = useMemo(() => ({ name: item.name, description: item.description }), [item.name, item.description])
  const trigger = useRef<HTMLElement>()
  const [same, setSame] = useState<boolean | 'failed'>()
  const [attempt, setAttempt] = useState(0)
  const [unpictured, setUnpictured] = useState<AssetSummary>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (item.kind === 'character' || !item.name.trim()) { setSame(false); return }
    setSame(undefined)
    const lookup = StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
      entityType: item.kind, exactName: item.name, pageSize: 1,
    })
    void lookup.then(({ data }) => setSame(!!data?.pagination.total))
      .catch(() => { if (!lookup.isCancelled) setSame('failed') })
    return () => lookup.cancel()
  }, [item.kind, item.name, attempt])
  const related = (assets ?? []).filter(row => row.kind === item.kind)
  const asset = unpictured ?? related.find(row => row.id === assetId)
  const matches = related.filter(row => row.name === item.name)
  const hasSame = same === true || matches.length > 0
  const close = () => {
    setPicker(undefined)
    setEditor(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  const open = (mode: 'same' | 'all') => {
    trigger.current = document.activeElement as HTMLElement
    setPicker(mode === 'all' && alternatives?.length ? 'group' : mode)
  }
  const attach = async (id: string) => {
    const fresh = await reloadAssets()
    const resource = fresh.find(row => row.id === id && row.kind === item.kind)
    if (!resource) return false
    if (compact && !resource.main_image_file_id) {
      setUnpictured(resource)
      return true
    }
    const result = await onChoose(id, resource)
    if (result !== false) setUnpictured(undefined)
    return result !== false
  }
  const direct = async (id?: string) => {
    setFailure('')
    try {
      if (id) await attach(id)
      else if (await onChoose(null) !== false) setUnpictured(undefined)
    } catch (cause) { setFailure(apiErrorMessage(cause)) }
  }
  // 旧草稿可核对或清除角色关联，新选图在画布固定到文件。
  if (item.kind === 'character') return <Space wrap size={4}>
    <span>{uiText("人物参考图请在画布中选择固定图片")}</span>
    {assetId && <Button disabled={disabled} onClick={() => void direct()}>{uiText("清除关联")}</Button>}
    {remove && <StoryboardMenu menu={{ items: [
      { key: 'remove', label: uiText("删除对象"), danger: true, onClick: remove },
    ] }}>
      <Button type="text" disabled={disabled} aria-label={uiText("更多操作：{{name}}", { name: item.name })} icon={<MoreOutlined />} />
    </StoryboardMenu>}
    {failure && <Alert type="error" message={failure} />}
  </Space>
  const choose = { label: uiText(asset || assetId ? "重新选用" : compact ? "选用" : "选用资源"), onClick: () => open('all') }
  const match = { label: uiText("选用同名"), onClick: () => compact && same === false && matches.length === 1 ? void direct(matches[0].id) : open('same') }
  const prepare = { label: uiText("准备图片"), onClick: () => setEditor({ assetId: asset?.id }) }
  const update = { label: uiText("更新参考图"), onClick: () => void direct(asset?.id) }
  const create = { label: uiText("创建"), onClick: () => {
    trigger.current = document.activeElement as HTMLElement
    setEditor({ kind: item.kind, name: item.name, description: item.description })
  } }
  const lookup = {
    label: uiText(same === 'failed' ? "重试同名查询" : "同名查询中"),
    disabled: same !== 'failed', onClick: () => setAttempt(value => value + 1),
  }
  const choices: { label: string; disabled?: boolean; onClick: () => void }[] = asset && !asset.main_image_file_id ? [prepare, choose]
    : expired && asset ? [update, choose] : asset || assetId ? [choose]
    : typeof same !== 'boolean' || !assets ? [choose, lookup] : hasSame ? [match, choose] : [choose, create]
  const actions: typeof choices = emptyReference ? [...choices.filter(action => action !== choose && action !== create), create] : choices
  const more = actions.slice(capacity)
  if (unpictured || assetId) more.push({
    label: uiText(unpictured ? "仅使用文字" : "清除关联"),
    onClick: () => unpictured ? setUnpictured(undefined) : void direct(),
  })
  return <>
    {pickerForm && <form id={pickerForm} hidden onSubmit={event => {
      event.preventDefault()
      if (!disabled) choose.onClick()
    }} />}
    {emptyReference && <Button className="storyboard-reference-frame" type="dashed" disabled={disabled}
      onClick={choose.onClick}>{uiText(expired ? "参考失效，重新绑定" : "选用参考")}</Button>}
    {compact ? <>
      <div ref={controls} className="storyboard-resource-actions" data-unpictured={!!unpictured}>
        {actions.slice(0, capacity).map(action => <Button key={action.label} aria-label={action.label}
          disabled={disabled || action.disabled} onClick={action.onClick}
          title={action.label} icon={action === lookup ? (lookup.disabled ? <LoadingOutlined /> : <ReloadOutlined />) : undefined}>
          {action !== lookup && action.label}
        </Button>)}
      </div>
      {(!!more.length || remove) && <StoryboardMenu menu={{ items: [
        ...more.map(action => ({ ...action, key: action.label })),
        ...(remove && more.length ? [{ type: 'divider' as const }] : []),
        ...(remove ? [{ key: 'remove', label: uiText("删除对象"), danger: true, onClick: remove }] : []),
      ] }}>
        <Button type="text" className="storyboard-object-more" disabled={disabled}
          aria-label={uiText("更多操作：{{name}}", { name: item.name })} icon={<MoreOutlined />} />
      </StoryboardMenu>}
    </> : <Space wrap size={4}>
      <Select allowClear disabled={disabled} aria-label={uiText("{{name}}的项目参考", { name: item.name })}
        value={assetId || undefined} placeholder={uiText("不关联项目图片")}
        options={related.map(row => ({ label: row.name, value: row.id }))}
        onChange={value => onChoose(value ?? null, related.find(row => row.id === value))} />
      {hasSame && !asset && <Button disabled={disabled} onClick={match.onClick}>{match.label}</Button>}
      {!emptyReference && <Button disabled={disabled} aria-label={choose.label} onClick={choose.onClick}>{choose.label}</Button>}
      <ResourceCreateButton kind={item.kind} projectId={projectId} projectUpload initialName={item.name}
        onCreate={() => setEditor({})} onCreated={attach}>
        <Button disabled={disabled}>{uiText("新建资源")}</Button>
      </ResourceCreateButton>
      {asset && !asset.main_image_file_id && <Button disabled={disabled} onClick={prepare.onClick}>{prepare.label}</Button>}
    </Space>}
    {failure && <Alert type="error" message={failure} />}
    {picker === 'group' ? <Modal open title={uiText("本组参考")} onCancel={close}
      footer={<Button disabled={disabled} onClick={() => setPicker('all')}>{uiText("选用其他资源")}</Button>}>
      <Space wrap style={{ maxHeight: '50dvh', overflowY: 'auto' }}>
        {alternatives?.map(row => <Button key={row.id} disabled={disabled} title={row.name}
          style={{ height: 64, maxWidth: '100%' }} onClick={async () => {
            if (await onChoose(row.id, row) !== false) setUnpictured(undefined)
            close()
          }}>
          <img width={48} height={48} alt="" src={buildFileDownloadUrl(row.main_image_file_id)} style={{ objectFit: 'contain' }} />
          <span style={{ maxWidth: '40vw', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.name}</span>
        </Button>)}
      </Space>
    </Modal> : picker && <ObjectAssociationEditor open projectId={projectId} kind={item.kind}
      objectName={item.name} sameName={picker === 'same'} assetId={assetId} disabled={disabled}
      onSave={attach} onClose={close} />}
    {editor && <ResourceEditorDrawer open drawer kind={editor.kind ?? item.kind} assetId={editor.assetId} projectId={projectId}
      objectKind={editor.kind ? item.kind : undefined} seed={editor.kind ? editor : seed}
      onKindChange={(kind, name, description) => setEditor({ kind, name, description })}
      onMainImageSaved={compact && editor.assetId ? () => void direct(editor.assetId) : undefined}
      onSaved={async resource => {
        if ((!editor.kind || editor.kind === item.kind) && !await attach(resource.id) && compact) {
          throw new Error(uiText("选用未完成，请核对后重试。"))
        }
        if (compact) close()
      }}
      onClose={() => { close(); void reloadAssets().catch(cause => setFailure(apiErrorMessage(cause))) }} />}
  </>
}
