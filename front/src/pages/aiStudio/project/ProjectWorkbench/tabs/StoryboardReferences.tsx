import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { useCandidateEdits } from '../../../directing/useCandidateEdits'
import { Alert, Button, Checkbox, Drawer, Grid, Popover, Tabs, Tooltip } from 'antd'
import { EditOutlined, EyeOutlined, FilterOutlined, EnvironmentOutlined, InboxOutlined, LockOutlined, UserOutlined } from '@ant-design/icons'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type AssetSummary, type AdoptedObject, type DraftRead, type CrossSceneItem } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { ResourceImage } from '../../../assets/components/ResourceImage'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { useCardPageSize } from '../../../../../components/layout/useCardPageSize'
import { CardListPagination } from '../../../../../components/layout/CardListPagination'
import { defaultObjectFilters, ObjectFilters, ObjectResourceControls, objectKinds, objectPage, pageSize as reviewPageSize, readFilters } from '../../../directing/StoryboardObjectCards'

const statusLabels = {
  image_changed: '参考图失效', updated: '描述有更新', shared_image: '参考冲突', identity_unconfirmed: '待核对身份',
}

const icons = { character: UserOutlined, scene: EnvironmentOutlined, prop: InboxOutlined }

export function ReferencePreview({ item, confirmed }: { item: AdoptedObject; confirmed?: boolean }) {
  const uiText = useUiText()
  const Icon = icons[item.kind]
  const kind = uiText(objectKinds[item.kind])
  const src = buildFileDownloadUrl(item.image_file_id)
  return src ? <div className="storyboard-reference-image">
    <ResourceImage key={src} alt={uiText(confirmed ? "{{name}}已选参考图" : "{{name}}的参考图", { name: item.name })}
      src={src} />
  </div>
    : <Icon role="img" aria-label={kind} />
}

export type ReferenceTarget = {
  item: AdoptedObject
  adding?: boolean
  saved: boolean
  review?: CrossSceneItem
  trigger: HTMLElement | null
}

export type CardPosition = { sceneId: string; control: string; index: number; top: number }

type Props = {
  projectId: string
  chapterId: string
  draft: DraftRead
  sceneId: string
  locate?: string
  onReturn: () => void
  focusId?: string
  lastCard: { current: CardPosition | undefined }
  addedCard: { current: string | undefined }
  browsing: boolean
  disabled: boolean
  onUpdate: (data: DraftRead) => void
  setBusy: (busy: boolean) => void
  tools: (compact: false | 'menu' | 'narrow', candidateTask?: string) => ReactNode
  remove?: (item: AdoptedObject) => void
  skip?: () => void
  adopt?: (items: CrossSceneItem[]) => void
  edit: (target: ReferenceTarget) => void
}

function readAnchor(key: string) {
  try { return localStorage.getItem(key + ':card') ?? undefined } catch { return undefined }
}

