import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Alert, Button, Space } from 'antd'
import { LlmService } from '../../../services/generated'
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
  const history = await LlmService.getModelCapabilityVerificationsApiV1LlmModelsModelIdCapabilityVerificationsGet({ modelId })
  const check = history.data?.find(item => item.current && item.capability === 'tool_calling'
    && ['verified', 'tool_not_called', 'tool_result_not_used'].includes(item.reason))
  return check?.outcome === 'failed' ? '当前接入未通过工具调用和工具结果回传验证' : ''
}

export function StoryboardToolAdmission({ children }: { children: ReactNode }) {
  const uiText = useUiText()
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
  return <Blocked.Provider value={reason !== ''}>
    {reason && <Alert type="warning" message={uiText(reason)} action={<Space>
      <Button onClick={() => setReload(value => value + 1)}>{uiText("重试")}</Button>
      <Button href="/models" target="_blank" rel="noopener noreferrer">{uiText("模型管理")}</Button>
    </Space>} />}
    {children}
  </Blocked.Provider>
}
