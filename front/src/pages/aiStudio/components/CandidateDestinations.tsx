import { useEffect, useState, type ReactNode } from 'react'
import { StudioFilesService, type FileAssetLocation } from '../../../services/generated'
import { useUiText } from '../../../uiText'

/** 仅展示当前可见的正式档案照成员，长期参考和任务使用不算采用。 */
export function CandidateDestinations({ fileId, children }: { fileId: string; children?: (adopted: boolean) => ReactNode }) {
  const t = useUiText()
  const [members, setMembers] = useState<FileAssetLocation[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const request = StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId })
    request.then(({ data }) => {
      if (!request.isCancelled) setMembers(data?.asset_locations?.filter(row => row.kind === 'actor' && typeof row.image_id === 'number') ?? [])
    }).catch(() => { if (!request.isCancelled) setFailed(true) })
    return () => request.cancel()
  }, [fileId])
  if (failed) return <p>{t('暂时无法核对采用去处')}</p>
  if (!members) return null
  return <>
    {members.length ? members.map(row => <p key={row.image_id}>{t('已采用至演员「{{name}}」', { name: row.asset_name })}</p>)
      : <p>{t('已归档，待采用')}</p>}
    {children?.(members.length > 0)}
  </>
}
