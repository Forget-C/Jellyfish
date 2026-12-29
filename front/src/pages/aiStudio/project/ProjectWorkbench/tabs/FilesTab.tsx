import { FileBatchReview } from '../../../files/components/FileBatchReview'
import { useFileReturn } from '../../../files/components/useFileReturn'
import { FileOwnership } from '../../../files/components/FileOwnership'
import { FileFilters, FileUsageLabel, type FileFiltersValue } from '../../../files/components/FileFilters'
import { useManagedFiles } from '../../../files/useManagedFiles'
import { useUiText } from '../../../../../uiText'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Empty, Modal, Select, Space, Spin, Tag, Tooltip } from 'antd'
import { DownloadOutlined, FileImageOutlined, VideoCameraOutlined, SoundOutlined } from '@ant-design/icons'
import { useNavigate, useParams } from 'react-router-dom'
import { StudioFilesService } from '../../../../../services/generated'
import type { FileRead } from '../../../../../services/generated'
import { DisplayImageCard } from '../../../assets/components/DisplayImageCard'
import { useChapters } from '../hooks/useProjectData'
import { buildFileDownloadUrl, resolveAssetUrl } from '../../../assets/utils'
import { ProjectContentToolbar } from '../ProjectContentToolbar'
import { useFileViewport } from '../../../files/components/useFileViewport'
import { FileVirtualGrid } from '../../../files/components/FileVirtualGrid'
import { FileScrollHint } from '../../../files/components/FileScrollHint'
import './project-files.css'

function openDownload(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}

function batchOpenDownloads(urls: string[]) {
  urls.forEach((url, i) => {
    if (!url) return
    setTimeout(() => window.open(url, '_blank', 'noopener,noreferrer'), i * 350)
  })
}

