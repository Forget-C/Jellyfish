import { Alert, Button, Input, Modal, Space } from 'antd'
import { useState } from 'react'
import { StudioCharacterLooksService, type CharacterLookRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { views } from '../../assets/components/AssetDetailPanels'
import { LookUploadForm } from '../../assets/components/LookUploadForm'

/** 独立保存项目套别，不改变当前出镜的勾选和用途。 */
export function SceneLookEditor({ characterId, disabled, onSaved }: {
  characterId: string
  disabled: boolean
  onSaved: (look: CharacterLookRead) => void
}) {
  const t = useUiText()
  const [draft, setDraft] = useState<{ name: string; request_id: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const prepare = async () => {
    if (!draft?.name.trim() || busy || disabled) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioCharacterLooksService.prepareCharacterLook({
        characterId, requestBody: { ...draft, name: draft.name.trim() },
      })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      setDraft(undefined)
      onSaved(data)
    } catch (e) {
      setError(apiErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  if (!draft) return <Button disabled={disabled} onClick={() => {
    setError('')
    setDraft({ name: '', request_id: crypto.randomUUID() })
  }}>{t('新建定妆照')}</Button>
  return <Space wrap>
    <label>{t('套名')}<Input maxLength={255} disabled={disabled || busy} value={draft.name}
      onChange={e => setDraft({ name: e.target.value, request_id: crypto.randomUUID() })} /></label>
    <Button disabled={busy} onClick={() => setDraft(undefined)}>{t('取消新建')}</Button>
    <Button disabled={disabled || !draft.name.trim()} loading={busy} onClick={prepare}>{t('保存待制作套')}</Button>
    {error && <Alert type="error" message={error} />}
  </Space>
}

export function SceneLookUpload({ look, disabled, onSaved }: {
  look: CharacterLookRead
  disabled: boolean
  onSaved: (look: CharacterLookRead) => void
}) {
  const t = useUiText()
  const [formId, setFormId] = useState<string>()
  const [saving, setSaving] = useState(false)
  const title = t(look.images.length ? '追加图片' : '上传首图')
  const close = () => { if (!saving) setFormId(undefined) }
  return <>
    <Button disabled={disabled} onClick={() => setFormId(crypto.randomUUID())}>{title}</Button>
    <Modal open={!!formId} centered title={title} onCancel={close} destroyOnHidden
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      footer={<Space wrap>
        <Button disabled={saving} onClick={close}>{t('取消追加')}</Button>
        <Button type="primary" loading={saving} disabled={disabled} htmlType="submit" form={formId}>{t('保存定妆照')}</Button>
      </Space>}>
      {formId && <LookUploadForm characterId={look.character_id} views={views} target={look}
        formId={formId} saving={saving || disabled} setSaving={setSaving} saveRef={null} onDirty={() => {}}
        onSaved={data => {
          onSaved(data)
          setFormId(undefined)
        }} />}
    </Modal>
  </>
}
