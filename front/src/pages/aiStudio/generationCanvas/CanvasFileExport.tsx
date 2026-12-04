import { useEffect, useRef, useState } from 'react'
import { DownloadOutlined } from '@ant-design/icons'
import { Alert, Checkbox } from 'antd'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions } from '../../../components/workbench/WorkbenchModal'
import { ApiError, StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { resolveAssetUrl } from '../assets/utils'

type ExportFailure = { fileName?: string; fileId?: string }

function exportFailure(error: unknown): ExportFailure {
  if (!(error instanceof ApiError)) return {}
  const diagnostic = error.body?.data ?? error.body?.detail
  if (diagnostic?.code !== 'CANVAS_EXPORT_FILE_UNAVAILABLE') return {}
  return { fileName: diagnostic.target?.file_name, fileId: diagnostic.target?.file_id }
}

function downloadAttachment(path: string) {
  const url = resolveAssetUrl(path)
  if (!url) throw new Error('Missing export download URL')
  const attachment = document.createElement('iframe')
  attachment.hidden = true
  attachment.title = 'Canvas file download'
  attachment.src = url
  document.body.append(attachment)
  window.setTimeout(() => attachment.remove(), 60_000)
}

export function useCanvasFileExport(canvasId: string, projectId: string) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [failure, setFailure] = useState<ExportFailure>()
  const [loading, setLoading] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const requestVersion = useRef(0)
  useEffect(() => () => { requestVersion.current++ }, [])

  const clearSelection = () => {
    setSelected(new Set())
    setFailure(undefined)
    setLoading(false)
    setSelecting(false)
    setSelectionFailed(false)
    requestVersion.current++
  }

  const toggleSelection = (fileId: string, checked: boolean) => {
    setSelected(current => {
      const changed = new Set(current)
      if (checked) changed.add(fileId)
      else changed.delete(fileId)
      return changed
    })
    setFailure(undefined)
  }

  const selectAll = async (loadFileIds: () => Promise<string[]>) => {
    if (loading || selecting) return
    const version = ++requestVersion.current
    setFailure(undefined)
    setSelectionFailed(false)
    setSelecting(true)
    try {
      const fileIds = await loadFileIds()
      if (requestVersion.current === version) setSelected(new Set(fileIds))
    } catch {
      if (requestVersion.current === version) setSelectionFailed(true)
    } finally {
      if (requestVersion.current === version) setSelecting(false)
    }
  }

  const start = async () => {
    if (loading || selecting || selected.size === 0) return
    const version = ++requestVersion.current
    setFailure(undefined)
    setLoading(true)
    try {
      const result = await Canvases.canvasFilesExport({ canvasId, projectId, requestBody: { file_ids: [...selected] } })
      if (requestVersion.current !== version) return
      if (!result.data?.download_path) throw new Error('Missing prepared download')
      downloadAttachment(result.data.download_path)
    } catch (error) {
      if (requestVersion.current === version) setFailure(exportFailure(error))
    } finally {
      if (requestVersion.current === version) setLoading(false)
    }
  }

  return { selected, failure, loading, selecting, selectionFailed, clearSelection, toggleSelection, selectAll, start }
}

export function CanvasFileSelection({ fileId, name, state }: {
  fileId: string
  name: string
  state: ReturnType<typeof useCanvasFileExport>
}) {
  const uiText = useUiText()
  return <Checkbox aria-label={uiText('选择 {{name}}', { name })} checked={state.selected.has(fileId)} disabled={state.loading || state.selecting}
    onChange={event => state.toggleSelection(fileId, event.target.checked)} />
}

export function CanvasFileExportActions({ state, total, onSelectAll }: {
  state: ReturnType<typeof useCanvasFileExport>
  total?: number
  onSelectAll: () => void
}) {
  const uiText = useUiText()
  const failedId = state.failure?.fileId
  return <footer className="generation-files-export">
    {state.selectionFailed && <Alert type="error" showIcon message={uiText('全选失败，请重试')} />}
    {state.failure && <Alert type="error" showIcon message={state.failure.fileName
      ? uiText('无法读取原件：{{name}}', { name: state.failure.fileName }) : uiText('导出失败，请重试')}
      action={failedId && <WorkbenchButton size="small" onClick={() => state.toggleSelection(failedId, false)}>
        {uiText('移除失败文件')}
      </WorkbenchButton>} />}
    <WorkbenchDialogActions secondary={
      total !== undefined && <WorkbenchButton disabled={total === 0 || state.loading} loading={state.selecting}
        onClick={onSelectAll}>{uiText('全选筛选结果（{{count}}）', { count: total })}</WorkbenchButton>}>
      <WorkbenchButton variant="primary" icon={<DownloadOutlined />} disabled={state.selected.size === 0 || state.selecting} loading={state.loading}
        onClick={() => void state.start()}>{uiText('导出所选（{{count}}）', { count: state.selected.size })}</WorkbenchButton>
    </WorkbenchDialogActions>
  </footer>
}
