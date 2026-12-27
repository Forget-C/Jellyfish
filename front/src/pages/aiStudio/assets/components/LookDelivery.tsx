import { useState } from 'react'
import { Alert, Button, Image, Modal } from 'antd'
import { StudioCharacterLooksService, type CharacterLookRead, type LookTaskRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { angleLabels } from './ResourceReferencePage'

export function LookDelivery({ task, look, looks, busy, setBusy, onCommitted }: {
  task: LookTaskRead
  looks: CharacterLookRead[]
  look: CharacterLookRead
  busy: boolean
  setBusy: (value: boolean) => void
  onCommitted: (label: string) => void
}) {
  const t = useUiText()
  const [mode, setMode] = useState<'recover' | 'adopt'>()
  const [target, setTarget] = useState('')
  const [requestId, setRequestId] = useState('')
  const adopt = mode === 'adopt'
  const [error, setError] = useState('')
  const fileId = task.archived_file_id
  if (!fileId) return null
  const alternatives = looks.filter(item => item.id !== look.id &&
    !item.images.some(image => image.file_id === fileId) &&
    (item.images.length || !item.derived_from?.remake_actor_id))
  const show = (action: 'recover' | 'adopt') => {
    setMode(action)
    setTarget('')
    setError('')
  }
  const title = t(adopt ? '另行采用' : '补交原套')
  const submit = async () => {
    setBusy(true)
    try {
      const original = { characterId: look.character_id, lookId: look.id, taskId: task.task_id }
      if (adopt) {
        await StudioCharacterLooksService.adoptLookOutput({ ...original,
          requestBody: { file_id: fileId, request_id: requestId, target_look_id: target },
        })
      } else {
        await StudioCharacterLooksService.recoverLookDelivery({ ...original, fileId })
      }
      setMode(undefined)
      onCommitted(title)
    } catch (reason) {
      setError(apiErrorMessage(reason))
    } finally { setBusy(false) }
  }
  return <>
    {task.delivery_status !== 'published' &&
      <Button disabled={busy} size="small" onClick={() => show('recover')}>{t('补交原套')}</Button>}
    {!!alternatives.length &&
      <Button disabled={busy} size="small" onClick={() => show('adopt')}>{t('另行采用')}</Button>}
    <Modal title={title} open={!!mode} onCancel={() => setMode(undefined)} onOk={submit} destroyOnHidden
      okButtonProps={{ disabled: adopt && !alternatives.some(item => item.id === target) }}
      zIndex={1500} okText={t(adopt ? '确认采用' : '确认补交')} confirmLoading={busy} cancelButtonProps={{ disabled: busy }}
      maskClosable={false} keyboard={!busy} closable={!busy}>
      <p>{t(adopt ? '原交付记录不变，不会重新生成。' : '仅补交已归档的原图，不会重新生成。')}</p>
      {adopt && <label>{t('目标套别')}
        <select className="w-full rounded border p-1" value={target} disabled={busy}
          onChange={event => { setTarget(event.target.value); setRequestId(crypto.randomUUID()); setError('') }}>
          <option value="">{t('请选择')}</option>
          {alternatives.map(item => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}
        </select>
      </label>}
      <p className="break-all">{t('原目标')} · {look.name} · {look.id}</p>
      <Image width={120} src={buildFileDownloadUrl(fileId)} alt={look.name} />
      <p className="break-all">{t(angleLabels[task.view_angle])} · {fileId}</p>
      {error && <Alert message={error} type="warning" />}
    </Modal>
  </>
}
