import { useEffect, useState } from 'react'
import { Alert, Empty, Select, Spin } from 'antd'
import { ArrowLeftOutlined, FileImageOutlined, FolderOpenOutlined, PlayCircleOutlined, SoundOutlined } from '@ant-design/icons'
import { currentLanguage } from '../../../i18n'
import { useUiText } from '../../../uiText'
import { WorkbenchButton as Button, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDetails } from '../../../components/workbench/WorkbenchDetails'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import type { CanvasFilePage, CanvasFileRead, CanvasFileSource, FileType } from '../../../services/generated'
import { buildFileDownloadUrl, resolveAssetUrl } from '../assets/utils'
import { CanvasFileExportActions, CanvasFileSelection, useCanvasFileExport } from './CanvasFileExport'
import { CanvasFileUsages } from './CanvasFileUsages'

type UsageStatus = 'in_use' | 'unused'

const mediaLabels = { image: '图片', video: '视频', audio: '音频' } as const
const mediaIcons = { image: FileImageOutlined, video: PlayCircleOutlined, audio: SoundOutlined }

export function CanvasFiles({ canvasId, projectId, menuTrigger, savedRevision, publication, onLocate }: {
  canvasId: string
  projectId: string
  menuTrigger: HTMLButtonElement | null
  savedRevision: number | undefined
  publication: string
  onLocate: (cardId: string) => void
}) {
  const uiText = useUiText()
  const exportState = useCanvasFileExport(canvasId, projectId)
  const [open, setOpen] = useState(false)
  const [mediaType, setMediaType] = useState<FileType>()
  const [sourceCardId, setSourceCardId] = useState<string>()
  const [usageStatus, setUsageStatus] = useState<UsageStatus>()
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<CanvasFilePage>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<CanvasFileRead>()
  const [previewFailed, setPreviewFailed] = useState(false)

  useEffect(() => {
    if (!open) return
    const request = Canvases.canvasFiles({ canvasId, projectId, mediaType, sourceCardId, usageStatus, page })
    let current = true
    setLoading(true)
    setFailed(false)
    request.then(({ data }) => {
      if (!current) return
      setResult(data || undefined)
      if (data && page > data.pagination.max_page) setPage(data.pagination.max_page)
    }).catch(() => {
      if (current) setFailed(true)
    }).finally(() => {
      if (current) setLoading(false)
    })
    return () => { current = false; request.cancel() }
  }, [open, canvasId, projectId, mediaType, sourceCardId, usageStatus, page, attempt, savedRevision, publication])

  const sourceName = (source: CanvasFileSource) => source.deleted
    ? uiText('{{name}} · 来源卡已删除', { name: source.name })
    : source.name
  const close = () => { setOpen(false); setPreview(undefined) }
  const locate = (cardId: string) => { close(); onLocate(cardId) }
  const formattedTime = new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' })

  return <>
    <Button variant="quiet" icon={<FolderOpenOutlined />} data-menu-close aria-expanded={open}
      onClick={open ? close : () => setOpen(true)}>{uiText('画布文件')}</Button>
    <WorkbenchDetails title={uiText('画布文件')} open={open} onClose={close} trigger={menuTrigger || undefined}
      headerLeading={preview && <WorkbenchIconButton variant="quiet" icon={<ArrowLeftOutlined />}
        label={uiText('返回画布文件')} onClick={() => setPreview(undefined)} />}>
      {open && (preview ? <section className="generation-files-preview" aria-label={uiText('媒体预览')}>
        <h3>{preview.name}</h3>
        {preview.media_type === 'image' && <img src={buildFileDownloadUrl(preview.file_id)} alt={preview.name}
          onError={() => setPreviewFailed(true)} />}
        {preview.media_type === 'video' && <video src={buildFileDownloadUrl(preview.file_id)} aria-label={preview.name}
          poster={resolveAssetUrl(preview.thumbnail)} controls playsInline onError={() => setPreviewFailed(true)} />}
        {preview.media_type === 'audio' && <audio src={buildFileDownloadUrl(preview.file_id)} aria-label={preview.name}
          controls onError={() => setPreviewFailed(true)} />}
        {previewFailed && <Alert type="error" message={uiText('媒体文件无法预览')} />}
      </section> : <section className="generation-files" aria-label={uiText('画布文件列表')}>
        <div className="generation-files-filters">
          <Select aria-label={uiText('媒体类型')} value={mediaType ?? ''} options={[
            { value: '', label: uiText('全部类型') },
            ...Object.entries(mediaLabels).map(([value, label]) => ({ value, label: uiText(label) })),
          ]} onChange={value => { setMediaType((value || undefined) as FileType | undefined); setPage(1); exportState.clearSelection() }} />
          <Select aria-label={uiText('来源卡片')} value={sourceCardId || ''} options={[
            { value: '', label: uiText('全部来源卡片') },
            ...(result?.sources || []).map(source => ({ value: source.card_id, label: sourceName(source) })),
          ]} onChange={value => { setSourceCardId(value || undefined); setPage(1); exportState.clearSelection() }} />
          <Select<UsageStatus | ''> aria-label={uiText('使用状态')} value={usageStatus ?? ''} options={[
            { value: '' as const, label: uiText('全部状态') },
            { value: 'in_use' as const, label: uiText('在用') },
            { value: 'unused' as const, label: uiText('未在用') },
          ]} onChange={value => { setUsageStatus(value || undefined); setPage(1); exportState.clearSelection() }} />
        </div>
        {loading ? <Spin aria-label={uiText('正在读取画布文件')} /> : failed ?
          <Alert type="error" message={uiText('读取画布文件失败')} action={
            <Button size="small" onClick={() => setAttempt(value => value + 1)}>{uiText('重试')}</Button>
          } /> : result && <>
            <small role="status">{uiText('共 {{count}} 项文件', { count: result.pagination.total })}</small>
            {result.items.length ? <ul className="generation-files-list">
              {result.items.map(file => {
                const Icon = mediaIcons[file.media_type]
                const thumbnail = resolveAssetUrl(file.thumbnail) ?? (file.media_type === 'image' ? buildFileDownloadUrl(file.file_id) : undefined)
                return <li key={file.file_id}>
                  <CanvasFileSelection fileId={file.file_id} name={file.name} state={exportState} />
                  <Button className="generation-files-row" variant="quiet" aria-label={uiText('预览 {{name}}', { name: file.name })}
                    onClick={() => { setPreviewFailed(false); setPreview(file) }}>
                    <span className="generation-files-thumbnail">
                      {thumbnail ? <img src={thumbnail} alt="" loading="lazy" /> : <Icon aria-hidden />}
                    </span>
                    <span className="generation-files-metadata">
                      <strong>{file.name}</strong>
                      <small>{uiText(mediaLabels[file.media_type])} · <time dateTime={file.created_at}>{formattedTime.format(new Date(file.created_at))}</time></small>
                      <small>{file.sources.map(sourceName).join(' / ') || uiText('来源卡未知')}</small>
                    </span>
                  </Button>
                  <CanvasFileUsages usage={file.used_by} onLocate={locate} />
                </li>
              })}
            </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={uiText(mediaType || sourceCardId || usageStatus ? '没有符合筛选条件的文件' : '暂无画布文件')} />}
            {result.pagination.max_page > 1 && <div className="generation-files-pagination">
              <Button size="small" disabled={page === 1} onClick={() => setPage(value => value - 1)}>{uiText('上一页')}</Button>
              <small>{result.pagination.page} / {result.pagination.max_page}</small>
              <Button size="small" disabled={page >= result.pagination.max_page} onClick={() => setPage(value => value + 1)}>{uiText('下一页')}</Button>
            </div>}
          </>}
        <CanvasFileExportActions state={exportState} total={loading || failed ? undefined : result?.pagination.total}
          onSelectAll={() => void exportState.selectAll(async () => {
            const { data } = await Canvases.canvasFilesSelect({ canvasId, projectId, mediaType, sourceCardId, usageStatus })
            if (!data) throw new Error('Missing canvas file selection')
            return data.file_ids
          })} />
      </section>)}
    </WorkbenchDetails>
  </>
}
