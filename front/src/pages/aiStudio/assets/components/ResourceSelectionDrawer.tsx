import { useActorCopyName } from './useActorCopyName'
import { ExistingImports, ActorCopyPhotos, ActorCopyReview, useActorCopyReview } from './ActorCopyReview'
import { useUiText } from '../../../../uiText'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Alert, Empty, Image, Input, Pagination, Segmented, Skeleton, Tag, Button } from 'antd'
import { CheckCircleFilled } from '@ant-design/icons'
import { type AssetFacts } from './AssetFactsFields'
import { ApiError, StudioEntitiesService, type ActorCopyFields, type ReviewedProfileImage } from '../../../../services/generated'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'
import { readResourceImages, type ResourcePicture } from '../resourceImages'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { DisplayImageCard } from './DisplayImageCard'
import { ResourceCardMetadata } from './ResourceCardMetadata'
import type { LibraryAsset } from './AssetImageCard'
import './resourceCreate.css'
import { ResourceEditorFrame } from './ResourceEditorFrame'
import { AssetDetailLeaveGuard } from './AssetDetailLeaveGuard'
import { useWorkspaceDraft, useWorkspaceDraftStatus } from '../../directing/WorkspaceDrafts'
import type { ResourceKind } from './ResourceEditorDrawer'

const viewLabels: Record<string, string> = { FRONT: '正面', LEFT: '侧面', TOP: '俯视', BACK: '背面' }

export type ResourceChoice = LibraryAsset & AssetFacts & { source: 'project' | 'library' }
/** created locks the chosen source after a partial commit so retry cannot create another copy. */
export type ResourceSelectionResult = { complete: boolean; created?: boolean; error?: string; cause?: unknown }
export type CastingTarget = { plan?: string; character: string; current: string }
type Props = {
  projectName?: string
  casting?: CastingTarget
  castStep?: 'actor' | 'role'
  introduction?: ReactNode
  mode: 'import' | 'select' | 'same-name'; projectId: string; kind: ResourceKind; objectName?: string
  assetId?: string | null; disabled?: boolean; onClose: () => void
  onConfirm: (choice: ResourceChoice, name: string, requestId: string, review?: { actorFields: ActorCopyFields; photos?: ReviewedProfileImage[]; reimport?: boolean; importOnly?: boolean }) => Promise<ResourceSelectionResult>
}

