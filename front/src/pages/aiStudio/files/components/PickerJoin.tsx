import { useEffect, useRef, useState } from 'react'
import { Alert, Empty, Input, Pagination, Space, Spin } from 'antd'
import { WorkbenchButton } from '../../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../../components/workbench/WorkbenchModal'
import { StudioFilesService, type FileDetailRead, type FileRead, type FileTypeEnum } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../../assets/utils'
import { FileJoin } from './FileJoin'

type Props = { projectId: string; type: FileTypeEnum; disabled: boolean; onJoined: () => void }

/** 加入只刷新项目目录，采用素材仍由原选择器单独完成。 */
export function PickerJoin(props: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  return <>
    <WorkbenchButton disabled={props.disabled} onClick={() => setOpen(true)}>{uiText("从文件管理加入")}</WorkbenchButton>
    <WorkbenchModal title={uiText("从文件管理加入")} open={open} width={560}
      onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      {open && <Candidates key={JSON.stringify([props.projectId, props.type])} {...props} />}
    </WorkbenchModal>
  </>
}

function Candidates({ projectId, type, disabled, onJoined }: Props) {
  const uiText = useUiText()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<{ rows: FileRead[]; total: number } | null>()
  const preview = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<FileRead>()
  const [detail, setDetail] = useState<FileDetailRead | null>()
  const [retry, setRetry] = useState(0)
  const pageSize = 10
  useEffect(() => {
    setResult(undefined)
    setSelected(undefined)
    const request = StudioFilesService.listFilesApiApiV1StudioFilesGet({
      fileType: type, q: query || undefined, page, pageSize, order: 'updated_at', isDesc: true,
    })
    void request.then(({ data }) => {
      if (!request.isCancelled) setResult(data ? { rows: data.items, total: data.pagination.total } : null)
    }).catch(() => { if (!request.isCancelled) setResult(null) })
    return () => request.cancel()
  }, [type, query, page, retry])

  useEffect(() => {
    setDetail(undefined)
    if (!selected) return
    preview.current?.focus()
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId: selected.id })
    void request.then(({ data }) => {
      if (!request.isCancelled) setDetail(data?.id === selected.id ? data : null)
    }).catch(() => { if (!request.isCancelled) setDetail(null) })
    return () => request.cancel()
  }, [selected])

  const src = selected && buildFileDownloadUrl(selected.id)
  return <Space direction="vertical" style={{ width: '100%', overflowWrap: 'anywhere' }}>
    <Input.Search aria-label={uiText("搜索素材")} placeholder={uiText("搜索素材")}
      onSearch={value => { setQuery(value.trim()); setPage(1); setRetry(value => value + 1) }} />
    {selected && <div ref={preview} tabIndex={-1}>
      <strong>{selected.name} · #{selected.id}</strong>
      {type === 'image' ? <img src={src} alt={selected.name} style={{ maxWidth: '100%', maxHeight: 200 }} />
        : type === 'video' ? <video src={src} controls style={{ width: '100%', maxHeight: 200 }} />
          : <audio src={src} controls style={{ width: '100%' }} />}
      {detail === null ? <Alert type="error" message={uiText("文件读取失败，请重试")} />
        : detail?.id === selected.id && <FileJoin disabled={disabled} key={selected.id} projectId={projectId} file={detail}
          onJoined={updated => {
            setDetail(current => current?.id === updated.id ? updated : current)
            onJoined()
          }} />}
    </div>}
    {result === null ? <Alert type="error" message={uiText("文件读取失败，请重试")}
      action={<WorkbenchButton onClick={() => setRetry(value => value + 1)}>{uiText("重试")}</WorkbenchButton>} />
      : !result ? <Spin /> : !result.rows.length ? <Empty description={uiText("暂无匹配素材")} />
        : result.rows.map(file => <WorkbenchButton key={file.id} aria-pressed={selected?.id === file.id}
          style={{ width: '100%', height: 'auto', minHeight: 40, whiteSpace: 'normal' }}
          onClick={() => setSelected(file)}><span>{uiText("预览")} {file.name} · #{file.id}</span></WorkbenchButton>)}
    {result && result.total > pageSize && <Pagination current={page} pageSize={pageSize} total={result.total}
      size="small" showSizeChanger={false} onChange={setPage} />}
  </Space>
}
