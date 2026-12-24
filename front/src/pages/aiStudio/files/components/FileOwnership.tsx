import { FileFixedLocations } from './FileFixedLocations'
import { FileAssetLocations } from './FileAssetLocations'
import { FileCanvasLocations } from './FileCanvasLocations'
import { FileJoin } from './FileJoin'
import { useEffect, useState } from 'react'
import { Alert, Button, Skeleton } from 'antd'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { TaskResultDialog } from '../../components/TaskResultDialog'

export function FileOwnership({ fileId, allowJoin }: { fileId: string; allowJoin?: boolean }) {
  const uiText = useUiText()
  const [showTask, setShowTask] = useState(false)
  const [detail, setDetail] = useState<FileDetailRead | null>()
  useEffect(() => {
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    void request.then(({ data }) => setDetail(data?.id === fileId ? data : null))
      .catch(() => { if (!request.isCancelled) setDetail(null) })
    return () => request.cancel()
  }, [fileId])
  if (detail === undefined) return <Skeleton active paragraph={false} />
  if (!detail) return <Alert type="warning" message={uiText("无法读取文件详情")} />
  return <div>
    <p style={{ overflowWrap: 'anywhere' }}>#{detail.id}</p>
    <p>{uiText("项目归属")}　{Object.entries(detail.projects ?? {}).map(([id, name]) =>
      <a key={id} href={`/projects/${encodeURIComponent(id)}?tab=files`} style={{ marginInlineEnd: 8, overflowWrap: 'anywhere' }}>{name}</a>)}</p>
    <p>{detail.usage_count === 0 ? uiText("未使用 · 0 处") : uiText("使用情况未核清")}</p>
    <FileAssetLocations detail={detail} />
    <FileCanvasLocations detail={detail} />
    <FileFixedLocations detail={detail} />
    {detail.generation_task_id && <Button onClick={() => setShowTask(true)}>{uiText("查看生成任务")}</Button>}
    {detail.generation_task_id && showTask && <TaskResultDialog taskId={detail.generation_task_id} onClose={() => setShowTask(false)} />}
    {allowJoin && <FileJoin file={detail} onJoined={(id, name) => setDetail({ ...detail, projects: { ...detail.projects, [id]: name } })} />}
  </div>
}
