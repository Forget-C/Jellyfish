import { useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioChaptersService, type DeliverySelection, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

/** 只提交预览所见的正式镜头身份，成功后按服务端回执打开画布。 */
export function FirstPlanDelivery({ plan, selection, projectId, editToken, disabled, open }: {
  plan: PlanRead; selection: DeliverySelection[]; projectId: string; editToken: string
  disabled: boolean; open: (id: string) => void
}) {
  const t = useUiText()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [first, ...additional] = selection
  if (plan.first_delivery || !first) return null

  const submit = async () => {
    setSending(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.deliverFirstShot({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { edit_token: editToken, revision: plan.revision, basis_version: plan.basis_version,
          ...first, additional },
      })
      if (!data) throw new Error(t('请重新打开方案核对交付结果'))
      open(data.canvas_id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
      setSending(false)
    }
  }
  return <>
    <p>{t('首次交付将固定整套剧本。所选镜头加入新画布，原方案可继续编辑。')}</p>
    {plan.still_positions?.some(row => selection.some(item => item.shot_id === row.shot_id)) &&
      <p>{t('每个图片位置将新增一张生成卡。正文待补，交付不会生成图片。')}</p>}
    {plan.video_positions?.some(row => selection.some(item => item.shot_id === row.shot_id)) &&
      <p>{t('每个视频位置将按原模型和时长新增一张生成卡。正文待补，交付不会生成视频。')}</p>}
    {error && <Alert type="error" message={error} />}
    <Button type="primary" disabled={disabled} loading={sending} onClick={submit}>{t('交付并打开新画布')}</Button>
  </>
}
