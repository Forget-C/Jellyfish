import { FileHistoryImpacts } from './FileHistoryImpacts'
import { FilePlanLocations } from './FilePlanLocations'
import { FileDeletionProgress } from './FileDeletionProgress'
import { FileDeletion } from './FileDeletion'
import { FileRemoval } from './FileRemoval'
import { FileFixedLocations } from './FileFixedLocations'
import { FileAssetLocations } from './FileAssetLocations'
import { FileCanvasLocations } from './FileCanvasLocations'
import { FileJoin } from './FileJoin'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Skeleton } from 'antd'
import { ApiError, StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { FileTaskLocations } from './FileTaskLocations'

const readBasis = {
  tenant_admin: '读取依据 · 租户管理员',
  owner: '读取依据 · 独立持有',
  project: '读取依据 · 项目权限',
  task: '读取依据 · 本人任务',
  asset: '读取依据 · 资产访问权限',
} as const

export function FileOwnership({ canvasFilesHref, fileId, allowJoin, projectId, onUsage, onUnavailable, onRemoved }: {
  canvasFilesHref?: string
  onUsage?: (id: string, status: FileDetailRead['usage_status']) => void
  fileId: string; allowJoin?: boolean; projectId?: string; onUnavailable?: () => void; onRemoved?: () => void
}) {
  const uiText = useUiText()
  const [detail, setDetail] = useState<FileDetailRead | null | 'unavailable'>()
  const locations = useRef<HTMLDivElement>(null)
  const previousHref = useRef<string>()
  useLayoutEffect(() => {
    const href = previousHref.current
    previousHref.current = undefined
    if (!href || document.activeElement !== document.body) return
    const links = locations.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []
    const target = Array.from(links).find(link => link.href === href)
    if (target) target.focus()
    else locations.current?.focus()
  }, [detail])
  const [revision, setRevision] = useState(0)
  const retry = () => setRevision(value => value + 1)
  useEffect(() => {
    // Keep the preview mounted while rechecking uses after visiting a destination tab.
    function resume() {
      if (!document.hidden) retry()
    }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [])
  useEffect(() => {
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    void request.then(({ data }) => {
      const active = document.activeElement
      previousHref.current = active instanceof HTMLAnchorElement && locations.current?.contains(active) ? active.href : undefined
      if (data?.id === fileId) onUsage?.(fileId, data.usage_status)
      setDetail(data?.id === fileId ? data : null)
    }).catch(error => {
      if (!request.isCancelled) {
        setDetail(error instanceof ApiError && [403, 404, 410].includes(error.status) ? 'unavailable' : null)
      }
    })
    return () => request.cancel()
  }, [fileId, revision, onUsage])
  const unavailable = detail === 'unavailable' || Boolean(detail && (detail.deleted || (projectId && !detail.projects?.[projectId])))
  useEffect(() => {
    if (unavailable) onUnavailable?.()
  }, [unavailable, onUnavailable])
  if (detail === 'unavailable' || (unavailable && !detail?.deleted)) return <Alert type="warning"
    message={uiText(projectId ? '文件不可用或不属于当前项目' : '文件不可用')} />
  if (detail === undefined || (detail && detail.id !== fileId)) return <Skeleton active paragraph={false} />
  if (!detail) return <Alert type="warning" message={uiText("无法读取文件详情")}
    action={<Button onClick={retry}>{uiText("重试")}</Button>} />
  if (detail.deleted) return <FileDeletionProgress key={fileId} fileId={fileId} />
  const deletion = (onCancel?: () => void) =>
    onRemoved && (projectId ? detail.deletion_project_id === projectId : detail.can_request_deletion) &&
    <FileDeletion key={JSON.stringify([detail.projects, detail.deletion_revision])} file={detail} entryProjectId={projectId}
      projectId={projectId ?? detail.deletion_project_id ?? undefined} onAccepted={onRemoved} onCancel={onCancel} />
  const count = detail.visible_usage_count ?? 0
  const summary = detail.usage_count === 0
    ? uiText(detail.usage_status === 'history' ? '仅历史使用' : '未使用 · 0 处')
    : typeof detail.usage_count === 'number'
      ? uiText('使用中 · {{count}} 处', { count: detail.usage_count })
      : count > 0
        ? uiText('使用中 · 可见位置 {{count}} 处，完整使用情况未核清', { count })
        : uiText('使用情况未核清')
  return <div ref={locations} tabIndex={-1}>
    {canvasFilesHref && <p><a href={canvasFilesHref} target="_blank" rel="noopener noreferrer">
      {uiText('在文件管理中查看当前画布')}
    </a></p>}
    <strong>{uiText('当前可见范围')}</strong>
    <p style={{ overflowWrap: 'anywhere' }}>#{detail.id}</p>
    <p><span style={{ marginInlineEnd: 8 }}>{uiText("项目归属")}</span>{Object.entries(detail.projects ?? {}).map(([id, name]) =>
      <a key={id} target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(id)}?tab=files`} style={{ marginInlineEnd: 8, overflowWrap: 'anywhere' }}>{name}</a>)}</p>
    <p>{detail.generated_at ? uiText('生成时间（UTC）') + ' ' + detail.generated_at.slice(0, 19).replace('T', ' ')
      : uiText('生成时间未知')}</p>
    <p>{typeof detail.size_bytes !== 'number' ? uiText('文件大小未知') : uiText('文件大小') + ' ' + detail.size_bytes + ' B'}</p>
    <p>{uiText(detail.read_basis ? readBasis[detail.read_basis] : '读取依据未核清')}</p>
    <p>{summary}</p>
    {(detail.history_eligibility === 'retain' || ((projectId || canvasFilesHref) && detail.can_request_deletion && !detail.deletion_project_id)) && <p>{detail.deletion_project_id
      ? uiText('可在所属项目核对删除')
      : detail.can_request_deletion
        ? projectId || canvasFilesHref
          ? <a target="_blank" rel="noopener noreferrer" href={`/files?file=${encodeURIComponent(fileId)}`}>
            {uiText('可在全局文件管理核对删除')}
          </a>
          : uiText('可在全局文件管理核对删除')
        : uiText('暂不可删除文件')}</p>}
    <FileHistoryImpacts detail={detail} onRecheck={retry} deletion={deletion} />
    <FileAssetLocations detail={detail} />
    <FileCanvasLocations detail={detail} />
    <FilePlanLocations detail={detail} />
    <FileFixedLocations detail={detail} />
    <FileTaskLocations key={fileId} detail={detail} />
    {detail.history_eligibility !== 'extra_confirmation' && deletion()}
    {onRemoved && <FileRemoval key={projectId} file={detail} projectId={projectId} onRemoved={onRemoved} />}
    {allowJoin && <FileJoin file={detail} onJoined={setDetail} />}
  </div>
}
