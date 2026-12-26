import { useRef } from 'react'
import { useUiText } from '../../../../uiText'

/** 中断或服务端异常时，不能从客户端错误推断业务写入未发生。 */
export function receiptUncertain(cause: unknown) {
  const status = (cause as { status?: number })?.status
  return !status || status === 408 || status >= 500
}

/** 未知受理结果只在本窗口保留请求身份。收到任务编号后，相同输入也可以主动再生。 */
export function useAppearanceRequest() {
  const pending = useRef(new Map<string, string>())
  const t = useUiText()
  const missing = t('未收到提交回执。可保持本次内容再次提交以找回原任务，或先查看任务历史。')
  return {
    missing,
    uncertain: receiptUncertain,
    begin(...inputs: unknown[]) {
      const key = JSON.stringify(inputs)
      const idempotencyKey = pending.current.get(key) ?? crypto.randomUUID()
      pending.current.set(key, idempotencyKey)
      return { idempotencyKey, accepted: () => pending.current.delete(key) }
    },
  }
}
