import { useDialogTrigger } from '../../hooks/useDialogTrigger'
import { useEffect, useState } from 'react'
import { Button, Image, Modal, Space } from 'antd'
import { ApiError } from '../../../../services/generated'
import { StudioEntitiesApi } from '../../../../services/studioEntities'
import { useUiText } from '../../../../uiText'
import { readResourceImages, type ResourcePicture } from '../resourceImages'
import { buildFileDownloadUrl, resolveAssetUrl } from '../utils'
import { resourceAssetUrl, type ResourceKind } from './ResourceEditorDrawer'

type Details = {
  projectId?: string
  name: string
  thumbnail?: string
  description?: string
  supplementary_info?: string
  pictures?: ResourcePicture[]
}

/** 进入和返回时按原编号重新核权，资料变更只刷新展示，不修改草稿中的选图。 */
export function ResourceDetails({ kind, id, label, historicalName, performer }: {
  kind: ResourceKind; id: string; label: string; historicalName?: string; performer?: string
}) {
  const t = useUiText()
  const [details, setDetails] = useState<Details>()
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const trigger = useDialogTrigger(open)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const { data } = await StudioEntitiesApi.get(kind, id)
      if (!active) return
      if (data?.id !== id || !data.name) {
        setError('来源已不可用，请重新选择')
        setDetails(undefined)
        return
      }
      const pictures = open ? await readResourceImages(kind, id) : undefined
      if (active) {
        setDetails({ projectId: data.project_id, name: data.name, thumbnail: data.thumbnail, description: data.description,
          supplementary_info: data.supplementary_info, pictures })
        setError('')
      }
    }
    void load().catch(reason => {
      if (!active) return
      setDetails(undefined)
      const status = reason instanceof ApiError ? reason.status : undefined
      setError(status === 404 ? '来源已不可用，请重新选择' :
        status === 401 || status === 403 ? '无权查看资料，请联系管理员' : '暂时无法核对资料，请重新打开')
    })
    return () => { active = false }
  }, [kind, id, open, revision])
  if (error) return <span>{t(error)} <Button autoInsertSpace={false} size="small" onClick={() => {
    setOpen(false)
    setRevision(value => value + 1)
  }}>{t('重试')}</Button></span>
  if (!details) return null
  const close = () => {
    setDetails({ ...details, pictures: undefined })
    setOpen(false)
  }
  return <>
    <Button ref={trigger} type="link" className="h-auto max-w-full whitespace-normal break-all p-0"
      aria-label={t('查看资料 · {{name}}', { name: details.name })}
      loading={open && !details.pictures} onClick={() => setOpen(true)}>
      {details.thumbnail && <img width={28} height={28} className="rounded-full object-cover"
        src={resolveAssetUrl(details.thumbnail)} alt="" />}
      {performer ? t('实际演员 · {{name}}', { name: performer }) : label + ' · ' + details.name}
    </Button>
    {performer && performer !== details.name && <div>{t('当前名称')} · {details.name}</div>}
    {historicalName && <div>{t('提交时')} · {historicalName}</div>}
    {open && details.pictures && <Modal open centered title={details.name} onCancel={close}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      footer={<Space wrap>
        <Button target="_blank" rel="noreferrer" href={details.projectId
          ? `/projects/${encodeURIComponent(details.projectId)}/${kind === 'character' ? 'roles' : kind + 's'}/${encodeURIComponent(id)}/edit`
          : resourceAssetUrl(kind, id)}>{t('查看完整详情')}</Button>
        <Button onClick={close}>{t('返回编辑')}</Button>
      </Space>}>
      {details.description && <p className="whitespace-pre-wrap break-all">{details.description}</p>}
      {details.supplementary_info && <p className="whitespace-pre-wrap break-all">{details.supplementary_info}</p>}
      <Image.PreviewGroup><Space wrap>
        {details.pictures.map(row => row.file_id && <div key={row.id}>
          <Image width={96} alt={details.name} src={buildFileDownloadUrl(row.file_id)} />
          {row.is_primary && <div>{t('主图')}</div>}
        </div>)}
      </Space></Image.PreviewGroup>
    </Modal>}
  </>
}
