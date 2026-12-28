import { useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioChaptersService, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { pendingScriptTargets } from './scriptItems'

/** 只提交预览所见的正式镜头身份，成功后按服务端回执打开画布。 */
export function FirstPlanDelivery({ plan, delivery, projectId, editToken, disabled, open }: {
  plan: PlanRead; delivery: string[]; projectId: string; editToken: string
  disabled: boolean; open: (id: string) => void
}) {
  const t = useUiText()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const shot = plan.shots?.[0]
  if (plan.first_delivery || plan.structured_script.scenes.length !== 1 || delivery.length !== 1 ||
    plan.shots?.length !== 1 || !shot || shot.staging || plan.shot_issues?.length ||
    plan.still_positions?.length || plan.video_positions?.length || plan.alternatives?.length ||
    pendingScriptTargets(plan.structured_script)?.size) return null

  const submit = async () => {
    setSending(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.deliverFirstShot({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { edit_token: editToken, revision: plan.revision, basis_version: plan.basis_version,
          scene_id: delivery[0], shot_id: shot.id },
      })
      if (!data) throw new Error(t('请重新打开方案核对交付结果'))
      open(data.canvas_id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
      setSending(false)
    }
  }
  return <>
    <p>{t('首次交付将固定整套剧本。文字镜头加入新画布，原方案可继续编辑。')}</p>
    {error && <Alert type="error" message={error} />}
    <Button type="primary" disabled={disabled} loading={sending} onClick={submit}>{t('交付并打开新画布')}</Button>
  </>
}
