import { useState } from 'react'
import { Alert, Button, Image, Input, Modal, Radio, message } from 'antd'
import { type LookImageRead, StudioCharacterLooksService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { useAppearanceRequest } from './useAppearanceRequest'
import { DefaultActor } from './DefaultActor'
import { angleLabels } from './ResourceReferencePage'

/** 原图上的实际演员仅用于核对来源，档案目标须独立指定。 */
export function LookProfileDialog({ projectId, characterId, characterName, lookName, image, disabled, onReference }: {
  onReference: () => void
  projectId: string; characterId: string; characterName?: string; lookName: string; image: LookImageRead; disabled: boolean
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [append, setAppend] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const requests = useAppearanceRequest()
  async function save() {
    const input = { image_id: image.id, file_id: image.file_id, view_angle: image.view_angle,
      actor_id: image.actual_actor?.id, ...append ? { target_actor_id: target } : { name: name.trim() } }
    const request = requests.begin(characterId, image.look_id, input)
    setSaving(true)
    try {
      await StudioCharacterLooksService.adoptLookProfile({
        characterId, lookId: image.look_id, requestBody: { ...input, request_id: request.idempotencyKey },
      })
      request.accepted()
      setOpen(false)
      setName('')
      setTarget(null)
      message.success(t('已保存演员档案照'))
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  return <>
    <Button disabled={disabled} onClick={() => { setError(''); setOpen(true) }}>{t('用于演员档案')}</Button>
    <Modal open={open} centered title={t('用于演员档案')} confirmLoading={saving}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      okText={t(append ? '确认补入档案' : '确认新建项目演员')}
      okButtonProps={{ disabled: disabled || !(append ? target : name.trim()) }} onOk={save} onCancel={() => { if (!saving) setOpen(false) }}>
      <div className="flex flex-col gap-3">
        <strong className="break-all">{characterName} · {lookName} · {t(angleLabels[image.view_angle])}</strong>
        <Image src={buildFileDownloadUrl(image.file_id)} alt={lookName} height={128} style={{ objectFit: 'contain' }} />
        {image.actual_actor ? t('实际演员 · {{name}}', { name: image.actual_actor.name }) : t('实际演员未记录')}
        <Alert type="warning" message={t('图片可能保留妆造。只采用这张图，不改变原套和选角。')} />
        <Button disabled={saving || disabled} onClick={() => { setOpen(false); onReference() }}>{t('仅作再生成参考')}</Button>
        <Radio.Group value={append} disabled={saving} onChange={e => setAppend(e.target.value)}>
          <Radio value={false}>{t('新建项目演员')}</Radio>
          <Radio value={true}>{t('补入已有演员档案')}</Radio>
        </Radio.Group>
        {append ? <DefaultActor batch projectId={projectId} actorId={target} disabled={saving} onSaved={setTarget} /> :
          <Input aria-label={t('新演员名称')} placeholder={t('新演员名称')} value={name} maxLength={64}
            disabled={saving} onChange={event => setName(event.target.value)} />}
        {error && <Alert type="error" message={error} />}
      </div>
    </Modal>
  </>
}