/** 身份相同的对象可以有各自的描述和已确认参考图。 */
export function StoryboardReferences({ locate: temporary, onReturn, projectId, chapterId, draft, sceneId, focusId, lastCard, addedCard, browsing, disabled, edit, tools, skip, adopt, remove, setBusy, onUpdate }: Props) {
  const uiText = useUiText()
  const context = draft.contexts?.[sceneId]
  const adopted = useMemo(() => context?.objects ?? [], [context?.objects])
  const task = draft.object_task_ids?.[sceneId]
  const taskStatus = draft.object_task_statuses?.[sceneId]
  const extracting = taskStatus === 'queued' || taskStatus === 'running'
  const pending = draft.object_review_states?.[sceneId] === 'pending'
  const [review, setReview] = useState<CrossSceneItem[]>()
  const [error, setError] = useState('')
  const edits = useCandidateEdits(projectId, chapterId, draft, setError)
  const confirmImpact = useStoryboardImpact(draft)
  const [assets, setAssets] = useState<AssetSummary[]>()
  const location = { projectId, chapterId, draftId: draft.id, sceneId }
  const reloadAssets = async () => {
    const { data } = await StudioChaptersService.storyboardObjectOptions(location)
    const fresh = data?.assets ?? []
    setAssets(fresh)
    return fresh
  }
  const editable = !!adopt
  useEffect(() => {
    if (!editable || (!task && !adopted.length && !pending)) return
    const request = StudioChaptersService.storyboardObjectOptions({ projectId, chapterId, draftId: draft.id, sceneId })
    void request.then(({ data }) => setAssets(data?.assets ?? []))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [editable, projectId, chapterId, draft.id, draft.revision, sceneId, task, pending, adopted.length])
  const [refresh, setRefresh] = useState(0)
  const browseKey = 'storyboard-references:' + draft.id + ':' + sceneId
  const [filtering, setFiltering] = useState(false)
  const mobile = !Grid.useBreakpoint().md || window.matchMedia('(pointer: coarse)').matches
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const [view, setView] = useState(() => readFilters(browseKey))
  const [tab, setTab] = useState(() => {
    if (!pending && adopted.length) return 'adopted'
    try { return localStorage.getItem(browseKey + ':tab') === 'adopted' ? 'adopted' : 'pending' } catch { return 'pending' }
  })
  const expired = draft.expired_reference_ids?.includes(sceneId)
  useEffect(() => {
    try { localStorage.setItem(browseKey, JSON.stringify(view)) } catch { /* 禁用存储时仍可筛选。 */ }
  }, [view, browseKey])
  useEffect(() => {
    setError('')
    if (!pending && !expired) { setReview(undefined); return }
    const request = StudioChaptersService.storyboardCrossSceneObjects({ projectId, chapterId, draftId: draft.id })
    void request.then(({ data }) => setReview(data?.items.filter(row => row.scene_id === sceneId) ?? []))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, draft.id, draft.revision, sceneId, pending, task, taskStatus, expired, refresh])
  const candidates = pending && review ? review.filter(row => !row.adopted)
    .map(row => ({ ...row.candidate, asset_id: row.asset_id, image_file_id: row.image_file_id })) : []
  const mixed = adopted.length > 0 && candidates.length > 0
  const index = temporary ? adopted.findIndex(item => item.id === temporary) : -1
  const locating = index >= 0
  const saved = locating || adopted.length > 0 && (!pending || tab === 'adopted')
  const objects: AdoptedObject[] = saved ? adopted : candidates
  const attach = async (item: AdoptedObject, row: CrossSceneItem | undefined, asset?: AssetSummary) => {
    setBusy(true)
    setError('')
    try {
      const assetId = asset?.id ?? null
      const image = asset?.main_image_file_id
      if (!saved && row) {
        const { data } = await edits.save([[row, { reference_changed: true, asset_id: assetId, image_file_id: image }]])
        if (!data) throw new Error(uiText("草稿保存失败"))
        onUpdate(data)
        setRefresh(value => value + 1)
      } else if (saved) {
        if (assetId === (item.asset_id ?? null) && (image ?? null) === (item.image_file_id ?? null)) return true
        if (!await confirmImpact([sceneId])) return false
        const { data } = await StudioChaptersService.saveStoryboardContext({
          projectId, chapterId, draftId: draft.id, xStoryboardWindow,
          requestBody: { revision: draft.revision, expected_impact: draft.object_impact, scope: 'object', scene_id: sceneId, object_id: item.id,
            object_action: 'refresh', choices: { [item.id]: assetId }, expected_images: image ? { [item.id]: image } : {} },
        })
        if (!data) throw new Error(uiText("草稿保存失败"))
        onUpdate(data)
      } else return false
      return true
    } catch (cause) {
      setError(apiErrorMessage(cause))
      return false
    } finally { setBusy(false) }
  }
  const safe = review?.filter(row => !row.adopted && !row.reason_code && !row.read_only && row.story_id &&
    !adopted.some(obj => obj.id === row.candidate.id)) ?? []
  const selected = safe.filter(row => row.selected !== false)
  const select = (items: CrossSceneItem[], checked: boolean) => {
    setReview(current => current?.map(item => items.includes(item) ? { ...item, selected: checked } : item))
    edits.select(items, () => checked)
  }
  const reasons = new Map(review?.filter(row => row.adopted === saved).map(row => [row.candidate.id, row]))
  const { panel, measureGrid, measureCard, pageSize: capacity } = useCardPageSize(editable && !!objects.length)
  const pageSize = editable && capacity ? capacity : reviewPageSize
  const returnButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!temporary) return
    if (!locating) returnButton.current?.focus()
    else if (capacity) document.getElementById('view-object-' + temporary)?.focus()
  }, [temporary, capacity, locating])
  // 容量变化前保留正在操作的对象，否则用原页首项重算，不随轮询重新定位。
  const previous = useRef<{ size: number; first?: string }>()
  const resizing = previous.current && capacity && previous.current.size !== capacity
  const restore = useRef(true)
  const restoring = restore.current && capacity
  const anchor = !temporary && !addedCard.current && (resizing || restoring)
    ? (restoring ? focusId || readAnchor(browseKey) : panel.current?.contains(document.activeElement) && readAnchor(browseKey)) || previous.current?.first
    : undefined
  const { rows, page, visible } = objectPage(locating
    ? { ...defaultObjectFilters, page: Math.floor(index / pageSize) + 1 } : view, objects.map(item => {
    const row = reasons.get(item.id)
    // 同一对象重提后概览只返回候选，已采用的旧参考仍须按其本身的资源核对。
    const stale = saved && item.asset_id && assets &&
      assets.find(asset => asset.kind === item.kind && asset.id === item.asset_id)?.main_image_file_id !== item.image_file_id
    const code = stale ? 'image_changed' : row?.reason_code
    const image = code === 'image_changed' ? 'expired' : item.image_file_id ? 'ready' : 'missing'
    return { item, reason: stale ? '参考图已变化' : row?.reason, code, image, association: item.asset_id ? 'linked' : 'unlinked' }
  }), pageSize, anchor)
  const filterCount = [view.kind, view.image, view.association].filter(value => value !== 'all').length
  const closeFilters = () => {
    setFiltering(false)
    filterTrigger.current?.focus({ preventScroll: true })
  }
  const filterLabel = filterCount ? uiText("筛选（{{count}}）", { count: filterCount }) : uiText("筛选")
  const [compact, setCompact] = useState<false | 'menu' | 'narrow'>('menu')
  const narrow = compact === 'narrow'
  const trigger = <Button icon={narrow ? <FilterOutlined /> : undefined} title={narrow ? filterLabel : undefined} aria-label={filterLabel} ref={filterTrigger} aria-expanded={filtering} aria-pressed={!!filterCount}
    onClick={mobile ? () => setFiltering(true) : undefined}>
    {!narrow && filterLabel}
  </Button>
  const filters = <div role="group" aria-label={uiText("筛选")} style={{ maxWidth: 360 }}>
    <ObjectFilters view={view} setView={setView} count={rows.length} showCount showEmpty={false} />
    <Button type="link" disabled={!filterCount} onClick={() => setView(defaultObjectFilters)}>{uiText("清除筛选")}</Button>
  </div>
  const matches = new Set(rows.map(row => row.item.id))
  const eligible = safe.filter(row => matches.has(row.candidate.id))
  const hidden = selected.filter(row => !matches.has(row.candidate.id))
  const marked = selected.length - hidden.length
  const revealSelection = () => {
    const id = hidden[0].candidate.id
    const position = objects.findIndex(item => item.id === id)
    setView({ ...defaultObjectFilters, page: Math.floor(position / pageSize) + 1 })
    requestAnimationFrame(() => document.getElementById('view-object-' + id)?.focus())
  }
  useLayoutEffect(() => {
    if (temporary || !objects.length || (editable && !capacity)) return
    previous.current = { size: pageSize, first: visible[0]?.item.id }
    if (view.page !== page) setView({ ...view, page })
  }, [temporary, objects.length, editable, capacity, pageSize, visible, view, page])
  const removing = useRef<{ id: string; neighbor?: string }>()
  useLayoutEffect(() => {
    const target = removing.current
    if (!target || disabled || adopted.some(item => item.id === target.id)) return
    removing.current = undefined
    const neighbor = target.neighbor && document.getElementById('view-object-' + target.neighbor)
    const control = returnButton.current ?? (neighbor || section.current)
    control?.focus()
  }, [adopted, disabled])
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const panel = section.current!
    const measure = () => {
      if (panel.clientWidth) setCompact(panel.clientWidth < 480 ? 'narrow' : panel.clientWidth < 670 && 'menu')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const id = addedCard.current
    if (!id || disabled || !capacity) return
    const index = adopted.findIndex(item => item.id === id)
    if (index === -1) return
    if (tab !== 'adopted') {
      setTab('adopted')
      try { localStorage.setItem(browseKey + ':tab', 'adopted') } catch { /* 本次定位仍然有效。 */ }
      return
    }
    const match = rows.findIndex(row => row.item.id === id)
    if (!visible.some(row => row.item.id === id)) {
      setView({ ...(match < 0 ? defaultObjectFilters : view), page: Math.floor((match < 0 ? index : match) / pageSize) + 1 })
      return
    }
    addedCard.current = undefined
    requestAnimationFrame(() => document.getElementById('view-object-' + id)?.focus())
  }, [addedCard, adopted, browseKey, capacity, disabled, pageSize, rows, tab, view, visible])
  useEffect(() => {
    if (temporary || !editable) return
    const panel = section.current?.closest('.app-workspace-scroll')
    if (!panel) return
    const remember = () => {
      try { localStorage.setItem(browseKey + ':top', String(panel.scrollTop)) } catch { /* 禁用存储时只保留当前页。 */ }
    }
    panel.addEventListener('scroll', remember)
    return () => panel.removeEventListener('scroll', remember)
  }, [browseKey, temporary, editable])
  useLayoutEffect(() => {
    if (temporary || !restore.current || (pending && !review) || (editable && objects.length && !capacity)) return
    restore.current = false
    const target = lastCard.current
    lastCard.current = undefined
    if (target?.sceneId === sceneId) {
      const nearby = visible[Math.min(target.index, visible.length - 1)]
      requestAnimationFrame(() => {
        const control = document.getElementById(target.control) ??
          (nearby && document.getElementById('view-object-' + nearby.item.id)) ?? document.getElementById('references-' + sceneId)
        const panel = control?.closest('.app-workspace-scroll')
        if (panel) panel.scrollTop = target.top
        control?.focus({ preventScroll: true })
        control?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    try {
      if (focusId) return
      const panel = section.current?.closest('.app-workspace-scroll')
      const top = localStorage.getItem(browseKey + ':top')
      if (panel && top !== null) {
        panel.scrollTop = Number(top) || 0
        return
      }
      const id = localStorage.getItem(browseKey + ':card')
      if (id && visible.some(row => row.item.id === id)) {
        document.getElementById('object-' + id)?.scrollIntoView({ block: 'nearest' })
      }
    } catch { /* 浏览器不允许读取本地位置。 */ }
  }, [temporary, browseKey, capacity, editable, objects.length, pending, review, visible, lastCard, sceneId, focusId])
  const skipped = context?.skipped_objects && (task ?? null) === (context.reviewed_task ?? null)
  const empty = pending && !review ? "正在加载候选对象" : extracting ? "正在提取对象，完成后可核对候选"
    : skipped ? "已跳过对象参考，可直接生成分镜" : taskStatus === 'failed' ? "对象提取失败，可重试或跳过"
      : taskStatus === 'cancelled' ? "对象提取已取消，可重新提取或跳过"
        : draft.object_review_states?.[sceneId] === 'empty' ? "未识别到对象，可直接生成分镜"
          : task ? "暂无对象，可添加对象或重新提取" : "尚未提取对象，可添加对象或跳过"
  return <section ref={section} className="storyboard-references" id={'references-' + sceneId} tabIndex={-1} aria-label={uiText("对象参考")}>
    {error && <Alert type="error" message={error} />}
    <div className="storyboard-object-tools">
      {temporary ? <>
        <Button ref={returnButton} onClick={() => {
          try {
            lastCard.current = { sceneId, index: 0, control: localStorage.getItem(browseKey + ':control') ?? '',
              top: Number(localStorage.getItem(browseKey + ':top')) || 0 }
          } catch { /* 未保存浏览位置时返回对象列表。 */ }
          restore.current = true
          onReturn()
        }}>{uiText("返回原列表")}</Button>
        <strong className="storyboard-located-name" title={adopted[index]?.name}>
          {adopted[index]?.name ?? uiText("对象已不存在")}
        </strong>
      </> : mixed ? <Tabs activeKey={tab} tabBarGutter={12} items={[
        { key: 'pending', label: <Tooltip title={uiText("确认后才参与生成")}><span>{uiText("待确认")} {candidates.length}</span></Tooltip> },
        { key: 'adopted', label: <Tooltip title={uiText("本次生成仅使用已确认对象")}><span>{uiText("已确认")} {adopted.length}</span></Tooltip> },
      ]} onChange={key => {
        setTab(key)
        setView(defaultObjectFilters)
        try { localStorage.setItem(browseKey + ':tab', key) } catch { /* 本次切换仍然生效。 */ }
      }} /> : objects.length > 0 ? <Tooltip title={uiText(saved ? "本次生成仅使用已确认对象" : "确认后才参与生成")}>
        <strong tabIndex={0}>{uiText(saved ? "已确认" : "待确认")} {objects.length}</strong>
      </Tooltip> : <strong>{uiText("对象参考")}</strong>}
      {extracting && pending && <Popover trigger="click" content={uiText("正在重新提取，上一批候选暂时只读")}>
        <Button type="text" aria-label={uiText("候选只读")} icon={<LockOutlined />} />
      </Popover>}
      {!temporary && !!objects.length && (adopt ? <span onKeyDown={event => {
        if (event.key === 'Escape' && filtering) {
          event.stopPropagation()
          closeFilters()
        }
      }}>
        {mobile ? <>
          {trigger}
          <Drawer title={uiText("筛选")} placement="bottom" height="min(320px, 80dvh)" open={filtering}
            onClose={closeFilters} destroyOnHidden>{filters}</Drawer>
        </> : <Popover trigger="click" placement="bottomLeft" open={filtering} destroyOnHidden
          onOpenChange={open => open ? setFiltering(true) : closeFilters()} content={filters}>{trigger}</Popover>}
      </span> : <>
        <Button aria-expanded={filtering} onClick={() => setFiltering(!filtering)}>
          {uiText("筛选（{{count}}）", { count: filterCount })}
        </Button>
        {!!filterCount && rows.length > 0 && <Button type="link"
          onClick={() => setView(defaultObjectFilters)}>{uiText("清除筛选")}</Button>}
      </>)}
      <div className="storyboard-object-actions">{tools(compact, pending ? review?.find(row => !row.adopted)?.task_id ?? undefined : undefined)}</div>
    </div>
    {!objects.length ? skip ? <div className="storyboard-object-empty">
      <span role="status">{uiText(empty)}</span>
      {!skipped && (!task || taskStatus === 'failed' || taskStatus === 'cancelled') &&
        <Button type="link" disabled={disabled} onClick={skip}>{uiText("跳过对象参考")}</Button>}
    </div> : uiText(pending && !review ? "待采用对象" : context?.skipped_objects ? "已跳过" : "未指定") : <>
      {!adopt && (filtering || !rows.length) && <ObjectFilters view={view} setView={setView} count={rows.length} />}
      {adopt && !saved && <div className="storyboard-object-tools">
        <Checkbox disabled={disabled || extracting || !eligible.length} checked={!!marked && marked === eligible.length}
          indeterminate={!!marked && marked < eligible.length} onChange={event => select(eligible, event.target.checked)}>
          {uiText(filterCount ? "全选匹配项" : "全选")}
        </Checkbox>
        <span role="status">{uiText("已选 {{count}}", { count: selected.length })}</span>
        {!!hidden.length && <Button type="link" onClick={revealSelection}>
          {uiText("筛选外 {{count}}", { count: hidden.length })}
        </Button>}
        <Button type="primary" aria-label={uiText("确认采用")} disabled={disabled || extracting || !selected.length}
          onClick={() => adopt(selected)}>
          {selected.length ? uiText("确认采用（{{count}}）", { count: selected.length }) : uiText("确认采用")}
        </Button>
      </div>}
      <div ref={panel} className={adopt ? 'storyboard-object-viewport' : undefined}>
        {adopt && <div ref={measureGrid} aria-hidden="true" className="storyboard-reference-grid app-card-list-measure">
          <div ref={measureCard} />
        </div>}
        {adopt && !rows.length && <div className="storyboard-object-empty">
          <span role="status">{uiText("没有匹配的对象")}</span>
          <Button onClick={() => setView(defaultObjectFilters)}>{uiText("清除筛选")}</Button>
        </div>}
        <div className="storyboard-reference-grid">
          {visible.map(({ item, reason, code, image }, index) => {
            const candidate = reasons.get(item.id)
            const status = saved ? uiText("已确认") : uiText("待确认")
            const open = (trigger: HTMLElement) => edit({ item, saved, trigger,
              review: saved ? undefined : candidate })
            return <article key={item.id} aria-current={temporary === item.id || undefined} aria-label={item.name + ' · ' + status} onFocusCapture={event => {
              if (temporary) return
              lastCard.current = { sceneId, index, control: event.target.id || 'view-object-' + item.id,
                top: event.currentTarget.closest('.app-workspace-scroll')?.scrollTop ?? 0 }
              try {
                localStorage.setItem(browseKey + ':card', item.id)
                localStorage.setItem(browseKey + ':control', lastCard.current.control)
              } catch { /* 仍可继续浏览。 */ }
            }}>
              {adopt && !saved && candidate && <Checkbox aria-label={uiText("选择{{name}}", { name: item.name })}
                disabled={disabled || extracting || !safe.includes(candidate)} checked={selected.includes(candidate)}
                onChange={event => select([candidate], event.target.checked)} />}
              <ReferencePreview item={image === 'expired' ? { ...item, image_file_id: null } : item} confirmed={saved} />
              <button type="button" id={'view-object-' + item.id} className="storyboard-reference-main" disabled={!browsing && disabled}
                aria-label={uiText("查看{{name}}详情", { name: item.name })} onClick={event => open(event.currentTarget)}>
                <strong title={item.name}>{item.name}</strong>
                <small>{uiText(objectKinds[item.kind])}</small>
                {code && <span title={reason ? uiText(reason) : undefined}>{uiText(statusLabels[code])}</span>}
                <span className="storyboard-missing-image">{uiText("待补图")}</span>
                <span className="storyboard-image-failure">{uiText("图片加载失败")}</span>
                <span className="storyboard-reference-description">{item.description?.trim() || item.excerpt?.trim() || uiText("暂无描述")}</span>
              </button>
              <Button autoFocus={!saved && item.id === focusId} id={'object-' + item.id} type="text"
                aria-label={uiText(browsing ? "查看" : "编辑")} icon={browsing ? <EyeOutlined /> : <EditOutlined />}
                disabled={!browsing && (disabled || (!saved && extracting))} onClick={event => open(event.currentTarget)} />
              {adopt && !browsing && <div className="storyboard-card-assets">
                {!saved && candidate && !adopted.some(row => row.id === item.id) &&
                  <Button size="small" type="link" aria-label={uiText("确认")}
                    title={!item.name.trim() ? uiText("请填写本场名称") : undefined}
                    disabled={disabled || extracting || candidate.read_only || !item.name.trim()}
                    onClick={() => adopt([candidate])}>{uiText("确认")}</Button>}
                <ObjectResourceControls compact remove={saved && remove ? () => {
                  const position = (page - 1) * pageSize + index
                  removing.current = { id: item.id, neighbor: (rows[position + 1] ?? rows[position - 1])?.item.id }
                  remove(item)
                } : undefined} projectId={projectId} item={item} assets={assets}
                  assetId={item.asset_id} expired={image === 'expired'} disabled={disabled || (!saved && extracting)}
                  reloadAssets={reloadAssets} onChoose={(_, asset) => attach(item, candidate, asset)} />
              </div>}
            </article>
          })}
        </div>
      </div>
    </>}
    {(adopt || rows.length > pageSize) && <CardListPagination label={uiText("本场对象分页")} compact disabled={locating}
        page={page} pageSize={pageSize} total={rows.length} onChange={page => {
          try { localStorage.removeItem(browseKey + ':card') } catch { /* 仍可翻页。 */ }
          setView({ ...view, page })
        }} />}
  </section>
}
