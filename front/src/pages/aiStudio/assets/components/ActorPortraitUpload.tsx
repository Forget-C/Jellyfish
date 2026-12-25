import { useState } from 'react'
import { Alert, Button, Image, Modal, Radio, Space, Upload } from 'antd'
import { StudioEntitiesService, StudioFilesService } from '../../../../services/generated'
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
  async function confirm() {
    if (!fileId || busy || disabled) return
    setBusy(true)
    setError('')
    try {
      await StudioEntitiesService.createEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesPost({
        entityType: 'actor', entityId: actorId, requestBody: { file_id: fileId, view_angle: angle },
      })
      setFileId(undefined)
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
    <Modal open={!!fileId || !!error} title={name + ' · ' + t(projectId ? '项目专属' : '资产库')}
      okText={t('确认加入档案')} okButtonProps={{ disabled: disabled || !fileId }} confirmLoading={busy}
      onOk={confirm} onCancel={() => { if (!busy) { setError(''); setFileId(undefined) } }}>
      <Space direction="vertical">
        {fileId && <>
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
