import { useEffect, useState } from 'react'
import { StudioFilesService } from '../../../services/generated'

/** 只以获准读取的文件状态判断能否复看。读取失败不能推定原件已删除。 */
export function useHistoricalFile(fileId: string) {
  const [status, setStatus] = useState<'pending' | 'deleted' | 'available' | 'unknown'>()
  useEffect(() => {
    let active = true
    StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId }).then(({ data }) => {
      if (active) setStatus(data?.deletion_status ?? (data && !data.deleted ? 'available' : 'unknown'))
    }).catch(() => { if (active) setStatus('unknown') })
    return () => { active = false }
  }, [fileId])
  return status
}
