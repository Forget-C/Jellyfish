import { useRef } from 'react'
import type { FirstDeliveryRequest, PlanRead } from '../../../../services/generated'

/** 同一窗口重试复用操作号。编辑权续期不改变交付内容，范围或版本变化需另行确认。 */
export function useDeliveryRequest(plan: PlanRead, editToken: string) {
  const operation = useRef<{ key: string; id: string } | null>(null)
  return (selection: Omit<FirstDeliveryRequest, 'request_id' | 'edit_token'>): FirstDeliveryRequest => {
    const key = JSON.stringify([plan.chapter_id, plan.id, plan.first_delivery?.canvas_id, selection])
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() }
    return { ...selection, edit_token: editToken, request_id: operation.current.id }
  }
}
