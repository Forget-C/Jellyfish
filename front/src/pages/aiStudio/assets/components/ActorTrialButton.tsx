import { useState } from 'react'
import { Alert, Button } from 'antd'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { readResourceImages } from '../resourceImages'
import { AppearanceCandidateDrawer } from './AppearanceCandidateDrawer'
import type { TrialActor } from './CandidateActor'

/** 打开时只读当前演员的正式成员。与详情内未保存的输入和图片编辑相互独立。 */
export function ActorTrialButton({ actor, disabled, onRefresh }: {
  actor: { id: string; name: string; description?: string; project_id?: string | null }
  disabled: boolean
  onRefresh: () => void
}) {
  const t = useUiText()
  const [trial, setTrial] = useState<TrialActor & { portrait: boolean }>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const open = async (portrait: boolean) => {
    setLoading(true)
    setError('')
    try {
      const photos = (await readResourceImages('actor', actor.id)).filter((item): item is TrialActor['photos'][number] => !!item.file_id)
      setTrial({ portrait, id: actor.id, name: actor.name, description: actor.description, photos })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  return <>
    <Button size="small" disabled={disabled} loading={loading} onClick={() => open(false)}>{t('试验外貌')}</Button>
    <Button size="small" disabled={disabled} loading={loading} onClick={() => open(true)}>{t('直接补图')}</Button>
    {error && <Alert type="error" message={error} />}
    {trial && <AppearanceCandidateDrawer projectId={actor.project_id ?? undefined} actor={trial} portrait={trial.portrait}
      onClose={() => { setTrial(undefined); if (trial.portrait) onRefresh() }} onCreated={() => setTrial(undefined)} />}
  </>
}
