import { useDeliveryRequest } from './useDeliveryRequest'
import { structureGroups } from './structureGroups'
import { DeliveryRecovery } from './DeliveryRecovery'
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
  const deliveryRequest = useDeliveryRequest(plan, editToken)
  const paired = plan.first_delivery
  const existing = (paired ? [paired, ...(plan.additions ?? [])] : []).flatMap(batch =>
    batch.added?.length ? batch.added : [batch])
  const changed = new Set(structureGroups(plan).flatMap(group => group.current.map(shot => shot.id)))
  const paused = selection.filter(row => changed.has(row.shot_id))
  const pending = selection.flatMap(row => {
    if (changed.has(row.shot_id)) return []
    const previous = existing.filter(item => item.shot_id === row.shot_id)
    if (!previous.length) return [row]
    const known = new Set(previous.flatMap(item => 'position_ids' in item ? item.position_ids ?? [] : []))
    const missing = row.position_ids?.filter(id => !known.has(id))
    return missing?.length ? [{ ...row, position_ids: missing }] : []
  })
  const [first, ...additional] = pending
  if (!selection.length) return null

  const submit = async () => {
    setSending(true)
    setError('')
    try {
      const deliver = paired ? StudioChaptersService.addPlanShots : StudioChaptersService.deliverFirstShot
      const selection = { revision: plan.revision, basis_version: plan.basis_version, ...first, additional }
      const { data } = await deliver({
        chapterId: plan.chapter_id, projectId, planId: plan.id,
        requestBody: deliveryRequest(selection),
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
    {paired && <DeliveryRecovery key={paired.canvas_id + existing.length} plan={plan} selection={selection} projectId={projectId} disabled={disabled || sending} />}
    {paired && selection.map(row => {
      const item = existing.find(entry => entry.shot_id === row.shot_id)
      return item && <Button key={item.card_id} onClick={() => open(paired.canvas_id, item.card_id)}>
        {t('打开对应镜头')} · {t('第 {{count}} 镜', { count: (plan.shots ?? []).findIndex(shot => shot.id === row.shot_id) + 1 })}
      </Button>
    })}
    {!paired && <p>{t('首次交付将固定整套剧本。所选镜头加入新画布，原方案可继续编辑。')}</p>}
    {plan.still_positions?.some(row => !row.file_id && !row.source && imagePurpose(row.position.purpose) && pending.some(item => item.shot_id === row.shot_id && item.position_ids?.includes(row.position.position_id))) &&
      <p>{t('未指定来源的图片位置各新增一张生成卡。带入已采用正文，缺正文时留空。交付不会生成图片。')}</p>}
    {[...plan.video_positions ?? [], ...plan.alternatives?.flatMap(alt => alt.positions) ?? []].some(row => pending.some(item => item.shot_id === row.shot_id && item.position_ids?.includes(row.position.position_id))) &&
      <p>{t('每个视频位置将按原模型和时长新增一张生成卡。带入已采用正文，缺正文时留空。交付不会生成视频。')}</p>}
    {!!paused.length && <Alert type="warning" message={t('拆合镜头暂停补交，请查看设计差异。仅加入其余所选镜头。')}
      description={paused.map(row => t('第 {{count}} 镜', { count: (plan.shots ?? []).findIndex(s => s.id === row.shot_id) + 1 })).join('、')} />}
    {error && <Alert type="error" message={error} />}
    {first && <Button type="primary" disabled={disabled} loading={sending} onClick={submit}>{t(paired ? '加入原画布' : '交付并打开新画布')}</Button>}
  </>
}
