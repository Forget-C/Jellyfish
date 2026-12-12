import { EnvironmentOutlined, InboxOutlined, UserOutlined } from '@ant-design/icons'
import { Alert, Button, Tabs } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type AdoptedObject, type DraftRead, type CrossSceneItem } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { ResourceImage } from '../../../assets/components/ResourceImage'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { CardListPagination } from '../../../../../components/layout/CardListPagination'
import { defaultObjectFilters, ObjectFilters, objectKinds, objectPage, pageSize, readFilters } from '../../../directing/StoryboardObjectCards'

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

type Props = {
  projectId: string
  chapterId: string
  draft: DraftRead
  sceneId: string
  focusId?: string
  lastCard: { current: string | undefined }
  disabled: boolean
  edit: (target: ReferenceTarget) => void
}

/** 身份相同的对象可以有各自的描述和已确认参考图。 */
export function StoryboardReferences({ projectId, chapterId, draft, sceneId, focusId, lastCard, disabled, edit }: Props) {
  const uiText = useUiText()
  const context = draft.contexts?.[sceneId]
  const adopted = context?.objects ?? []
  const task = draft.object_task_ids?.[sceneId]
  const taskStatus = draft.object_task_statuses?.[sceneId]
  const extracting = taskStatus === 'queued' || taskStatus === 'running'
  const pending = draft.object_review_states?.[sceneId] === 'pending'
  const [review, setReview] = useState<CrossSceneItem[]>()
  const [error, setError] = useState('')
  const browseKey = 'storyboard-references:' + draft.id + ':' + sceneId
  const [view, setView] = useState(() => readFilters(browseKey))
  const [tab, setTab] = useState(() => {
    try { return pending && localStorage.getItem(browseKey + ':tab') === 'pending' ? 'pending' : 'adopted' } catch { return 'adopted' }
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
  }, [projectId, chapterId, draft.id, draft.revision, sceneId, pending, task, taskStatus, expired])
  const candidates = pending && review ? review.filter(row => !row.adopted)
    .map(row => ({ ...row.candidate, asset_id: row.asset_id, image_file_id: row.image_file_id })) : []
  const mixed = adopted.length > 0 && candidates.length > 0
  const saved = mixed ? tab !== 'pending' : adopted.length > 0
  const objects: AdoptedObject[] = saved ? adopted : candidates
  const reasons = new Map(review?.map(row => [row.candidate.id, row]))
  const { rows, page, visible } = objectPage(view, objects.map(item => {
    const row = reasons.get(item.id)
    const image = row?.reason_code === 'image_changed' ? 'expired' : item.image_file_id ? 'ready' : 'missing'
    return { item, reason: row?.reason, image, association: item.asset_id ? 'linked' : 'unlinked' }
  }))
  const restore = useRef(true)
  useLayoutEffect(() => {
    if (!restore.current || (pending && !review)) return
    restore.current = false
    const target = lastCard.current
    lastCard.current = undefined
    if (target) requestAnimationFrame(() => document.getElementById(target)?.focus())
    try {
      const id = localStorage.getItem(browseKey + ':card')
      if (id && visible.some(row => row.item.id === id)) {
        document.getElementById('object-' + id)?.scrollIntoView({ block: 'nearest' })
      }
    } catch { /* 浏览器不允许读取本地位置。 */ }
  }, [browseKey, pending, review, visible, lastCard])
  if (!objects.length && !error) return uiText(pending && !review ? "待采用对象" : "未指定")
  return <section className="storyboard-references" aria-label={uiText("对象参考")}>
    {error && <Alert type="error" message={error} />}
    {!!adopted.length && !expired && (pending || extracting || taskStatus === 'failed' || taskStatus === 'cancelled') &&
      <p>{uiText("本次生成仅使用已采用对象")}</p>}
    {mixed && <Tabs activeKey={tab} items={[
      { key: 'adopted', label: uiText("已采用") + ' ' + adopted.length },
      { key: 'pending', label: uiText("待采用") + ' ' + candidates.length },
    ]} onChange={key => {
      setTab(key)
      setView(defaultObjectFilters)
      try { localStorage.setItem(browseKey + ':tab', key) } catch { /* 本次切换仍然生效。 */ }
    }} />}
    <ObjectFilters view={view} setView={setView} count={rows.length} />
    <div className="storyboard-reference-grid">
      {visible.map(({ item, reason, image }) => {
        const status = saved ? uiText("已采用") : uiText("待采用")
        const open = (trigger: HTMLElement) => edit({ item, saved, trigger,
          review: saved ? undefined : review?.find(row => row.candidate.id === item.id) })
        return <article key={item.id} aria-label={item.name + ' · ' + status} onFocusCapture={event => {
          lastCard.current = event.target.id || 'object-' + item.id
          try { localStorage.setItem(browseKey + ':card', item.id) } catch { /* 仍可继续浏览。 */ }
        }}>
          <ReferencePreview item={image === 'expired' ? { ...item, image_file_id: null } : item} confirmed={saved} />
          <button type="button" id={'view-object-' + item.id} className="storyboard-reference-main" disabled={disabled || (!saved && extracting)}
            aria-label={uiText("查看{{name}}详情", { name: item.name })} onClick={event => open(event.currentTarget)}>
            <strong title={item.name}>{item.name}</strong>
            <small>{uiText(objectKinds[item.kind])}</small>
            {reason && <span>{uiText(reason)}</span>}
            <span className="storyboard-reference-description">{item.description}</span>
          </button>
          <Button autoFocus={!saved && item.id === focusId} id={'object-' + item.id} type="link" disabled={disabled || (!saved && extracting)}
            onClick={event => open(event.currentTarget)}>{uiText("编辑")}</Button>
        </article>
      })}
    </div>
    {rows.length > pageSize && <CardListPagination label={uiText("本场对象分页")} compact disabled={false}
      page={page} pageSize={pageSize} total={rows.length} onChange={page => setView({ ...view, page })} />}
  </section>
}