/** One drawer session owns querying and selection; callers own resource creation and scene binding. */
export function ResourceSelectionDrawer({ mode, castStep, introduction, casting, projectId, projectName, kind, objectName, assetId, disabled = false, onConfirm, onClose }: Props) {
  const uiText = useUiText()
  const id = useId()
  const isCasting = !!casting
  const importing = mode === 'import'
  const [sameName, setSameName] = useState(mode === 'same-name')
  const [source, setSource] = useState<'project' | 'library'>(importing ? 'library' : 'project')
  const actorImport = kind === 'actor' && (importing || castStep === 'actor' && source === 'library')
  const requestId = useRef(crypto.randomUUID()), lock = useRef(false), accepted = useRef(false)
  const [created, setCreated] = useState(false), [closeRequested, setCloseRequested] = useState(false)
  const [resourceName, setCopyName] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState(''), [page, setPage] = useState(1)
  const [rows, setRows] = useState<ResourceChoice[]>([]), [total, setTotal] = useState(0)
  const [selected, setSelected] = useState<ResourceChoice>()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [pictures, setPictures] = useState<ResourcePicture[]>([])
  const [queryFailed, setQueryFailed] = useState(false)
  const [loading, setLoading] = useState(true), [picturesLoading, setPicturesLoading] = useState(false)
  const [error, setError] = useState(''), [pictureError, setPictureError] = useState('')
  const [retry, setRetry] = useState(0), [pictureRetry, setPictureRetry] = useState(0), [pending, setPending] = useState(false)
  useEffect(() => {
    let current = true
    if (created) return
    setLoading(true); setError('')
    const sources = kind === 'character' ? ['project'] as const : sameName ? ['project', 'library'] as const : [source]
    void Promise.all(sources.map(async currentSource => {
      if (actorImport && !isCasting) await StudioEntitiesService.checkPersonDraftAccess({ action: 'create', projectId })
      const response = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
        entityType: kind,
        projectId: currentSource === 'project' ? projectId : undefined,
        q: query, exactName: sameName ? objectName : undefined, page, pageSize: 12 })
      return { items: ((response.data?.items ?? []) as ResourceChoice[]).map(row => ({ ...row, source: currentSource })), total: response.data?.pagination.total ?? 0 }
    })).then(results => { if (current) { setQueryFailed(false); setRows(results.flatMap(value => value.items)); setTotal(sameName ? Math.max(...results.map(value => value.total)) : results[0].total) } })
      .catch(cause => {
        if (!current) return
        setQueryFailed(true)
        if (actorImport && !created && cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
          setRows([]); setSelected(undefined)
        }
        setError(apiErrorMessage(cause))
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [actorImport, isCasting, created, projectId, kind, objectName, sameName, source, query, page, retry])
  useEffect(() => {
    if (!selected) return
    let current = true
    setPictures([]); setPicturesLoading(true); setPictureError('')
    void readResourceImages(kind, selected.id).then(value => { if (current) setPictures(value.filter(image => image.file_id)) })
      .catch(cause => { if (current) setPictureError(apiErrorMessage(cause)) })
      .finally(() => { if (current) setPicturesLoading(false) })
    return () => { current = false }
  }, [kind, selected, pictureRetry])
  const [copies, setCopies] = useState<ResourceChoice[]>()
  const [reuse, setReuse] = useState<string>()
  const [repeat, setRepeat] = useState(false)
  const [copyError, setCopyError] = useState('')
  useEffect(() => {
    if (!actorImport || !selected) return
    let current = true
    setCopies(undefined)
    setCopyError('')
    setRepeat(false)
    setReuse(undefined)
    const load = async () => {
      const items: ResourceChoice[] = []
      for (let index = 1; current; index++) {
        const { data } = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
          entityType: 'actor', projectId, importedActorId: selected.id, page: index, pageSize: 100,
        })
        if (!data?.items.length) break
        items.push(...data.items as ResourceChoice[])
        if (items.length >= data.pagination.total) break
      }
      if (current) setCopies(items)
    }
    void load().catch(cause => { if (current) setCopyError(apiErrorMessage(cause)) })
    return () => { current = false }
  }, [actorImport, selected, projectId, retry])
  const existing = !repeat ? copies?.find(item => item.id === reuse) : undefined
  const checkCopies = actorImport && (!copies || (!!copies.length && !repeat))
  const naming = useActorCopyName(actorImport && !checkCopies && !created ? selected?.name : undefined, projectId)
  const copyName = actorImport && !created ? naming.name : resourceName
  const reviewActor = actorImport && selected && !picturesLoading && !pictureError
  const review = useActorCopyReview(reviewActor && (selected.origin === 'created' || selected.details_editable) ? selected : undefined, reviewActor ? pictures : [])
  const blocked = actorImport && queryFailed || disabled || !selected || loading || !existing && (checkCopies || selected.source === 'library' && !created && (!copyName.trim() || picturesLoading || !!pictureError || (actorImport ? naming.blocked || !review.valid || (!projectName && !casting) : !pictures.length)))
  const content = useRef<HTMLDivElement>(null)
  const submit = async (importOnly = false) => {
    if (lock.current || blocked || !selected) return false
    lock.current = true; setPending(true); setError('')
    try {
      const result = existing
        ? await onConfirm({ ...existing, source: 'project' }, existing.name, requestId.current)
        : await onConfirm(selected, copyName.trim(), requestId.current,
        reviewActor ? { actorFields: review.selected, photos: review.photos.length ? review.photos : undefined,
          reimport: repeat || undefined, importOnly } : undefined)
      if (result.created) { setCopyName(copyName); setCreated(true) }
      if (result.complete) { accepted.current = true; return true }
      content.current?.scrollTo({ top: 0 })
      if (!existing && reviewActor && !result.created && result.error) {
        naming.recheck(result.cause)
        await review.refresh(selected.id, result.cause)
      }
      setError(result.error || uiText("操作未完成，请重试。"))
      return false
    } catch (cause) {
      const reason = apiErrorMessage(cause)
      if (reviewActor) naming.recheck(cause)
      if (reviewActor) await review.refresh(selected.id, cause).catch(() => undefined)
      setError(reason)
      return false
    } finally { lock.current = false; setPending(false) }
  }
  const title = castStep ? uiText(castStep === 'actor' ? '选择演员' : '选择制作角色') : uiText(importing ? '从资产库导入' : sameName ? '选用同名资源' : source === 'library' ? '选用资产库资源' : '选用项目资源')
  // 项目副本已落库。关闭后从方案重新读取人选，避免用冲突前的旧值重试。
  const reviewPlan = !!casting?.plan && created
  const dirty = !reviewPlan && !accepted.current && (created || selected?.source === 'library')
  const host = useWorkspaceDraftStatus()
  // 离开时的通用保存不代替明确选角。已有副本和仅待重试指定的结果均无需再保存。
  const save = () => isCasting && (existing || created) ? Promise.resolve(true) : submit(isCasting)
  useWorkspaceDraft({ name: title, dirty, busy: pending, save, discard: onClose })
  const close = () => { if (previewOpen) { setPreviewOpen(false); return } if (lock.current) return; if (dirty) setCloseRequested(true); else onClose() }
  const action = existing && !casting && !castStep ? uiText('查看项目演员') : existing || (casting?.plan && checkCopies) ? uiText('选用项目演员')
    : casting?.plan && !created ? uiText('导入并选用')
    : castStep ? uiText(created ? '重试刷新' : castStep === 'role' ? '核对选角' : actorImport ? '导入项目演员' : '选用项目演员') : casting ? uiText(created ? '重试指定' : '导入并指定')
    : uiText(importing ? created ? '重试刷新' : '导入' : selected?.source === 'library' ? '导入并选用' : '确认选用')
  return <><ResourceEditorFrame id={id} open drawer drawerWidth={720} className={casting?.plan ? "resource-selection-drawer plan-actor-import" : "resource-selection-drawer"} title={title} backLabel={uiText("返回")} onClose={close}
    actions={<>
      {casting && !created && reviewActor && !checkCopies && <Button disabled={blocked || pending}
        onClick={async () => { if (await submit(true)) onClose() }}>{uiText('仅导入')}</Button>}
      {reviewPlan ? <Button type="primary" onClick={close}>{uiText('返回方案核对')}</Button>
        : <Button type="primary" aria-label={action} loading={pending} disabled={blocked} onClick={async () => { if (await submit() && !castStep) onClose() }}>{action}</Button>}
    </>}>
    <div className="object-resource-picker resource-import-form resource-editor-fields">
      <div className="object-resource-picker-toolbar">
      {importing && !casting && !actorImport && <p>{uiText("复制全部有效图片，后续修改与资产库独立保存。")}</p>}
      {assetId && <Alert type="info" showIcon message={uiText("重新选用将更新本场及沿用它的画布动态参考。原资源、固定图片与已受理任务会保留。")} />}
      {kind !== 'character' && !importing && !sameName && <Segmented aria-label={uiText("资源来源")} value={source} options={[{ value: 'project', label: uiText("项目资源") }, { value: 'library', label: uiText("资产库") }]} disabled={pending || created} onChange={value => {
        setSource(value as typeof source); setRows([]); setSearch(''); setQuery(''); setPage(1); setSelected(undefined); setPictures([])
      }} />}
      {!sameName && <Input.Search value={search} aria-label={importing ? uiText("搜索来源资产") : source === 'library' ? uiText("搜索资产库资源") : uiText("搜索项目资源")} placeholder={uiText("搜索名称或描述")} allowClear onSearch={value => { setQuery(value.trim()); setPage(1) }} onChange={event => { setSearch(event.target.value); if (!event.target.value) { setQuery(''); setPage(1) } }} disabled={pending || created} />}
      {sameName && <Button disabled={pending || created} onClick={() => { setSameName(false); setPage(1); setSelected(undefined); setPictures([]) }}>{uiText("选用其他资源")}</Button>}
      </div>
      <div ref={content} className="object-resource-picker-content resource-import-content">
      {introduction}
      {casting?.plan ? <p className="break-all">{casting.plan} · {casting.character} · {uiText('本方案演员')} · {casting.current}</p>
        : casting && <p className="break-all">{uiText('为「{{character}}」指定项目副本，当前默认演员为「{{current}}」。', casting)}</p>}
      {casting && (existing || repeat || copies?.length === 0) && selected && <p className="break-all">
        {uiText('从「{{current}}」换为「{{next}}」。保留演员档案、角色设定、长期参考和已有定妆照。', { current: casting.current, next: existing ? existing.name + ' · ' + existing.id : copyName })}
      </p>}
      {reviewPlan && <p className="break-all">{uiText('项目演员')} · {copyName.trim()} · {requestId.current}</p>}
      {casting && created && <p>{uiText("取消选角仍保留已导入的项目演员。")}</p>}
      {error && <Alert type="error" message={error} action={casting && created ? null : <Button disabled={pending} onClick={() => setRetry(value => value + 1)}>{importing ? uiText("重试来源") : uiText("重试资源")}</Button>} />}
      {casting && created ? null : loading ? <Skeleton active title={false} paragraph={{ rows: 3 }} /> : rows.length ? <>
        <div className="object-resource-grid" role="group" aria-label={sameName ? uiText("同名资源图片选择") : source === 'library' ? uiText("资产库图片选择") : uiText("项目资源图片选择")}>{rows.map(row => <DisplayImageCard key={`${row.source}:${row.id}`} variant="project"
          title={<span title={row.name}>{row.name}</span>} imageUrl={resolveAssetUrl(row.thumbnail)} imageAlt={row.name}
          imageFit={kind === 'scene' ? 'cover' : 'contain'} enablePreview={false}
          selection={{ label: uiText("选择{{name}}", { name: row.name }), selected: selected?.id === row.id && selected.source === row.source, disabled: pending || created,
            onSelect: () => { if (selected?.id === row.id && selected.source === row.source) return; review.reset(); naming.setName(undefined); setCopies(undefined); setSelected(row); setCopyName(row.name); setPictures([]); setPicturesLoading(true); setPictureError(''); requestId.current = crypto.randomUUID() } }}
          extra={<><Tag>{row.source === 'project' ? uiText("项目资源") : uiText("资产库")}</Tag>{selected?.id === row.id && selected.source === row.source && <CheckCircleFilled aria-label={uiText("已选中")} />}</>}
          meta={<><ResourceCardMetadata asset={row} /><div className="project-resource-description" title={row.description ?? undefined}>{row.description?.trim() || uiText("未填写简介")}</div></>}
        />)}</div>
        {total > 12 && <Pagination size="small" current={page} pageSize={12} total={total} showSizeChanger={false} onChange={setPage} disabled={pending || created} />}
      </> : !error && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={sameName ? uiText("未找到同名资源") : source === 'library' ? importing ? query ? uiText("未找到匹配的资产") : uiText("资产库暂无可导入资产") : uiText("未找到匹配的资产库资源") : uiText("未找到匹配的项目资源")} />}
      {selected && <section className="resource-import-selection"><strong>{uiText("已选资源：")}{selected.name}</strong>
        {actorImport && <div className="break-all">{uiText('资产库')} · <span>{selected.id}</span></div>}<p>{selected.description || uiText("未填写描述")}</p>
        {checkCopies ? copyError ? <Alert type="error" message={copyError} action={<Button onClick={() => setRetry(value => value + 1)}>{uiText("重试来源")}</Button>} />
          : copies ? <ExistingImports copies={copies} disabled={pending} reuse={reuse} onReuse={setReuse} onRepeat={() => setRepeat(true)} /> : <Skeleton active />
          : selected.source === 'library' && <>{reviewActor ? <>
          <p>{uiText("导入到「{{name}}」，外貌资料独立保存。", { name: projectName ?? uiText("当前项目") })}</p>
          <ActorCopyPhotos review={review} disabled={pending || created} previewOpen={previewOpen} onPreview={setPreviewOpen} />
          <ActorCopyReview review={review} disabled={pending || created} />
        </> : <p>{uiText("将复制全部有效图片创建独立项目副本，后续修改与资产库独立保存。若项目已有同名对象，请修改副本名称或返回选用已有项目资源。")}</p>}<label>{importing && !casting ? uiText("名称") : uiText("副本名称")}<Input aria-label={importing && !casting ? uiText("名称") : uiText("副本名称")} maxLength={255} value={copyName} disabled={pending || created} onChange={event => actorImport ? naming.setName(event.target.value) : setCopyName(event.target.value)} /></label>{actorImport && !created && naming.notice}</>}
        {picturesLoading ? <Skeleton active title={false} paragraph={{ rows: 1 }} /> : pictureError ? <Alert type="warning" message={pictureError} action={<Button disabled={pending} onClick={() => setPictureRetry(value => value + 1)}>{uiText("重试图片")}</Button>} /> : reviewActor ? null : pictures.length ? <Image.PreviewGroup preview={{ visible: previewOpen, onVisibleChange: setPreviewOpen }}><div className="resource-import-pictures">{pictures.map(picture => <figure key={picture.id}><Image src={buildFileDownloadUrl(picture.file_id!)} alt={importing ? uiText("来源图片 {{id}}", { id: picture.id }) : uiText("{{name}}成员图片", { name: selected.name })} /><figcaption>{uiText(viewLabels[picture.view_angle ?? ''] ?? picture.view_angle ?? "图片")}{picture.is_primary ? uiText(" · 主图") : ''}</figcaption></figure>)}</div></Image.PreviewGroup> : !reviewActor && <p>{selected.source === 'library' ? importing ? uiText("来源没有有效图片，暂时不能导入。") : uiText("来源没有有效图片，无法导入。") : uiText("暂无图片，选用后可进入详情准备图片。")}</p>}
      </section>}
      </div>
    </div>
  </ResourceEditorFrame>
    <AssetDetailLeaveGuard navigationManaged={host.managed} dirty={dirty} busy={pending} detecting={false} canCancelDetection={false} cancellingDetection={false} partialSave={false}
      closeRequested={closeRequested} onContinue={() => setCloseRequested(false)} onClose={onClose} save={save} saveAction={casting && !created && !existing ? uiText('仅导入并离开') : undefined} cancelDetection={async () => true} />
  </>
}
