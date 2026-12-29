import { FileBatchReview } from './components/FileBatchReview'
import { useSearchParams } from 'react-router-dom'
import { useFileReturn } from './components/useFileReturn'
import { FileDeletionFailures, FileDeletionProgress } from './components/FileDeletionProgress'
import { FileOwnership } from './components/FileOwnership'
import { FileFilters, FileUsageLabel, type FileFiltersValue } from './components/FileFilters'
import { useUiText } from '../../../uiText'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Empty, Modal, Skeleton, Tag } from 'antd'
import { FileImageOutlined, FileOutlined, ReloadOutlined, SoundOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components'
import { StudioFilesService, type FileRead } from '../../../services/generated'
import { buildFileDownloadUrl, resolveAssetUrl } from '../assets/utils'
import { useManagedFiles, DEMO_MODE, type FileEntry } from './useManagedFiles'
import { useFileViewport } from './components/useFileViewport'
import { FileVirtualGrid } from './components/FileVirtualGrid'
import { FileScrollHint } from './components/FileScrollHint'
import './file-management.css'

function FileThumbnail({ src, name, type }: { src?: string; name: string; type: FileRead['type'] }) {
  const uiText = useUiText()
  const [failed, setFailed] = useState(false)
  const Icon = type === 'video' ? VideoCameraOutlined : type === 'image' ? FileImageOutlined : type === 'audio' ? SoundOutlined : FileOutlined

  return (
    <span className="file-thumbnail">
      {src && !failed
        ? <img src={src} alt={uiText("{{name}}缩略图", { name })} loading="lazy" onError={() => setFailed(true)} />
        : <span className="file-thumbnail-placeholder"><Icon aria-hidden />{uiText("暂无缩略图")}</span>}
    </span>
  )
}

function FileCard({ file, inView, selected, onSelect, onPreview }: {
  file: FileEntry
  inView: boolean
  selected: boolean
  onSelect?: (checked: boolean) => void
  onPreview?: () => void
}) {
  const uiText = useUiText()
  const titleId = useId()
  const name = typeof file.name === 'string' && file.name.trim() ? file.name : uiText("未命名文件")
  const type = file.type === 'image' ? '图片' : file.type === 'video' ? '视频' : file.type === 'audio' ? '音频' : '类型未知'
  const createdAt = typeof file.createdAt === 'string' && file.createdAt.trim() ? file.createdAt : uiText("时间未知")
  const thumbnail = !inView && file.thumbnail?.endsWith('/download') ? undefined : DEMO_MODE ? file.thumbnail : resolveAssetUrl(file.thumbnail)
  const tags = file.tags

  return (
    <article className="file-card" aria-labelledby={titleId} data-selected={selected || undefined}>
      {onSelect && (
        <div className="file-card-select">
          <Checkbox aria-label={uiText("选择{{name}}", { name })} checked={selected} onChange={event => onSelect(event.target.checked)} />
        </div>
      )}
      {onPreview ? <button type="button" className="file-preview-trigger" aria-label={uiText("预览{{name}}", { name })} onClick={onPreview}>
        <FileThumbnail key={thumbnail} src={thumbnail} name={name} type={file.type} />
        <span className="file-preview-label">{uiText("预览")}</span>
      </button> : <FileThumbnail key={thumbnail} src={thumbnail} name={name} type={file.type} />}
      <div className="file-card-details">
        <h2 id={titleId} title={name}>{name}</h2>
        <div className="file-card-meta">
          <span>{uiText(type)}</span>
          <span title={file.id}>#{file.id.slice(0, 8)}</span>
          <span title={createdAt}>{createdAt}</span>
        </div>
        <div className="file-card-tags" title={tags.length ? tags.join('、') : undefined}>
          <FileUsageLabel status={file.usage_status} />
          {tags.slice(0, 2).map(tag => <Tag key={tag}>{tag}</Tag>)}
          {tags.length > 2 && <span>+{tags.length - 2}</span>}
          {tags.length === 0 && !file.usage_status && <span>—</span>}
        </div>
      </div>
    </article>
  )
}

export default function FileManager() {
  const [params] = useSearchParams()
  const uiText = useUiText()
  if (params.getAll('review').some(id => !/^[a-zA-Z0-9_-]{1,64}$/.test(id))) {
    return <Alert type="warning" message={uiText('无法打开清单，请返回助手逐件核对。')} />
  }
  return <ManagedFiles />
}

function ManagedFiles() {
  const uiText = useUiText()
  const [params, setParams] = useSearchParams()
  // 助手只传原件定位。与手选清单隔离，重新读取权限和使用情况。
  const review = useMemo(() => new Set(params.getAll('review')), [params])
  const [filters, setFilters] = useState<FileFiltersValue>(() => params.get('canvas') ? {
    canvasId: params.get('canvas')!,
    chapterId: params.get('chapter') || undefined,
    projectId: params.get('project') || undefined,
  } : {})
  const [target, setTarget] = useState(filters.canvasId && params.get('file'))
  const uploadInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadFailed, setUploadFailed] = useState(false)
  const [preview, setPreview] = useState<FileEntry | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [focusedId, setFocusedId] = useState<string>()
  const [hintUsed, setHintUsed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const data = useManagedFiles(filters, restore => {
    setFocusedId(undefined); setHintUsed(false)
    if (!restore && root.current) root.current.scrollTop = 0
  })
  const { batchMode, setBatchMode, selectedIds, setSelectedIds, selecting } = data
  const { files: visible, tags: allTags, busy, filtered, error, more, load } = data
  const fileReturn = useFileReturn(root, () => void data.load(true, true))
  // A project can link to a shared file beyond the first global page. Verify access before previewing.
  const globalTarget = params.has('canvas') ? null : params.get('file')
  const { remember } = fileReturn
  const pendingGlobal = useRef<ReturnType<typeof StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet>>()
  const [deletedTarget, setDeletedTarget] = useState<string>()
  const [targetFailed, setTargetFailed] = useState(false)
  useEffect(() => {
    setDeletedTarget(undefined)
    setTargetFailed(false)
    if (!globalTarget || DEMO_MODE) return
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId: globalTarget })
    pendingGlobal.current = request
    void request.then(({ data: file }) => {
      if (pendingGlobal.current !== request) return
      if (!file || file.id !== globalTarget) {
        setTargetFailed(true)
        return
      }
      if (file.deleted) {
        setDeletedTarget(file.id)
        return
      }
      remember(file.id)
      setPreviewFailed(false)
      setPreview({ ...file, tags: file.tags ?? [] })
    }).catch(() => { if (!request.isCancelled) setTargetFailed(true) })
    return () => request.cancel()
  }, [globalTarget, remember])
  // Canvas links must stay inside the scoped directory.
  useEffect(() => {
    if (!target || error || busy || DEMO_MODE) return
    const file = visible.find(item => item.id === target && !item.deleted)
    if (file) {
      remember(file.id)
      setPreviewFailed(false)
      setTarget(null)
      setPreview(file)
    }
  }, [visible, busy, error, target, remember])
  const loadStatus = busy ? 'loading' : error ? 'error' : 'loaded'
  const viewport = useFileViewport(root, visible.length)
  useEffect(() => { if (viewport.scrolling) setHintUsed(true) }, [viewport.scrolling])
  useEffect(() => {
    if (filtered || busy || error || !more || !sentinel.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void load()
    }, { root: root.current, rootMargin: `0px 0px ${root.current?.clientHeight || 0}px 0px` })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [filtered, busy, error, more, load])
  const [failureRefresh, setFailureRefresh] = useState(0)
  const refresh = () => { void data.load(true); setFailureRefresh(value => value + 1) }
  const uploadPersonalFile = async (file: File) => {
    setUploading(true)
    setUploadFailed(false)
    try {
      const result = await StudioFilesService.uploadFileApiApiV1StudioFilesUploadPost({
        formData: { file: file as unknown as string },
      })
      if (!result.data?.id) throw new Error(uiText("上传失败"))
      refresh()
    } catch {
      setUploadFailed(true)
    } finally {
      setUploading(false)
    }
  }
  const previewUrl = preview ? buildFileDownloadUrl(preview.id) : undefined
  const toggleBatchMode = () => {
    setBatchMode(!batchMode)
  }

  return (
    <WorkspaceLayout className="management-page file-manager-page" style={{ position: 'relative' }}>
      <PageToolbar title={uiText("文件管理")} className="management-toolbar">
        <div className="management-tools">
          <FileFilters value={filters} tags={allTags} onChange={next => {
            setTarget(null)
            setFilters(next)
            setTargetFailed(false)
            if (params.has('canvas') || params.has('file')) setParams({}, { replace: true })
          }} />
          <span className="management-count">{data.countLabel}</span>
          <span className="management-count">{uiText("已发现标签")}</span>
          {DEMO_MODE && <Tag>{uiText("示例数据")}</Tag>}
        </div>
        <div className="file-toolbar-actions management-primary">
          {!DEMO_MODE && <>
            <input hidden type="file" ref={uploadInput} accept="image/*,video/*,audio/*" onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void uploadPersonalFile(file)
            }} />
            <Button type="primary" aria-label={uiText("上传文件")} disabled={busy} loading={uploading} onClick={() => uploadInput.current?.click()}>{uiText("上传文件")}</Button>
          </>}
          <Button type="text" icon={<ReloadOutlined />} loading={loadStatus === 'loading'} onClick={refresh}>{uiText("刷新")}</Button>
          <Button aria-expanded={batchMode} onClick={toggleBatchMode}>
            {batchMode ? uiText("退出批量管理") : uiText("批量管理")}
          </Button>
        </div>
      </PageToolbar>
      {uploadFailed && <Alert type="error" showIcon message={uiText("上传失败")} />}
      {!DEMO_MODE && !globalTarget && !filters.canvasId && review.size > 0 && (
        <FileBatchReview key={params.toString()} fromAssistant refresh={refresh} ids={review}
          disabled={busy || !!error} onCancel={() => setParams({}, { replace: true })} />
      )}
      {batchMode && (
        <div className="file-batch-actions management-surface">
          <span role="status">{uiText("已选")} {selectedIds.size} {uiText("项")}</span>
          <Button size="small" disabled={busy || selecting || !!error} onClick={() => setSelectedIds(new Set(visible.map(file => file.id)))}>{uiText("选择已加载文件")}</Button>
          {!DEMO_MODE && <Button size="small" loading={selecting} disabled={busy || !!error} onClick={data.selectAll}>{uiText("全选筛选结果")}</Button>}
          {!DEMO_MODE && <FileBatchReview refresh={refresh} ids={selectedIds} disabled={busy || selecting || !!error} onCancel={() => setSelectedIds(new Set())} />}
          {data.selectionFailed && <span role="alert">{uiText("全选失败，请重试")}</span>}
          <Button size="small" disabled>{uiText("批量标记（暂未接入）")}</Button>
          <Button size="small" disabled>{uiText("批量导出（暂未接入）")}</Button>
        </div>
      )}
      <WorkspaceScrollPanel ref={root} tabIndex={-1} className="management-panel">
        {!DEMO_MODE && !globalTarget && !filters.canvasId && <FileDeletionFailures refresh={failureRefresh} />}
        {deletedTarget && deletedTarget === globalTarget &&
          <Alert type="info" message={<FileDeletionProgress key={deletedTarget} fileId={deletedTarget} />} />}
        {targetFailed && <Alert type="warning" message={uiText("无法读取文件详情")} />}
        {target && !busy && !visible.some(file => file.id === target && !file.deleted) &&
          <Alert type="info" showIcon message={uiText(!error && more
            ? '已加载的画布文件中未找到原件，可加载更多或清除筛选。'
            : '当前画布范围内无法定位原件，请返回画布或清除筛选。')} />}
        {loadStatus === 'error' && (
          <Alert
            showIcon
            type="error"
            message={uiText(error === 'refresh' ? "刷新文件失败，仍显示上次结果" : "读取文件失败")}
            action={<Button size="small" onClick={() => void data.load(error === 'refresh')}>{uiText("重试")}</Button>}
          />
        )}
        {loadStatus === 'loading' && visible.length === 0 && (
          <div className="file-card-grid" role="status" aria-label={uiText("正在读取文件")}>
            {[1, 2, 3].map(item => <div className="management-surface" key={item}><Skeleton active paragraph={{ rows: 3 }} /></div>)}
          </div>
        )}
        {visible.length > 0 && (
          <FileVirtualGrid files={visible} viewport={viewport} root={root} pinnedIds={[focusedId, preview?.id]} onFocus={setFocusedId} className="file-card-grid file-virtual-grid">
            {(file, inView) => <FileCard
              inView={inView}
              key={file.id}
              file={file}
              selected={selectedIds.has(file.id)}
              onPreview={!error && !DEMO_MODE && !file.deleted && ['image', 'video', 'audio'].includes(file.type) ? () => {
                pendingGlobal.current?.cancel()
                pendingGlobal.current = undefined
                setTarget(null)
                remember()
                setPreviewFailed(false)
                setPreview(file)
              } : undefined}
              onSelect={!error && !selecting && batchMode ? checked => setSelectedIds(ids => {
                const next = new Set(ids)
                if (checked) next.add(file.id)
                else next.delete(file.id)
                return next
              }) : undefined}
            />}
          </FileVirtualGrid>
        )}
        {loadStatus === 'loaded' && visible.length === 0 && (
          <div className="management-surface">
            <Empty description={data.emptyLabel} />
          </div>
        )}
        <div ref={sentinel} className="file-load-status" role="status">
          {busy ? uiText("正在读取文件…") : !error && data.more ? <Button onClick={() => void data.load()}>{filtered ? uiText("继续检索") : uiText("加载更多")}</Button>
            : !error && visible.length > 0 ? uiText("已显示全部 {{length}} 个文件", { length: visible.length }) : null}
        </div>
      </WorkspaceScrollPanel>
      <FileScrollHint root={root} used={hintUsed} onUsed={() => setHintUsed(true)} visible={visible.length > 0 && !preview && !busy && !error && !viewport.scrolling && !viewport.blocked && viewport.remaining > 80} />
      <Modal title={preview ? uiText("{{value1}} · 预览", { value1: preview.name || '未命名文件' }) : uiText("文件预览")}
        focusTriggerAfterClose={false} afterClose={fileReturn.restore}
        open={Boolean(preview)} onCancel={() => { setFocusedId(preview?.id); setPreview(null) }} footer={null} destroyOnHidden
        width="min(720px, calc(100vw - 24px))">
        {preview && <FileOwnership onUsage={data.updateUsage} onUnavailable={fileReturn.removed} allowJoin key={preview.id} fileId={preview.id} onRemoved={() => {
          setPreview(current => current?.id === preview.id ? null : current)
          refresh()
        }} />}
        {fileReturn.unavailable ? null : previewFailed ? <Alert type="error" showIcon message={uiText("无法预览此文件")} /> : preview && previewUrl && (
          <div className="file-preview-media">
            {preview.type === 'image' ? <img src={previewUrl} alt={preview.name || uiText("未命名文件")} onError={() => setPreviewFailed(true)} />
              : preview.type === 'audio' ? <audio src={previewUrl} controls preload="metadata" aria-label={uiText("音频预览")} onError={() => setPreviewFailed(true)} />
                : <video src={previewUrl} controls playsInline preload="metadata" aria-label={uiText("视频预览")} onError={() => setPreviewFailed(true)} />}
          </div>
        )}
      </Modal>
    </WorkspaceLayout>
  )
}