export function FilesTab() {
  const uiText = useUiText()
  const navigate = useNavigate()
  const { projectId } = useParams<{ projectId: string }>()

  const { chapters, loading: chaptersLoading } = useChapters(projectId)

  const uploadInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadFailed, setUploadFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const pageRoot = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewVideo, setPreviewVideo] = useState<FileRead | null>(null)
  const [focusedId, setFocusedId] = useState<string>()
  const [hintUsed, setHintUsed] = useState(false)
  const [filters, setFilters] = useState<FileFiltersValue>({})
  const data = useManagedFiles(filters, restore => {
    setHintUsed(false)
    setFocusedId(undefined)
    const panel = pageRoot.current?.closest('.project-workbench-content')
    if (!restore && panel) panel.scrollTop = 0
  }, projectId, refresh)
  const { batchMode, setBatchMode, selectedIds, setSelectedIds, selecting } = data
  const { files, busy: filesLoading, more: hasMore, filtered, load: loadFiles } = data
  const error = data.error ? uiText("读取项目文件失败，请重试") : ''
  const refreshFiles = () => void loadFiles(true, true)
  const retryFiles = data.error === 'refresh' ? refreshFiles : () => void loadFiles()
  const fileReturn = useFileReturn(pageRoot, refreshFiles)
  const viewport = useFileViewport(pageRoot, files.length)
  const openPreview = (file: FileRead) => {
    fileReturn.remember()
    setPreviewFailed(false)
    setPreviewVideo(file)
  }
  const hintVisible = files.length > 0 && !previewVideo && !error && !filesLoading && viewport.remaining > 80 && !viewport.scrolling && !viewport.blocked
  useEffect(() => { if (viewport.scrolling) setHintUsed(true) }, [viewport.scrolling])

  useEffect(() => {
    setPreviewVideo(null)
    setUploadFailed(false)
    setUploading(false)
    return () => { upload.current?.cancel() }
  }, [projectId])

  const upload = useRef<ReturnType<typeof StudioFilesService.uploadFileApiApiV1StudioFilesUploadPost>>()
  const uploadFile = async (file: File) => {
    if (!projectId || uploading) return
    setUploading(true)
    setUploadFailed(false)
    const pending = StudioFilesService.uploadFileApiApiV1StudioFilesUploadPost({
      formData: { file: file as unknown as string, project_id: projectId },
    })
    upload.current = pending
    try {
      await pending
      if (pending.isCancelled) return
      setFilters({})
      setRefresh(value => value + 1)
    } catch {
      if (!pending.isCancelled) setUploadFailed(true)
    } finally {
      if (!pending.isCancelled) setUploading(false)
    }
  }

  useEffect(() => {
    const root = pageRoot.current?.closest('.project-workbench-content')
    if (filtered || !root || !sentinel.current || filesLoading || error || !hasMore) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadFiles()
    }, { root, rootMargin: `0px 0px ${root.clientHeight}px 0px` })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [filtered, filesLoading, error, hasMore, loadFiles])

  const toggleSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  /** 展示与下载均使用 `/api/v1/studio/files/{id}/download`（由 buildFileDownloadUrl 拼接）。 */
  const fileResourceUrl = (file: FileRead) => buildFileDownloadUrl(file.id)

  const downloadOne = (file: FileRead) => {
    const url = fileResourceUrl(file)
    if (url) openDownload(url)
  }

  const handleBatchDownload = () => {
    const urls = Array.from(selectedIds)
      .map((id) => buildFileDownloadUrl(id))
      .filter((u): u is string => Boolean(u))
    batchOpenDownloads(urls)
  }

  return (
    <>
      <div ref={pageRoot} className="project-resource-page project-files-page">
      <ProjectContentToolbar>
        <div className="project-content-toolbar-leading">
          <h1 className="app-page-title">{uiText("项目文件")}</h1>
          <Select className="project-files-filter" aria-label={uiText("按章节筛选文件")} allowClear placeholder={uiText("全部章节")} style={{ width: 200, maxWidth: '100%' }}
            value={filters.chapterTitle} options={[...new Set(chapters.map(c => c.title))].map(title => {
              const matches = chapters.filter(c => c.title === title)
              return { value: title, label: matches.length === 1
                ? uiText("{{title}}（第{{index}}章）", { title, index: matches[0].index })
                : uiText("{{title}}（全部同名章节）", { title }) }
            })}
            onChange={value => { setFilters({ ...filters, chapterTitle: value, chapterId: undefined, canvasId: undefined }) }} loading={chaptersLoading} />
          <FileFilters projectId={projectId} value={filters} tags={data.tags} onChange={setFilters} />
        </div>
        <Space wrap>
          <input hidden type="file" ref={uploadInput} accept="image/*,video/*,audio/*" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void uploadFile(file)
          }} />
          <Button type="primary" loading={uploading} onClick={() => uploadInput.current?.click()}>{uiText("上传文件")}</Button>
          <span className="project-files-count">{data.countLabel} · {uiText("已发现标签")}</span>
          {batchMode && <Button disabled={!!error || selecting} onClick={() => setSelectedIds(new Set(files.map(file => file.id)))}>{uiText("选择已加载文件")}</Button>}
          {batchMode && <Button loading={selecting} disabled={!!error || filesLoading} onClick={data.selectAll}>{uiText("全选筛选结果")}</Button>}
          {batchMode && <FileBatchReview refresh={refreshFiles} ids={selectedIds} projectId={projectId} disabled={filesLoading || selecting || !!error} onCancel={() => setSelectedIds(new Set())} />}
          {batchMode && data.selectionFailed && <span role="alert">{uiText("全选失败，请重试")}</span>}
          {batchMode && <Button type="primary" aria-label={uiText("批量下载（{{size}}）", { size: selectedIds.size })} icon={<DownloadOutlined />} disabled={!!error || selecting || selectedIds.size === 0}
            onClick={handleBatchDownload}>{uiText("批量下载（{{size}}）", { size: selectedIds.size })}</Button>}
          <Button onClick={() => setBatchMode(value => !value)}>
            {batchMode ? uiText("退出批量选择") : uiText("批量选择")}
          </Button>
          <Button type="link" onClick={() => navigate('/files')}>{uiText("前往文件管理")}</Button>
        </Space>
      </ProjectContentToolbar>
      {uploadFailed && <Alert type="error" showIcon message={uiText("上传失败")} />}
      {error && files.length === 0 && <Alert type="error" showIcon message={error} action={<Button onClick={retryFiles}>{uiText("重试读取文件")}</Button>} />}
        <Spin spinning={filesLoading && files.length === 0}>
          {files.length === 0 && !filesLoading && !error ? (
            <Empty
              description={data.emptyLabel}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            />
          ) : (
            <FileVirtualGrid files={files} viewport={viewport} root={pageRoot} pinnedIds={[focusedId, previewVideo?.id]} onFocus={setFocusedId} className="project-resource-grid project-files-virtual">
              {(file, inView) => {
                const url = fileResourceUrl(file)
                const checked = selectedIds.has(file.id)
                const isVideo = file.type === 'video'
                const isAudio = file.type === 'audio'

                return (
                    <DisplayImageCard
                      variant="project"
                      lazyImage
                      title={
                        <div className="flex items-start gap-2 pr-1 min-w-0">
                          {batchMode && <Checkbox
                            aria-label={uiText("选择{{name}}", { name: file.name })}
                            disabled={!!error || selecting}
                            checked={checked}
                            onChange={(e) => {
                              e.stopPropagation()
                              toggleSelect(file.id, e.target.checked)
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />}
                          <span className="truncate flex-1 min-w-0 text-sm font-semibold" title={file.name}>
                            {file.name}
                          </span>
                        </div>
                      }
                      imageUrl={isAudio || (!inView && file.thumbnail?.endsWith('/download')) ? undefined : resolveAssetUrl(file.thumbnail) || (isVideo || !inView ? undefined : url)}
                      imageAlt={file.name}
                      enablePreview={false}
                      onImageClick={error ? undefined : () => openPreview(file)}
                      placeholder={
                        isAudio ? <SoundOutlined className="text-4xl" /> : isVideo ? (
                          <span className="flex flex-col items-center gap-1">
                            <VideoCameraOutlined className="text-4xl" />
                            <span className="text-xs">{uiText("点击预览")}</span>
                          </span>
                        ) : (
                          <FileImageOutlined className="text-5xl" />
                        )
                      }
                      meta={<div className="flex items-center min-w-0"><Tag color={isVideo ? 'purple' : 'blue'}>{isVideo ? uiText("视频") : isAudio ? uiText("音频") : uiText("图片")}</Tag><FileUsageLabel status={file.usage_status} /></div>}
                      extra={
                        <Tooltip title={uiText("下载{{name}}", { name: file.name })}>
                          <Button disabled={!!error || selecting} type="text" icon={<DownloadOutlined />} aria-label={uiText("下载{{name}}", { name: file.name })}
                            onClick={() => downloadOne(file)} />
                        </Tooltip>
                      }
                    />
                )
              }}
            </FileVirtualGrid>
          )}
        </Spin>

        <div ref={sentinel} className="project-files-load-status" role="status">
          {error && files.length > 0 && <Alert type="error" showIcon message={error} action={<Button onClick={retryFiles}>{uiText("重试读取文件")}</Button>} />}
          {filesLoading ? uiText("正在加载文件…") : error ? null : hasMore ?
            <Button onClick={() => void loadFiles()}>{filtered ? uiText("继续检索") : uiText("加载更多")}</Button> : files.length > 0 ? uiText("已显示全部 {{length}} 个文件", { length: files.length }) : null}
        </div>
      </div>

      <FileScrollHint root={pageRoot} visible={hintVisible} used={hintUsed} onUsed={() => setHintUsed(true)} />
      <Modal
        className="project-resource-dialog"
        focusTriggerAfterClose={false}
        afterClose={fileReturn.restore}
        title={previewVideo?.name ?? uiText("媒体预览")}
        open={previewVideo !== null}
        footer={null}
        width={720}
        onCancel={() => { setFocusedId(previewVideo?.id); setPreviewVideo(null) }}
        destroyOnHidden
      >
        {fileReturn.unavailable ? null : previewFailed ? <Alert type="error" showIcon message={uiText("无法预览此文件")} /> : previewVideo?.type === 'image' ? <img className="project-resource-preview" alt={previewVideo.name} src={buildFileDownloadUrl(previewVideo.id)} onError={() => setPreviewFailed(true)} /> : previewVideo?.type === 'audio' ? <audio aria-label={uiText("音频预览")} src={buildFileDownloadUrl(previewVideo.id)} onError={() => setPreviewFailed(true)} controls style={{ width: '100%' }} /> : previewVideo ? (
          <video
            aria-label={uiText("视频预览")}
            className="w-full max-h-[70vh] bg-black rounded"
            src={buildFileDownloadUrl(previewVideo.id)} onError={() => setPreviewFailed(true)}
            controls
            playsInline
          >
            {uiText("您的浏览器不支持视频播放")}
          </video>
        ) : null}
        {previewVideo && <FileOwnership onUsage={data.updateUsage} onUnavailable={fileReturn.removed} key={previewVideo.id} fileId={previewVideo.id} projectId={projectId} onRemoved={() => {
          setPreviewVideo(current => current?.id === previewVideo.id ? null : current)
          setRefresh(value => value + 1)
        }} />}
      </Modal>
    </>
  )
}
