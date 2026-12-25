import { useState } from 'react'
import { Alert, Button } from 'antd'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { readResourceImages } from '../resourceImages'
import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import type { TrialActor } from './CandidateActor'

/** 打开时只读当前演员的正式成员。与详情内未保存的输入和图片编辑相互独立。 */
export function ActorTrialButton({ actor, disabled }: {
  actor: { id: string; name: string; description?: string; project_id?: string | null }
  disabled: boolean
}) {
  const t = useUiText()
  const [trial, setTrial] = useState<TrialActor>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const open = async () => {
    setLoading(true)
    setError('')
    try {
      const photos = (await readResourceImages('actor', actor.id)).filter((item): item is TrialActor['photos'][number] => !!item.file_id)
      setTrial({ id: actor.id, name: actor.name, description: actor.description, photos })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  return <>
    <Button size="small" disabled={disabled} loading={loading} onClick={open}>{t('试验外貌')}</Button>
    {error && <Alert type="error" message={error} />}
    {trial && <AppearanceCandidateDrawer projectId={actor.project_id ?? undefined} actor={trial}
      onClose={() => setTrial(undefined)} onCreated={() => setTrial(undefined)} />}
  </>
}
