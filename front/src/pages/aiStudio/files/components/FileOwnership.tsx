import { FileDeletionProgress } from './FileDeletionProgress'
import { FileDeletion } from './FileDeletion'
import { FileRemoval } from './FileRemoval'
import { FileFixedLocations } from './FileFixedLocations'
import { FileAssetLocations } from './FileAssetLocations'
import { FileCanvasLocations } from './FileCanvasLocations'
import { FileJoin } from './FileJoin'
import { useEffect, useState } from 'react'
import { Alert, Skeleton } from 'antd'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileTaskLocations } from './FileTaskLocations'

export function FileOwnership({ fileId, allowJoin, projectId, onRemoved }: {
  fileId: string; allowJoin?: boolean; projectId?: string; onRemoved?: () => void
}) {
  const uiText = useUiText()
  const [detail, setDetail] = useState<FileDetailRead | null>()
  useEffect(() => {
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    void request.then(({ data }) => setDetail(data?.id === fileId ? data : null))
      .catch(() => { if (!request.isCancelled) setDetail(null) })
    return () => request.cancel()
  }, [fileId])
  if (detail === undefined || (detail && detail.id !== fileId)) return <Skeleton active paragraph={false} />
  if (!detail) return <Alert type="warning" message={uiText("无法读取文件详情")} />
  if (detail.deleted) return <FileDeletionProgress key={fileId} fileId={fileId} />
  const count = detail.visible_usage_count ?? 0
  const summary = detail.usage_count === 0
    ? uiText(detail.task_locations?.length ? '仅历史使用' : '未使用 · 0 处')
    : detail.usage_count != null
      ? uiText('使用中 · {{count}} 处', { count: detail.usage_count })
      : count > 0
        ? uiText('使用中 · 可见位置 {{count}} 处，完整使用情况未核清', { count })
        : uiText('使用情况未核清')
  return <div>
    <p style={{ overflowWrap: 'anywhere' }}>#{detail.id}</p>
    <p>{uiText("项目归属")}　{Object.entries(detail.projects ?? {}).map(([id, name]) =>
      <a key={id} href={`/projects/${encodeURIComponent(id)}?tab=files`} style={{ marginInlineEnd: 8, overflowWrap: 'anywhere' }}>{name}</a>)}</p>
    <p>{detail.generated_at ? uiText('生成时间（UTC）') + ' ' + detail.generated_at.slice(0, 19).replace('T', ' ')
      : uiText('生成时间未知')}</p>
    <p>{detail.size_bytes == null ? uiText('文件大小未知') : uiText('文件大小') + ' ' + detail.size_bytes + ' B'}</p>
    <p>{summary}</p>
    <FileAssetLocations detail={detail} />
    <FileCanvasLocations detail={detail} />
    <FileFixedLocations detail={detail} />
    <FileTaskLocations key={fileId} detail={detail} />
    {onRemoved && (projectId ? detail.deletion_project_id === projectId : detail.can_request_deletion) &&
      <FileDeletion key={projectId} file={detail} projectId={projectId} onAccepted={onRemoved} />}
    {onRemoved && <FileRemoval key={projectId} file={detail} projectId={projectId} onRemoved={onRemoved} />}
    {allowJoin && <FileJoin file={detail} onJoined={setDetail} />}
  </div>
}
