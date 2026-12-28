import { deliveryItems } from './deliveryItems'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button } from 'antd'
import { ApiError, StudioChaptersService, type DeliveryImageChoice, type FirstDeliveryReceipt, type FirstDeliveryRequest, type PlanRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'

type Selection = Omit<FirstDeliveryRequest, 'request_id' | 'edit_token'>
export type DeliveryPreview = {
  revision: number
  scenes: string[]
  excluded: string[]
  images: Record<string, DeliveryImageChoice[]>
}
type Attempt = { id: string; scenes: string[]; failed?: boolean; preview?: DeliveryPreview }
export type Deliver = (selection: Selection, preview?: DeliveryPreview) => Promise<FirstDeliveryReceipt | undefined>

function read(key: string): Attempt | undefined {
  const raw = localStorage.getItem(key)
  if (!raw) return
  const item = JSON.parse(raw)
  if (typeof item?.id !== 'string' || !Array.isArray(item.scenes) || !item.scenes.every((id: unknown) => typeof id === 'string')) throw new Error()
  if (item.failed !== undefined && item.failed !== true) throw new Error()
  if (item.preview && (!Array.isArray(item.preview.excluded) || !Array.isArray(item.preview.scenes) ||
    !item.preview.images || !Object.values(item.preview.images).every(Array.isArray))) throw new Error()
  return item
}

/** 本机只记原操作号和交付选择，不存编辑凭据。空回执不能解除待核实状态。 */
export function useDeliveryRequest(owner: string | null, plan: PlanRead | undefined, projectId: string, editToken: string,
  record: (receipt: FirstDeliveryReceipt) => void, open: (id: string, card: string, shot: string) => void) {
  const t = useUiText()
  const key = 'delivery:' + owner
  const restore = useCallback(() => {
    try { if (owner) return read(key) }
    catch { /* 无法识别原操作时暂停交付 */ }
    return { id: '', scenes: [] } as Attempt
  }, [key, owner])
  const [attempt, setAttempt] = useState(restore)
  const [receipt, setReceipt] = useState<FirstDeliveryReceipt>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  // 离开方案后迟到的原响应不能清除重开窗口的待核实项或触发导航。
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    const sync = (event: StorageEvent) => {
      if (event.key === key) {
        setAttempt(restore())
        setReceipt(undefined)
        setMessage('')
      }
    }
    window.addEventListener('storage', sync)
    return () => {
      active.current = false
      window.removeEventListener('storage', sync)
    }
  }, [key, restore])
  const clear = (id: string) => {
    if (!active.current || read(key)?.id !== id) return false
    localStorage.removeItem(key)
    setAttempt(undefined)
    setMessage('')
    return true
  }
  const deliver: Deliver = async (selection, preview) => {
    if (!plan || attempt || read(key)) return
    const item = { id: crypto.randomUUID(), preview, scenes: preview?.scenes ?? [...new Set([selection, ...selection.additional ?? []]
      .flatMap(row => [row.scene_id, ...row.other_scene_ids ?? []]))] }
    localStorage.setItem(key, JSON.stringify(item))
    setAttempt(item)
    setReceipt(undefined)
    setBusy(true)
    try {
      const submit = plan.first_delivery ? StudioChaptersService.addPlanShots : StudioChaptersService.deliverFirstShot
      const { data } = await submit({ chapterId: plan.chapter_id, planId: plan.id, projectId,
        requestBody: { ...selection, edit_token: editToken, request_id: item.id } })
      if (data && clear(item.id)) return data
    } catch (error) {
      if (!active.current || read(key)?.id !== item.id) return
      if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status) && error.body?.code === error.status) {
        const failed = { ...item, failed: true }
        localStorage.setItem(key, JSON.stringify(failed))
        setAttempt(failed)
        setMessage(apiErrorMessage(error))
      }
    } finally { setBusy(false) }
  }
  const check = async () => {
    if (!attempt || !plan) return
    setBusy(true)
    try {
      if (attempt.failed) {
        const { data } = await StudioChaptersService.getShootingPlan({ chapterId: plan.chapter_id, planId: plan.id })
        if (!data || data.revision !== plan.revision || data.basis_version !== plan.basis_version ||
          data.first_delivery?.canvas_id !== plan.first_delivery?.canvas_id || data.additions?.length !== plan.additions?.length) {
          setMessage(t('请重新打开方案核对交付结果'))
        } else clear(attempt.id)
        return
      }
      const { data } = await StudioChaptersService.getPlanDeliveryReceipt({
        chapterId: plan.chapter_id, planId: plan.id, projectId, requestId: attempt.id,
      })
      if (!data) setMessage(t('尚未查到交付回执'))
      else if (clear(attempt.id)) {
        record(data)
        setReceipt(data)
      }
    } catch (error) { setMessage(apiErrorMessage(error)) }
    finally { setBusy(false) }
  }
  const notice = attempt ? <Alert type="warning"
    message={t(!attempt.id ? '无法读取本机交付记录' : attempt.failed ? '交付未生效' : '交付结果待核实')}
    description={<>
      {message && <p>{message}</p>}
      {attempt.id && <Button loading={busy} onClick={check}>{t(attempt.failed ? '重新核对交付范围' : '核实原交付')}</Button>}
    </>} /> : receipt && <Alert type="success" message={t('已核实原交付')} description={
      deliveryItems(receipt).map(row => {
        const positions = [...plan?.still_positions ?? [], ...plan?.video_positions ?? [],
          ...plan?.alternatives?.flatMap(group => group.positions) ?? []]
        return <p key={row.card_id}>
          <Button onClick={() => open(receipt.canvas_id, row.card_id, row.shot_id)}>{t('定位已交付镜头')}</Button>
          {' · '}{plan?.shots?.find(shot => shot.id === row.shot_id)?.intent ?? row.shot_id}
          {'position_ids' in row && row.position_ids?.map(id => ' · ' + (positions.find(item =>
            item.shot_id === row.shot_id && item.position.position_id === id)?.position.intent ?? id))}
        </p>
      })
    } />
  const preview = attempt?.preview?.revision === plan?.revision ? attempt?.preview : undefined
  return { deliver, notice, preview, blocked: !!attempt, scenes: attempt?.scenes ?? [] }
}
