import { imagePurpose } from './stillPurpose'
import { useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioChaptersService, type DeliverySelection, type FirstDeliveryReceipt, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

/** 只提交预览所见的正式镜头身份，首交后打开画布，补镜后留在原处并提供定位。 */
export function FirstPlanDelivery({ plan, selection, projectId, editToken, disabled, recordAddition, open }: {
  plan: PlanRead; selection: DeliverySelection[]; projectId: string; editToken: string
  disabled: boolean; open: (id: string, card?: string) => void
  recordAddition: (receipt: FirstDeliveryReceipt) => void
}) {
  const t = useUiText()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const paired = plan.first_delivery
  const existing = (paired ? [paired, ...(plan.additions ?? [])] : []).flatMap(batch =>
    batch.added?.length ? batch.added : [batch])
  const [first, ...additional] = selection.filter(row => !existing.some(item => item.shot_id === row.shot_id))
  if (!selection.length) return null

  const submit = async () => {
    setSending(true)
    setError('')
    try {
      const deliver = paired ? StudioChaptersService.addPlanShots : StudioChaptersService.deliverFirstShot
      const { data } = await deliver({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: { edit_token: editToken, revision: plan.revision, basis_version: plan.basis_version,
          ...first, additional },
      })
      if (!data) throw new Error(t('请重新打开方案核对交付结果'))
      if (paired) recordAddition(data)
      else open(data.canvas_id)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSending(false)
    }
  }
  return <>
    {paired && selection.map(row => {
      const item = existing.find(entry => entry.shot_id === row.shot_id)
      return item && <Button key={item.card_id} onClick={() => open(paired.canvas_id, item.card_id)}>
        {t('打开对应镜头')} · {t('第 {{count}} 镜', { count: (plan.shots ?? []).findIndex(shot => shot.id === row.shot_id) + 1 })}
      </Button>
    })}
    {!paired && <p>{t('首次交付将固定整套剧本。所选镜头加入新画布，原方案可继续编辑。')}</p>}
    {!paired && plan.still_positions?.some(row => !row.file_id && !row.source && imagePurpose(row.position.purpose) && selection.some(item => item.shot_id === row.shot_id)) &&
      <p>{t('未指定来源的图片位置各新增一张生成卡。带入已采用正文，缺正文时留空。交付不会生成图片。')}</p>}
    {!paired && plan.video_positions?.some(row => selection.some(item => item.shot_id === row.shot_id)) &&
      <p>{t('每个视频位置将按原模型和时长新增一张生成卡。带入已采用正文，缺正文时留空。交付不会生成视频。')}</p>}
    {error && <Alert type="error" message={error} />}
    {first && <Button type="primary" disabled={disabled} loading={sending} onClick={submit}>{t(paired ? '加入原画布' : '交付并打开新画布')}</Button>}
  </>
}
