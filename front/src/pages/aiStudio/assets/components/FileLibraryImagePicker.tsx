import { PickerJoin } from '../../files/components/PickerJoin'
import { useUiText } from '../../../../uiText'
import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Input, Pagination, Spin } from 'antd'
import { CheckOutlined, PictureOutlined } from '@ant-design/icons'
import { StudioFilesService, type FileRead } from '../../../../services/generated'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'
import './file-library-image-picker.css'

function FilePickerThumbnail({ file }: { file: FileRead }) {
  const uiText = useUiText()
  const original = buildFileDownloadUrl(file.id)
  const thumbnail = resolveAssetUrl(file.thumbnail)
  const [failedSource, setFailedSource] = useState<string>()
  const source = thumbnail && failedSource !== thumbnail ? thumbnail : original
  return failedSource && failedSource === original
    ? <span role="status" className="file-library-image-picker-unavailable"><PictureOutlined aria-hidden />{uiText("图片暂不可预览")}</span>
    : <img src={source} loading="lazy" alt="" onError={() => setFailedSource(source)} />
}

export function FileLibraryImagePicker({ onSelect, disabled, autoFocus, canvas, projectId, selectedId, currentScopeOnly }: {
  onSelect: (id: string, name: string) => void; disabled: boolean; autoFocus?: boolean; canvas?: boolean; projectId?: string
  selectedId?: string | null
  currentScopeOnly?: boolean
}) {
  const uiText = useUiText()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState<{ scope: string; page: number; rows: FileRead[]; total: number }>()
  const [failed, setFailed] = useState(false)
  const pageSize = 12
  const scope = JSON.stringify([projectId, query, currentScopeOnly])
  const pageSet = loaded?.scope === scope ? loaded : undefined
  const result = pageSet?.page === page ? pageSet : undefined

  useEffect(() => {
    let active = true
    setFailed(false)
    const request = StudioFilesService.listFilesApiApiV1StudioFilesGet({
      projectId, sharedOnly: currentScopeOnly && !projectId, q: query || undefined, fileType: 'image', page, pageSize, order: 'updated_at', isDesc: true,
    })
    void request.then(({ data }) => {
      if (!data || !Array.isArray(data.items)) throw new Error(uiText("图片列表响应无效"))
      if (!active) return
      const lastPage = Math.max(1, Math.ceil(data.pagination.total / pageSize))
      if (page > lastPage) setPage(lastPage)
      else setLoaded({ scope, page, rows: data.items, total: data.pagination.total })
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false; request.cancel() }
  }, [uiText, page, currentScopeOnly, projectId, query, scope, retry])

  return <div className="file-library-image-picker" data-canvas={canvas || undefined}>
    <div className="file-library-image-picker-toolbar">
      <Input.Search allowClear={canvas} autoFocus={autoFocus} aria-label={uiText("搜索图片")} placeholder={uiText("搜索图片名称")} onSearch={value => { setQuery(value.trim()); setPage(1) }} />
      {projectId && !currentScopeOnly && <PickerJoin projectId={projectId} type="image" disabled={disabled} onJoined={() => { setPage(1); setRetry(value => value + 1) }} />}
      {canvas && projectId && <Button onClick={() => setRetry(value => value + 1)}>{uiText("刷新项目文件")}</Button>}
    </div>
    {failed && <Alert type="error" message={uiText("图片列表加载失败")}
      action={<Button onClick={() => setRetry(value => value + 1)}>{uiText("重试")}</Button>} />}
    <div className="file-library-image-picker-content" key={`${scope}:${page}`}>
      {!result ? !failed && <Spin aria-label={uiText("正在加载图片")} />
        : result.rows.length ? <div className="file-library-image-picker-grid">
          {result.rows.map(file => <div className="file-library-image-picker-item" key={file.id}>
            <Button disabled={disabled} onClick={() => onSelect(file.id, file.name)} title={file.name}
              aria-label={canvas ? `${uiText("选用")} ${file.name}` : undefined} aria-pressed={canvas ? selectedId === file.id : undefined}>
              {canvas ? <FilePickerThumbnail file={file} /> : <img src={buildFileDownloadUrl(file.id)} loading="lazy" alt="" />}
              <span className="file-library-image-picker-name">{file.name}</span>
              {selectedId === file.id && <CheckOutlined className="file-library-image-picker-selected" aria-hidden />}
            </Button>
          </div>)}
        </div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={uiText("暂无匹配图片")} />}
    </div>
    {pageSet && pageSet.total > pageSize && <Pagination current={page} pageSize={pageSize} total={pageSet.total}
      showSizeChanger={false} size={canvas ? 'small' : undefined} onChange={setPage} />}
  </div>
}
