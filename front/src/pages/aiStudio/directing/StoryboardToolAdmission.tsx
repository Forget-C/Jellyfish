import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, Modal, Popover, Space } from 'antd'
import { ApiError, LlmService } from '../../../services/generated'
import { useUiText } from '../../../uiText'

const Blocked = createContext(true)
export const useStoryboardToolsBlocked = () => useContext(Blocked)

/** 仅读取当前接入的声明和验证历史，临时失败不覆盖明确的验证结果。 */
async function admissionReason() {
  const modelId = (await LlmService.getModelSettingsApiV1LlmModelSettingsGet()).data?.default_text_model_id
  if (!modelId) return '请设置默认文本模型'
  const model = (await LlmService.getModelApiV1LlmModelsModelIdGet({ modelId })).data
  const features = model?.effective_capabilities
  if (!features?.text_inputs || !features.text_outputs || !features.tool_calling || !features.tool_results)
    return '默认文本模型需支持文本输入输出、工具调用和工具结果回传'
  const history = await LlmService.getModelCapabilityVerificationsApiV1LlmModelsModelIdCapabilityVerificationsGet({ modelId, currentToolOnly: true })
  const check = history.data?.[0]
  return check?.outcome === 'failed' ? '当前接入未通过工具调用和工具结果回传验证' : ''
}

// 服务端只接受对应执行依据的确认。弹窗期间设置再次变化时，不自动批准新配置。
export function useModelConfirmation() {
  const uiText = useUiText()
  return async <T,>(submit: (confirmation?: string) => Promise<T>) => {
    try { return await submit() }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409 || error.body?.data?.code !== 'CONFIRM_STORYBOARD_MODEL') throw error
      const { previous, next, provider, confirmation } = error.body.data.target
      const confirmed = await new Promise<boolean>(resolve => Modal.confirm({
        zIndex: 2200, title: uiText("更换文本模型"),
        content: uiText("原任务使用 {{previous}}。改用 {{provider}} 的 {{next}} 继续处理并可能产生新费用？", { previous, next, provider }),
        okText: uiText("确认更换模型"), cancelText: uiText("取消"),
        onOk: () => resolve(true), onCancel: () => resolve(false),
      }))
      if (confirmed) return submit(confirmation)
      return undefined
    }
  }
}

export function useToolAdmission() {
  const [reason, setReason] = useState<string>()
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    const refresh = () => setReload(value => value + 1)
    void admissionReason().catch(() => '默认文本模型能力读取失败').then(value => {
      if (active) setReason(value)
    })
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [reload])
  return { reason, retry: () => setReload(value => value + 1) }
}

export function StoryboardToolAdmission({ children, statusArea }: { children: ReactNode; statusArea: HTMLSpanElement | null }) {
  const uiText = useUiText()
  const { reason, retry } = useToolAdmission()
  const label = reason === '默认文本模型需支持文本输入输出、工具调用和工具结果回传'
    ? uiText("需工具结果回传") : reason === '当前接入未通过工具调用和工具结果回传验证'
      ? uiText("未通过工具调用验证") : uiText("模型不可用")
  return <Blocked.Provider value={reason !== ''}>
    {statusArea && reason && createPortal(<Popover trigger="click" placement="bottomRight" content={
      <div className="storyboard-status-details">
        <p>{uiText(reason)}</p>
        <Space wrap>
          <Button aria-label={uiText("重试")} onClick={retry}>{uiText("重试")}</Button>
          <Button href="/models" target="_blank" rel="noopener noreferrer">{uiText("模型管理")}</Button>
        </Space>
      </div>
    }>
      <Button type="link">{label}</Button>
    </Popover>, statusArea)}
    {children}
  </Blocked.Provider>
}
