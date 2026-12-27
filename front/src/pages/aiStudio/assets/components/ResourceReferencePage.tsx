import { useUiText } from '../../../../uiText'
import { CheckCircleFilled, DeleteOutlined, SwapOutlined } from '@ant-design/icons'
import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Dropdown, Empty, Image, Input, Pagination, Segmented, Select, Space, Spin, Tag, Upload } from 'antd'
import { StudioEntitiesService, StudioFilesService, type AssetPromptReference } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { resolveReferencePictures } from '../referenceSelection'
import { readResourceImages, type ResourcePicture } from '../resourceImages'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'
import { DisplayImageCard } from './DisplayImageCard'
import { ResourceCardMetadata } from './ResourceCardMetadata'
import type { LibraryAsset } from './AssetImageCard'
import type { ResourceKind } from './ResourceEditorDrawer'
import './resourceCreate.css'

export const angleLabels: Record<string, string> = { UNKNOWN: '角度未定', FRONT: '正面', LEFT: '侧面', RIGHT: '右侧', TOP: '俯视', BACK: '背面', THREE_QUARTER: '3/4 侧面', DETAIL: '细节' }

/** 根据已选对象读取当前展示名称，不用名称或当前默认图替换选择。 */
export function useReferenceNames(value: AssetPromptReference[], initial?: Record<string, string>) {
  const [names, setNames] = useState<Record<string, string>>(initial ?? {})
  useEffect(() => {
    let active = true
    const sources = new Map(value.filter(item => item.source_kind && item.source_id).map(item => [`${item.source_kind}:${item.source_id}`, item]))
    for (const [key, item] of sources) void StudioEntitiesApi.get(item.source_kind!, item.source_id!).then(response => {
      if (active && response.data) setNames(current => ({ ...current, [key]: response.data!.name }))
    }).catch(() => { /* Deleted sources retain their unnamed label. */ })
    return () => { active = false }
  }, [value])
  return [names, setNames] as const
}

