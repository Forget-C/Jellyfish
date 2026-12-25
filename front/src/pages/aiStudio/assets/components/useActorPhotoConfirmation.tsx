import { useRef, useState } from 'react'
import { Alert, Button, Input, Select } from 'antd'
import { StudioEntitiesService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

/** 候选与已有图共用确认内容和建档回执，刷新失败只重试重读。 */
export function useActorPhotoConfirmation({ projectId, fileId, onCreated, onClose }: {
  projectId?: string
  fileId: string
  onCreated: (id: string) => void | Promise<unknown>
  onClose: () => void
}) {
  const t = useUiText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [supplement, setSupplement] = useState('')
  const [angle, setAngle] = useState('UNKNOWN')
  const [created, setCreated] = useState(false)
  const [requestId] = useState(() => crypto.randomUUID())
  const saving = useRef(false)

  const confirm = async () => {
    if (saving.current || !name.trim() || !fileId) return
    saving.current = true
    setBusy(true)
    setError('')
    let saved = created
    try {
      if (!created) {
        await StudioEntitiesService.createImageSourceEntityApiV1StudioEntitiesEntityTypeImageSourcePost({
          entityType: 'actor',
          requestBody: {
            id: requestId, project_id: projectId, name: name.trim(),
            supplementary_info: supplement.trim() || undefined,
            images: [{ file_id: fileId, view_angle: angle }], primary_file_id: fileId,
          },
        })
        saved = true
        setCreated(true)
      }
      await onCreated(requestId)
      onClose()
    } catch (cause) {
      setError((saved ? t('资源已创建，列表刷新失败；重试不会重复创建。') : '') + apiErrorMessage(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const action = <Button aria-label={created ? t('重试刷新') : t('确认创建演员')} type="primary" loading={busy} disabled={!name.trim() || !fileId} onClick={confirm}>
    {created ? t('重试刷新') : t('确认创建演员')}
  </Button>
  const fields = fileId && <>
    {error && <Alert type="error" message={error} />}
    <label>{t('演员姓名')}<Input aria-label={t('演员姓名')} maxLength={255} value={name}
      disabled={busy || created} onChange={event => setName(event.target.value)} /></label>
    <label>{t('外貌补充信息（可选）')}<Input.TextArea aria-label={t('外貌补充信息（可选）')} rows={2}
      maxLength={8000} value={supplement} disabled={busy || created} onChange={event => setSupplement(event.target.value)} /></label>
    <div>{t('档案照视角')}<Select aria-label={t('档案照视角')} value={angle} onChange={setAngle}
      disabled={busy || created} options={[
        { value: 'UNKNOWN', label: t('角度未定') }, { value: 'FRONT', label: t('正面') },
        { value: 'LEFT', label: t('侧面') }, { value: 'TOP', label: t('俯视') }, { value: 'BACK', label: t('背面') },
      ]} /></div>
    <p>{t('这张照片将作为演员主图。指定视角后，也会作为该视角的默认图。')}</p>
  </>
  const clearSelection = () => {
    setError('')
    setAngle('UNKNOWN')
  }
  const dirty = !created && (!!name || !!supplement || angle !== 'UNKNOWN')
  return { action, fields, busy, created, dirty, clearSelection }
}
