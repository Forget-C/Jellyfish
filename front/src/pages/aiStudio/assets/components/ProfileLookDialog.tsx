import { useState } from 'react'
import { Alert, Button, Image, Input, Modal, message } from 'antd'
import { type CharacterLookRead, StudioCharacterLooksService } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { useAppearanceRequest } from './useAppearanceRequest'

/** 明确选择当前演员的具体档案成员，独立确认建套。 */
export function ProfileLookDialog({ characterId, characterName, actorId, actorName, photoId, fileId, onLookCreated, disabled }: {
  onLookCreated?: (look: CharacterLookRead) => void
  characterId: string; characterName: string; actorId: string; actorName: string
  photoId: number; fileId: string; disabled: boolean
}) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const requests = useAppearanceRequest()
  async function save() {
    const input = { name: name.trim(), actor_id: actorId, profile_image_id: photoId, file_id: fileId }
    const request = requests.begin(characterId, input)
    setSaving(true)
    try {
      const { data } = await StudioCharacterLooksService.createProfileLook({
        characterId, requestBody: { ...input, request_id: request.idempotencyKey },
      })
      request.accepted()
      if (data) onLookCreated?.(data)
      setOpen(false)
      setName('')
      message.success(t('已保存定妆照'))
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  return <>
    <Button type="link" size="small" disabled={disabled} onClick={() => { setError(''); setOpen(true) }}>
      {t('用档案照 #{{id}} 建套', { id: photoId })}
    </Button>
    <Modal open={open} title={t('档案照建套')} okText={t('确认建套')} confirmLoading={saving}
      okButtonProps={{ disabled: disabled || !name.trim() }} onOk={save} onCancel={() => { if (!saving) setOpen(false) }}>
      <div className="flex flex-col gap-3">
        <strong className="break-all">{characterName} · {actorName}</strong>
        <Image src={buildFileDownloadUrl(fileId)} alt={actorName} height={160} style={{ objectFit: 'contain' }} />
        <Input aria-label={t('套名')} placeholder={t('请输入套名')} value={name} maxLength={255}
          disabled={saving} onChange={event => setName(event.target.value)} />
        {error && <Alert type="error" message={error} />}
      </div>
    </Modal>
  </>
}
