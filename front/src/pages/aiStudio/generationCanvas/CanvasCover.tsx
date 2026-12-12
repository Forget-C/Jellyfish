import { PictureOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { buildFileDownloadUrl } from '../assets/utils'

export function CanvasCover({ fileId }: { fileId?: string | null }) {
  const [failed, setFailed] = useState(false)
  return fileId && !failed
    ? <img alt="" src={buildFileDownloadUrl(fileId)} onError={() => setFailed(true)} />
    : <span className="canvas-list-placeholder"><PictureOutlined /></span>
}
