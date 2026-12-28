import { Alert, Button, Image, Input, Modal, Radio, Space } from 'antd'
import { useState } from 'react'
import { StudioCharacterLooksService, type CharacterLookRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { CandidateActorPicker, type AppendTarget } from '../../assets/components/CandidateActorPicker'
import { FileLibraryImagePicker } from '../../assets/components/FileLibraryImagePicker'
import { useAppearanceRequest } from '../../assets/components/useAppearanceRequest'
import { buildFileDownloadUrl } from '../../assets/utils'

type Source = { kind: 'profile'; actor?: AppendTarget; photoId?: number }
  | { kind: 'file'; file?: { id: string; name: string; uploadId: string } }

/** 只建立一张独立成员，出镜引用由外层另行确认。 */
export function SceneExistingLook({ projectId, characterId, characterName, disabled, onSaved }: {
  projectId: string; characterId: string; characterName: string; disabled: boolean
  onSaved: (look: CharacterLookRead) => void
}) {
  const t = useUiText()
  const [source, setSource] = useState<Source>()
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const requests = useAppearanceRequest()
  const actor = source?.kind === 'profile' ? source.actor : undefined
  const photos = actor?.photos.filter(row => row.file_id) ?? []
  const photo = source?.kind === 'profile' ? photos.find(row => row.id === source.photoId) : undefined
  const file = source?.kind === 'file' ? source.file : undefined
  const busy = disabled || saving
  const close = () => { setSource(undefined); setName(''); setError('') }
  const save = async () => {
    if (busy || !name.trim()) return
    const common = { name: name.trim() }
    const input = photo?.file_id && actor
      ? { ...common, explicit_actor: true, actor_id: actor.id, profile_image_id: photo.id, file_id: photo.file_id }
      : file && { ...common, images: [{ upload_id: file.uploadId, file_id: file.id, view_angle: 'UNKNOWN' as const }] }
    if (!input) return
    const request = requests.begin(characterId, input)
    const request_id = request.idempotencyKey
    setSaving(true)
    setError('')
    try {
      const { data } = 'images' in input
        ? await StudioCharacterLooksService.confirmCharacterLookUploads({ characterId, requestBody: { ...input, request_id } })
        : await StudioCharacterLooksService.createProfileLook({ characterId, requestBody: { ...input, request_id } })
      if (!data) throw new Error(t('结果不明，请用原请求重试'))
      request.accepted()
      onSaved(data)
      close()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  const profileTitle = t('档案照建套')
  const fileTitle = t('用项目文件建套')
  return <>
    <Button disabled={busy} onClick={() => setSource({ kind: 'profile' })}>{profileTitle}</Button>
    <Button disabled={busy} onClick={() => setSource({ kind: 'file' })}>{fileTitle}</Button>
    <Modal open={!!source} centered destroyOnHidden title={source?.kind === 'profile' ? profileTitle : fileTitle}
      styles={{ body: { maxHeight: '60dvh', overflowY: 'auto' } }}
      okText={t('确认建套')} confirmLoading={saving} onOk={save} onCancel={() => { if (!saving) close() }}
      okButtonProps={{ disabled: disabled || !name.trim() || !(photo || file) }}>
      <div className="flex flex-col gap-3">
        <strong className="break-all">{characterName}</strong>
        <label>{t('套名')}<Input maxLength={255} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
        {source?.kind === 'profile' && <>
          <CandidateActorPicker projectId={projectId} disabled={busy} selectOnly value={actor}
            onChange={next => setSource({ kind: 'profile', actor: next })} />
          {actor && !photos.length && <p>{t('暂无档案照')}</p>}
          <Radio.Group disabled={busy} value={source.photoId} onChange={e => setSource({ ...source, photoId: e.target.value })}>
            <Space wrap>{photos.map(row => <Space direction="vertical" key={row.id}>
              <Image width={112} src={buildFileDownloadUrl(row.file_id)} alt={t('档案照 #{{id}}', { id: row.id })} />
              <Radio value={row.id}>{t('档案照 #{{id}}', { id: row.id })}{row.is_primary && ' · ' + t('主图')}</Radio>
            </Space>)}</Space>
          </Radio.Group>
        </>}
        {source?.kind === 'file' && (file ? <Space wrap>
          <Image width={112} alt={file.name} src={buildFileDownloadUrl(file.id)} />
          <span className="break-all">{file.name}</span>
          <Button disabled={busy} onClick={() => setSource({ kind: 'file' })}>{t('重新选图')}</Button>
        </Space> : <FileLibraryImagePicker projectId={projectId} currentScopeOnly disabled={busy}
          onSelect={(id, name) => setSource({ kind: 'file', file: { id, name, uploadId: crypto.randomUUID() } })} />)}
        {error && <Alert type="error" message={error} />}
      </div>
    </Modal>
  </>
}
