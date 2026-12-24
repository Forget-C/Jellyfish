import { Button, Space } from 'antd'
import { useEffect, useState } from 'react'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只凭仍获准读取的详情确认清理完成。 */
export function FileDeletionProgress({ fileId }: { fileId: string }) {
  const uiText = useUiText()
  const [status, setStatus] = useState<FileDetailRead['deletion_status']>()
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    setStatus(undefined)
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    void request.then(({ data }) => {
      setStatus(data?.id === fileId ? data.deletion_status ?? null : null)
    }).catch(() => { if (!request.isCancelled) setStatus(null) })
    return () => request.cancel()
  }, [fileId, refresh])
  return <Space wrap>
    <span role="status">{status === 'deleted' ? uiText("文件已删除")
      : status === 'pending' ? uiText("正在删除") : status === null ? uiText("无法读取文件详情") : null}</span>
    {status !== 'deleted' && <Button size="small" loading={status === undefined}
      onClick={() => setRefresh(value => value + 1)}>{uiText("核对删除进度")}</Button>}
  </Space>
}
