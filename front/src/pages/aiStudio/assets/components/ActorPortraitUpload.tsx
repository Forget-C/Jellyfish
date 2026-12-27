import { useRef, useState } from 'react'
import { Alert, Button, Image, Modal, Pagination, Radio, Space, Upload } from 'antd'
import { type PaginatedData_FileRead_, StudioProjectsService, StudioEntitiesService, StudioFilesService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'

/** 文件归档和加入演员档案分别确认。取消时保留已经上传的原件。 */
export function ActorPortraitUpload({ actorId, projectId, name, views, disabled, onSaved }: {
  actorId: string; projectId?: string | null; name: string; disabled: boolean
  views: ReadonlyArray<readonly [string, string]>
  onSaved: () => void
}) {
  const t = useUiText()
  const [fileId, setFileId] = useState<string>()
  const [angle, setAngle] = useState('UNKNOWN')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choices, setChoices] = useState<PaginatedData_FileRead_>()
  const [projectName, setProjectName] = useState('')
  const [sourceName, setSourceName] = useState('')
  async function browse(page = 1) {
    setBusy(true)
    setError('')
    setAngle('UNKNOWN')
    try {
      const [files, project] = await Promise.all([
        StudioFilesService.listFilesApiApiV1StudioFilesGet({
          projectId: projectId ?? undefined, sharedOnly: !projectId, fileType: 'image', page, pageSize: 6, isDesc: true,
        }),
        projectId && StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId }),
      ])
      setProjectName(project ? project.data?.name ?? projectId ?? '' : '')
      setChoices(files.data ?? undefined)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  async function upload(file: File) {
    setBusy(true)
    setError('')
    setAngle('UNKNOWN')
    try {
      const { data } = await StudioFilesService.uploadFileApiApiV1StudioFilesUploadPost({
        formData: { file: file as unknown as string, project_id: projectId ?? undefined },
      })
      if (!data || data.type !== 'image') throw new Error(t('请选择图片'))
      setFileId(data.id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const pending = useRef<{ input: string; id: string } | null>(null)
  async function confirm() {
    if (!fileId || busy || disabled) return
    setBusy(true)
    setError('')
    try {
      const input = JSON.stringify([actorId, fileId, angle])
      if (pending.current?.input !== input) pending.current = { input, id: crypto.randomUUID() }
      await StudioEntitiesService.createEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesPost({
        entityType: 'actor', entityId: actorId, requestBody: { request_id: pending.current.id, file_id: fileId, view_angle: angle },
      })
      pending.current = null
      setFileId(undefined)
      setProjectName('')
      setSourceName('')
      onSaved()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  return <>
    <Upload accept="image/*" showUploadList={false} disabled={disabled || busy}
      beforeUpload={file => { void upload(file); return false }}>
      <Button size="small" disabled={disabled} loading={busy && !fileId}>{t('上传档案照')}</Button>
    </Upload>
    <Button size="small" disabled={disabled || busy} onClick={() => void browse()}>{t('从已有文件选择')}</Button>
    <Modal open={!!choices || !!fileId || !!error} title={name + ' · ' + (projectName || t(projectId ? '项目专属' : '资产库'))}
      okText={t('确认加入档案')} okButtonProps={{ disabled: disabled || !fileId }} confirmLoading={busy}
      onOk={confirm} onCancel={() => { if (!busy) { pending.current = null; setError(''); setFileId(undefined); setChoices(undefined); setProjectName(''); setSourceName('') } }}>
      <Space direction="vertical">
        {choices && <>
          <strong>{t('档案照')}</strong>
          {!choices.items.length && <span>{t('暂无可选图片')}</span>}
          {choices.items.map(file => <Space key={file.id}>
            <Image width={64} height={56} style={{ objectFit: 'contain' }} src={file.thumbnail || buildFileDownloadUrl(file.id)} alt={file.name} />
            <Button disabled={busy || disabled} aria-label={t('选择') + ' ' + file.name}
              onClick={() => { setFileId(file.id); setSourceName(file.name); setChoices(undefined) }}>
              {t('选择')}
            </Button>
            <span style={{ overflowWrap: 'anywhere' }}>{file.name}</span>
          </Space>)}
          <Pagination size="small" hideOnSinglePage showSizeChanger={false} disabled={busy}
            current={choices.pagination.page} pageSize={choices.pagination.page_size} total={choices.pagination.total}
            onChange={page => void browse(page)} />
        </>}
        {fileId && <>
          {sourceName && <span>{sourceName}</span>}
          {sourceName && <Alert type="info" message={t('图片可能保留角色造型，请确认适合作为演员档案照。')} />}
          <Image width={144} src={buildFileDownloadUrl(fileId)} alt={name} />
          <span>{t('文件已归档，待确认加入演员档案')}</span>
          <Radio.Group value={angle} onChange={event => setAngle(event.target.value)} disabled={busy}
            options={[{ value: 'UNKNOWN', label: t('角度未定') }, ...views.map(([value, label]) => ({ value, label: t(label) }))]} />
        </>}
        {error && <Alert type="error" message={error} />}
      </Space>
    </Modal>
  </>
}