/** 一次会话只编辑当前用途，应用前保留独立选择；其他用途原样带回。 */
export function ResourceReferencePage({ kind, projectId, purpose, value, onApply, onCancel, toolbarTarget, onNames, onUploading, onPreview, returnLabel, referenceNames, generationAngles, explicitPictures: selectPictures, newLookSubject, trialPhoto, lasting, saving }: {
  trialPhoto?: boolean
  lasting?: boolean
  saving?: boolean
  explicitPictures?: boolean
  newLookSubject?: boolean
  generationAngles: readonly string[]
  referenceNames?: Record<string, string>
  returnLabel?: string
  onPreview?: (open: boolean) => void
  onNames?: (names: Record<string, string>) => void; onUploading?: (uploading: boolean) => void
  toolbarTarget?: HTMLElement | null
  kind: ResourceKind; projectId?: string | null; purpose: 'subject' | 'costume' | 'prop'
  value: AssetPromptReference[]; onApply: (value: AssetPromptReference[]) => void; onCancel: () => void
}) {
  const uiText = useUiText()
  const explicitPictures = selectPictures || newLookSubject
  const [scope, setScope] = useState<'project' | 'library'>(newLookSubject && projectId ? 'project' : 'library')
  const [sourceKind, setSourceKind] = useState<ResourceKind>(purpose === 'subject' ? kind === 'character' ? 'actor' : kind : purpose)
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [page, setPage] = useState(1)
  const [total, setTotal] = useState(0), [sources, setSources] = useState<LibraryAsset[]>([])
  const [failedSource, setFailedSource] = useState<LibraryAsset>()
  const [pictureCache, setPictureCache] = useState<Record<string, ResourcePicture[]>>({})
  const [source, setSource] = useState<LibraryAsset>()
  const [view, setView] = useState<'resources' | 'selected' | 'pictures'>('resources')
  const [selected, setSelected] = useState(value)
  const [names, setNames] = useReferenceNames(value, referenceNames)
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(false), [error, setError] = useState('')
  const [uploadError, setUploadError] = useState(false)
  const [retry, setRetry] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!uploading) root.current?.focus() }, [uploading])
  const request = useRef(0), content = useRef<HTMLDivElement>(null), scroll = useRef(0), mounted = useRef(true)
  const role: AssetPromptReference['role'] = purpose !== 'subject' ? purpose : kind === 'actor' || kind === 'character' ? 'identity' : kind === 'scene' ? 'layout' : 'design'
  const belongs = (reference: AssetPromptReference) => purpose === 'subject' ? !['costume', 'prop'].includes(reference.role) : reference.role === purpose
  const chosen = selected.filter(belongs)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    setBusy(true); setError(''); setUploadError(false)
    void StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({ entityType: sourceKind, projectId: scope === 'project' ? projectId : undefined, q: query, page, pageSize: 12 })
      .then(response => { if (active) { setSources((response.data?.items ?? []) as LibraryAsset[]); setTotal(response.data?.pagination.total ?? 0) } })
      .catch(() => { if (active) setError(uiText("读取参考对象失败")) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [uiText, sourceKind, scope, projectId, query, page, retry])
  const rememberNames = (next: Record<string, string>) => { setNames(current => ({ ...current, ...next })); onNames?.(next) }
  const referenceFrom = (picture: ResourcePicture, sourceKind: ResourceKind, sourceId: string): AssetPromptReference => ({ file_id: picture.file_id!, role, source_kind: sourceKind, source_id: sourceId, source_image_id: picture.id, view_angle: picture.view_angle === 'UNKNOWN' ? undefined : picture.view_angle })
  const chooseSource = async (next: LibraryAsset) => {
    if (!explicitPictures && chosen.some(item => item.source_kind === sourceKind && item.source_id === next.id)) return
    const token = ++request.current
    setBusy(true); setError(''); setUploadError(false); setFailedSource(next)
    rememberNames({ [`${sourceKind}:${next.id}`]: next.name })
    try {
      const rows = await readResourceImages(sourceKind, next.id)
      if (!mounted.current || token !== request.current) return
      setPictureCache(current => ({ ...current, [`${sourceKind}:${next.id}`]: rows }))
      if (explicitPictures) {
        if (!rows.some(row => row.file_id)) { setError(uiText('尚未选择图片')); return }
        scroll.current = content.current?.scrollTop ?? 0
        setSource(next)
        setFailedSource(undefined)
        setView('pictures')
        return
      }
      const pictures = resolveReferencePictures(rows, generationAngles)
      if (!pictures.length) { setError(uiText("此资源没有对应角度的默认图或可回退的主图，请先在资源详情中设置。")); return }
      setSelected(current => {
        const additions = pictures.map(picture => referenceFrom(picture, sourceKind, next.id))
        return [...current, ...additions.filter(reference => !current.some(item => belongs(item) && item.file_id === reference.file_id))]
      })
      setFailedSource(undefined)
    } catch { if (mounted.current && token === request.current) setError(uiText("读取对象图片失败，请重试")) }
    finally { if (mounted.current && token === request.current) setBusy(false) }
  }
  const back = () => { request.current++; setBusy(false); setError(''); setView('resources'); requestAnimationFrame(() => { if (content.current) content.current.scrollTop = scroll.current }) }
  const remove = (reference: AssetPromptReference) => setSelected(current => current.filter(item => explicitPictures ? item !== reference : !(item.file_id === reference.file_id && belongs(item))))
  const loadAngles = async (reference: AssetPromptReference) => {
    if (!reference.source_kind || !reference.source_id) return
    const key = `${reference.source_kind}:${reference.source_id}`
    if (pictureCache[key]) return
    setBusy(true); setError('')
    try {
      const rows = await readResourceImages(reference.source_kind, reference.source_id)
      if (mounted.current) setPictureCache(current => ({ ...current, [key]: rows }))
    } catch { if (mounted.current) setError(uiText("读取参考视角失败，请重新打开选择视角。")) }
    finally { if (mounted.current) setBusy(false) }
  }
  const changeAngle = (reference: AssetPromptReference, angle: string) => {
    const picture = resolveReferencePictures(pictureCache[`${reference.source_kind}:${reference.source_id}`] ?? [], [angle])[0]
    if (!picture || !reference.source_kind || !reference.source_id) { setError(uiText("此视角没有默认图或可回退的主图。")); return }
    const next = referenceFrom(picture, reference.source_kind, reference.source_id)
    setSelected(current => {
      const remaining = current.filter(item => item !== reference)
      return remaining.some(item => belongs(item) && item.file_id === next.file_id) ? remaining : [...remaining, next]
    })
  }
  const actions = <div className="reference-picker-footer"><Space><span>{uiText("已选")} {chosen.length} {uiText("张")}</span><Button disabled={uploading || busy} onClick={() => { if (view === 'resources') scroll.current = content.current?.scrollTop ?? 0; request.current++; setBusy(false); setError(''); setView('selected') }}>{uiText("查看已选")}</Button></Space><Space><Button disabled={uploading || saving} onClick={onCancel}>{returnLabel ?? uiText("返回生成")}</Button><Button type="primary" loading={saving} disabled={uploading || busy || (!chosen.length && !value.some(belongs))} onClick={() => onApply(selected)}>{trialPhoto ? uiText("仅本次外貌参考") : lasting ? uiText("保存长期参考") : uiText("应用参考")}</Button></Space></div>
  return <div className="resource-editor-fields resource-reference-page" ref={root} tabIndex={-1}>
    <div className="resource-reference-toolbar">
      {view === 'resources' ? <><Space wrap><Segmented aria-label={uiText("参考来源范围")} value={scope} disabled={uploading || (explicitPictures && busy)} options={[...(projectId ? [{ value: 'project', label: uiText("项目资源") }] : []), { value: 'library', label: uiText("资产库") }]} onChange={next => { setScope(next as typeof scope); setSearch(''); setQuery(''); setPage(1); if (purpose === 'subject' && kind === 'character') setSourceKind(next === 'project' && !newLookSubject ? 'character' : 'actor'); else if (next === 'library' && sourceKind === 'character') setSourceKind('actor') }} />
        {purpose === 'subject' && (kind === 'actor' || kind === 'character') && <Select aria-label={uiText("参考主体类别")} value={sourceKind} disabled={uploading || (explicitPictures && busy)} options={[{ value: 'actor', label: uiText("演员") }, ...(projectId && scope === 'project' ? [{ value: 'character', label: uiText("制作角色") }] : [])]} onChange={next => { setSourceKind(next); setPage(1) }} />}
        {(!selectPictures || lasting) && <Upload accept="image/*" showUploadList={false} disabled={uploading} beforeUpload={file => {
          setUploading(true); onUploading?.(true); setError(''); setUploadError(false)
          void StudioFilesService.uploadFileApiApiV1StudioFilesUploadPost({ formData: { ...(lasting ? { project_id: projectId } : {}), file: file as unknown as string } })
            .then(response => { if (mounted.current && response.data) { rememberNames({ [response.data.id]: file.name }); setSelected(current => [...current, { file_id: response.data!.id, role }]) } })
            .catch(() => { if (mounted.current) { setError(uiText("上传参考图失败，请重新上传")); setUploadError(true) } }).finally(() => { if (mounted.current) { setUploading(false); onUploading?.(false) } })
          return false
        }}><Button loading={uploading}>{uiText("上传参考图")}</Button></Upload>}</Space>
        <Input.Search value={search} disabled={uploading} allowClear aria-label={uiText("搜索参考对象")} placeholder={uiText("搜索名称或描述")} onChange={event => { setSearch(event.target.value); if (!event.target.value) { setQuery(''); setPage(1) } }} onSearch={text => { setQuery(text.trim()); setPage(1) }} /></>
        : <Space wrap><Button disabled={uploading} onClick={back}>{uiText("返回资源列表")}</Button><strong>{view === 'pictures' ? source?.name : uiText("已选参考图片")}</strong>{view === 'pictures' && sourceKind === 'character' && <Tag>{uiText('档案照')}</Tag>}</Space>}
      {trialPhoto && <p>{uiText('选择一张库图替换本次主体参考，本次演员留空。不会导入或更改选角。')}</p>}
      {!trialPhoto && view === 'resources' && <p>{explicitPictures ? uiText("选择资源后，逐张勾选参考图片。") : uiText("点击资源，按本次生成角度选用默认图；缺失视角时使用主图。")}</p>}
    </div>
    <div className="resource-reference-content" ref={content}>
      {error && <Alert type="error" message={error} action={!uploading && !uploadError && <Button onClick={() => failedSource ? void chooseSource(failedSource) : setRetry(value => value + 1)}>{uiText("重试")}</Button>} />}
      <Spin spinning={busy}>
        {view === 'resources' ? <><div className="object-resource-grid">{sources.map(item => <DisplayImageCard key={item.id} variant="project" title={<span title={item.name}>{item.name}</span>} imageUrl={resolveAssetUrl(item.thumbnail)} imageAlt={item.name} imageFit={sourceKind === 'scene' ? 'cover' : 'contain'} enablePreview={false}
          selection={{ label: uiText("选择参考资源 {{name}}", { name: item.name }), selected: chosen.some(reference => reference.source_kind === sourceKind && reference.source_id === item.id), disabled: uploading || busy, onSelect: () => void chooseSource(item) }}
          extra={<><Tag>{scope === 'project' ? uiText("项目资源") : uiText("资产库")}</Tag>{chosen.some(reference => reference.source_kind === sourceKind && reference.source_id === item.id) && <CheckCircleFilled aria-label={uiText("包含已选参考")} />}</>} meta={<><ResourceCardMetadata asset={item} /><div className="project-resource-description" title={item.description ?? undefined}>{item.description?.trim() || uiText("未填写简介")}</div></>} />)}</div>
          {!busy && !sources.length && !error && <Empty description={uiText("未找到匹配的资源")} />}{total > 12 && <Pagination size="small" current={page} pageSize={12} total={total} disabled={uploading} onChange={setPage} showSizeChanger={false} />}</>
          : view === 'pictures' && source ? <div className="reference-picture-grid">
            {pictureCache[`${sourceKind}:${source.id}`].filter(row => row.file_id).map(row => {
              const previous = chosen.find(item => item.source_kind === sourceKind && item.source_id === source.id && item.source_image_id === row.id)
              // 同一成员可替换文件，只有重新点选才能更新草稿中的旧参考。
              const checked = previous?.file_id === row.file_id
              const toggle = () => {
                if (previous && checked) return remove(previous)
                const next = referenceFrom(row, sourceKind, source.id)
                setSelected(trialPhoto ? [next] : previous ? selected.map(item => item === previous ? next : item) : [...selected, next])
              }
              const label = uiText(row.view_angle === 'UNKNOWN' ? '角度未定' : angleLabels[row.view_angle ?? ''] ?? '图片') + ' #' + row.id
              return <div className="reference-picture" key={row.id}>
                <Image src={buildFileDownloadUrl(row.file_id!)} alt={source.name} />
                {trialPhoto && checked && <small className="break-all">{row.file_id}</small>}
                <Button aria-pressed={checked} type={checked ? 'primary' : 'default'} onClick={toggle}>{label}</Button>
                {(row.is_primary || row.is_view_default) && <Space size={0} wrap>
                  {row.is_primary && <Tag>{uiText('主图')}</Tag>}
                  {row.is_view_default && <Tag>{uiText('视角默认')}</Tag>}
                </Space>}
              </div>
            })}
          </div> : <div className="reference-picture-grid">{chosen.map((reference, index) => {
            const title = names[`${reference.source_kind}:${reference.source_id}`] ?? names[reference.file_id] ?? '未命名参考'
            return <div className="reference-picture" key={`${reference.file_id}:${index}`}><Image preview={{ onVisibleChange: open => onPreview?.(open) }} src={buildFileDownloadUrl(reference.file_id)} alt={title} /><span title={title}>{title}</span><span>{angleLabels[reference.view_angle ?? ''] ?? reference.view_angle ?? uiText("图片")}</span>
              <div className="reference-picture-actions"><Button type="text" icon={<DeleteOutlined />} aria-label={uiText("移除")} disabled={uploading || busy} onClick={() => remove(reference)}>{uiText("移除")}</Button>
              {!explicitPictures && <Dropdown trigger={['click']} disabled={uploading || !reference.source_kind || !reference.source_id} onOpenChange={open => { if (open) void loadAngles(reference) }} menu={{ items: Object.entries(angleLabels).map(([key, label]) => ({ key, label, disabled: busy || !pictureCache[`${reference.source_kind}:${reference.source_id}`] })), onClick: ({ key }) => changeAngle(reference, key) }}><Button type="text" icon={<SwapOutlined />} aria-label={uiText("选择视角")} disabled={uploading || !reference.source_kind || !reference.source_id}>{uiText("选择视角")}</Button></Dropdown>}</div>
            </div>
          })}{!busy && !chosen.length && !error && <Empty description={uiText("当前用途尚未选择图片")} />}</div>}
      </Spin>
    </div>
    <div className="resource-reference-actions">{toolbarTarget ? createPortal(actions, toolbarTarget) : actions}</div>
  </div>
}
