import { useState } from 'react'
import { Alert, Button } from 'antd'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import type { PortraitEditSource } from '../../../../services/generated'
import { readResourceImages, type ResourcePicture } from '../resourceImages'
import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import type { TrialActor } from './CandidateActor'
import type { Resource } from './ResourceEditorDrawer'

/** 快捷生成默认仅试验。只有明确补图或选定成员局改才回到该演员。 */
export function useActorTrial(actor: Resource | undefined, disabled: boolean, onRefresh: () => void) {
  const t = useUiText()
  const [trial, setTrial] = useState<TrialActor & { portrait: boolean; edit?: PortraitEditSource }>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const open = async (portrait: boolean, image?: ResourcePicture) => {
    if (!actor || disabled || loading) return
    setLoading(true)
    setError('')
    try {
      const photos = (await readResourceImages('actor', actor.id)).filter((item): item is TrialActor['photos'][number] => !!item.file_id)
      const source = image && photos.find(item => item.id === image.id && item.file_id === image.file_id && item.view_angle === image.view_angle)
      if (image && !source?.view_angle) {
        setError(t('档案照不可用，请重新选择图片'))
        return
      }
      const edit = source?.view_angle ? { image_id: source.id, file_id: source.file_id, view_angle: source.view_angle } : undefined
      setTrial({ ...actor, portrait, photos, edit })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  return {
    generate: () => void open(false),
    edit: (image: ResourcePicture) => void open(true, image),
    actions: actor && <>
      <Button size="small" disabled={disabled} loading={loading} onClick={() => open(false)}>{t('试验外貌')}</Button>
      <Button size="small" disabled={disabled} loading={loading} onClick={() => open(true)}>{t('直接补图')}</Button>
      {error && <Alert type="error" message={error} />}
      {trial && trial.id === actor.id && <AppearanceCandidateDrawer projectId={actor.project_id ?? undefined}
        actor={trial} portrait={trial.portrait} initialEdit={trial.edit}
        onClose={() => { setTrial(undefined); if (trial.portrait) onRefresh() }} onCreated={() => setTrial(undefined)} />}
    </>,
  }
}
