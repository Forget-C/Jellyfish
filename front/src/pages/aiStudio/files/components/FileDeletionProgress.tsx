import { Link } from 'react-router-dom'
import { Alert, Button, Pagination, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioFilesService, type FileDetailRead, type PaginatedData_FileRead_ } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 丢响应时只按本人原申请查回，其他人的删除进度不能证明本单已受理。 */
export function FileRequestProgress({ fileId, projectId, batchId }: {
  fileId: string; projectId?: string; batchId: string
}) {
  const uiText = useUiText()
  const [state, setState] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const request = StudioFilesService.readFileBatch({ batchId, projectId })
    void request.then(({ data }) => {
      if (!request.isCancelled) setState(data?.batch_id === batchId ? data.results[fileId] ?? 'unknown' : 'unknown')
    }).catch(() => { if (!request.isCancelled) setState('unknown') })
    return () => request.cancel()
  }, [batchId, fileId, projectId, refresh])
  return <Space wrap>
    <span role="status">{uiText(state === 'accepted' ? '已受理' : state === 'rejected' ? '未受理' : '待核实')}</span>
    {state === 'accepted' ? <FileDeletionProgress fileId={fileId} /> : state !== 'rejected' &&
      <Button size="small" loading={!state} onClick={() => {
        setState(undefined)
        setRefresh(value => value + 1)
      }}>{uiText('核对原申请')}</Button>}
  </Space>
}

/** 只凭仍获准读取的详情确认清理完成。 */
export function FileDeletionProgress({ fileId }: { fileId: string }) {
  const uiText = useUiText()
  const [failed, setFailed] = useState(false)
  const [status, setStatus] = useState<FileDetailRead['deletion_status']>()
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    setStatus(undefined)
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    void request.then(({ data }) => {
      setFailed(data?.id === fileId && !!data.delete_storage_failed)
      setStatus(data?.id === fileId ? data.deletion_status ?? null : null)
    }).catch(() => { if (!request.isCancelled) setStatus(null) })
    return () => request.cancel()
  }, [fileId, refresh])
  return <Space wrap>
    <span role="status">{status === 'deleted' ? uiText("文件已删除")
      : status === 'pending' ? uiText("正在删除") : status === null ? uiText("无法读取文件详情") : null}</span>
    {status === 'pending' && failed && <span>{uiText("存储操作失败，系统将自动重试。")}</span>}
    {status !== 'deleted' && <Button size="small" loading={status === undefined}
      onClick={() => setRefresh(value => value + 1)}>{uiText("核对删除进度")}</Button>}
  </Space>
}

/** 失败申请不进入可选目录，单独按当前可见范围分页。 */
export function FileDeletionFailures({ refresh }: { refresh: number }) {
  const uiText = useUiText()
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<PaginatedData_FileRead_ | null>()
  useEffect(() => {
    const request = StudioFilesService.fileDeletionFailures({ page, pageSize: 5 })
    void request.then(({ data }) => {
      if (request.isCancelled) return
      if (data && page > data.pagination.max_page) setPage(data.pagination.max_page)
      else setResult(data ?? null)
    }).catch(() => { if (!request.isCancelled) setResult(null) })
    return () => request.cancel()
  }, [page, refresh])
  if (result === null) return <Alert type="warning" message={uiText("无法读取待重试的删除申请，请刷新。")} />
  if (!result?.items.length) return null
  return <Alert type="warning" message={uiText("存储操作失败，系统将自动重试。")}
    description={<>
      {result.items.map(file => <div key={file.id} style={{ overflowWrap: 'anywhere' }}>
        <Link to={{ search: new URLSearchParams({ file: file.id }).toString() }}>{file.name} · #{file.id}</Link>
      </div>)}
      <Pagination size="small" hideOnSinglePage showSizeChanger={false} current={page} pageSize={5}
        total={result.pagination.total} onChange={setPage} />
    </>} />
}
