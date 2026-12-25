import { Alert, Modal, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { StudioEntitiesService, type ActorPhotoRemoval } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { ResourcePicture } from '../resourceImages'

export function matchesPhoto(data: ActorPhotoRemoval | undefined | null, photo: ResourcePicture): data is ActorPhotoRemoval {
  return !!data && data.file_id === photo.file_id && data.view_angle === photo.view_angle
}

export function ActorPhotoRemovalDialog({ entityId, photo, onClose, onRemoved }: {
  entityId: string; photo: ResourcePicture; onClose: () => void; onRemoved: () => void
}) {
  const t = useUiText()
  const [scope, setScope] = useState<ActorPhotoRemoval>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const imageId = photo.id
  useEffect(() => {
    let active = true
    StudioEntitiesService.inspectActorPhotoRemoval({ entityId, imageId }).then(({ data }) => {
      if (!active) return
      if (matchesPhoto(data, photo)) setScope(data)
      else setError(t('档案照已变化，请重新打开'))
    }).catch(reason => { if (active) setError(apiErrorMessage(reason)) })
    return () => { active = false }
  }, [entityId, imageId, photo, t])
  const remove = async () => {
    if (!scope || busy || error || scope.blockers.length) return
    setBusy(true)
    try {
      await StudioEntitiesService.deleteEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdDelete({
        entityType: 'actor', entityId, imageId, review: scope.review,
      })
      onRemoved()
    } catch (reason) {
      setError(apiErrorMessage(reason))
      setBusy(false)
    }
  }
  return <Modal open title={t('移除档案照')} okText={t('确认移除')} cancelText={t('取消')}
    okButtonProps={{ danger: true, disabled: !scope || !!scope.blockers.length || !!error }}
    confirmLoading={busy} onCancel={() => { if (!busy) onClose() }} onOk={remove}>
    {error ? <Alert type="error" message={error} /> : !scope ? <Spin /> : <>
      <p>{t('只移除档案照 #{{id}}，保留原件。', { id: imageId })}</p>
      <RemovalImpact scope={scope} />
    </>}
  </Modal>
}

export function RemovalImpact({ scope }: { scope: ActorPhotoRemoval }) {
  const t = useUiText()
  return <>
      {scope.last && <p>{t('这是最后一张可用档案照，移除后演员将缺图。')}</p>}
      {scope.primary && <p>{scope.next_primary ? t('主图将改为 #{{id}}', { id: scope.next_primary }) : t('移除后无主图')}</p>}
      {scope.view_default && <p>{scope.next_default ? t('视角默认图将改为 #{{id}}', { id: scope.next_default }) : t('移除后此视角无默认图')}</p>}
      {scope.blockers.map(message => <Alert key={message} type="warning" message={message} />)}
  </>
}
