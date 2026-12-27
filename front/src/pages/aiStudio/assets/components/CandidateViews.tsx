import { useEffect, useRef, useState } from 'react'
import { Alert, Button, type GetRef, Input, Select, Space, Spin } from 'antd'
import { LlmService, type AppearanceCandidateRequest, type ImageGenerationOptionsRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type View = NonNullable<AppearanceCandidateRequest['views']>[number]
export const viewNames: Record<View, string> = {
  UNKNOWN: '角度未定', FRONT: '正面', LEFT: '侧面', TOP: '俯视', BACK: '背面',
}

const supportedViews = Object.keys(viewNames)

// 局改继承原档案照视角，不扩大普通生成的视角选项。
export const portraitViewNames = { ...viewNames, RIGHT: '右侧', THREE_QUARTER: '3/4侧面', DETAIL: '细节' }

/** 选图后按实际生成模式重新核对能力。超限留在表单，由用户决定删哪一项。 */
export function useCandidateViews(referenceCount: number) {
  const t = useUiText()
  const [model, setModel] = useState<ImageGenerationOptionsRead>()
  const [failed, setFailed] = useState(false)
  const [views, setViews] = useState<View[]>(['UNKNOWN'])
  useEffect(() => {
    const request = LlmService.getImageGenerationOptionsApiV1LlmImageGenerationOptionsGet()
    request.then(({ data }) => {
      if (data?.model_id) setModel(data)
      else setFailed(true)
    }).catch(() => { if (!request.isCancelled) setFailed(true) })
    return () => request.cancel()
  }, [])
  const mode = referenceCount ? model?.provider === 'openai' ? 'edit' : 'reference_image' : 'text_to_image'
  const rule = model?.effective_image_modes?.[mode]
  const max = rule?.max_outputs ?? 1
  const obsoleteIndex = views.findIndex(angle => !supportedViews.includes(angle))
  const warning = obsoleteIndex >= 0 ? t('旧视角已不可用，请重新选择。') : failed ? t('无法读取默认图片模型，请检查配置后重新打开。')
    : !model ? '' : !rule?.supported || rule.ratios && !rule.ratios.includes('1:1')
      ? t('当前模型不支持此生成方式或 1:1 比例，请调整参考图或图片模型。')
      : typeof rule.max_reference_images === 'number' && referenceCount > rule.max_reference_images
        ? t('当前模型最多允许 {{max}} 张参考图，请移除多余参考。', { max: rule.max_reference_images })
        : views.length > max ? t('请将候选数量减至 {{max}} 张以内。', { max }) : ''
  return { model, obsoleteIndex, views, setViews, max, warning, valid: !!model && !warning }
}

export function CandidateViews({ plan, prompt, disabled }: {
  plan: ReturnType<typeof useCandidateViews>
  prompt: string
  disabled: boolean
}) {
  const t = useUiText()
  const { model, max, warning, views, setViews, obsoleteIndex } = plan
  const obsoleteView = useRef<GetRef<typeof Select>>(null)
  const warningArea = useRef<HTMLDivElement>(null)
  // 恢复入口会消失，让键盘从首个需重选的视角继续，并让低高度窗口也能看到原因。
  useEffect(() => {
    if (obsoleteIndex < 0 || disabled) return
    obsoleteView.current?.focus()
    warningArea.current?.scrollIntoView({ block: 'center' })
  }, [obsoleteIndex, disabled])
  return <>
    {model && <p>{model.model_name} · {t('目标比例')} 1:1 · {t('{{count}} 次请求，每次一张，最多 {{max}} 张', { count: views.length, max })}</p>}
    {warning ? <div ref={warningArea}><Alert type="warning" message={warning} /></div> : !model && <Spin size="small" />}
    {views.map((angle, index) => <div key={index} className="space-y-2">
      <Space wrap>
        <span>{t('视角')} {index + 1}</span>
        <Select ref={index === obsoleteIndex ? obsoleteView : undefined} aria-label={t('视角') + ' ' + (index + 1)} value={supportedViews.includes(angle) ? angle : undefined} disabled={disabled}
          className="min-w-36" options={Object.entries(viewNames).map(([value, name]) => ({ value, label: t(name) }))}
          onChange={value => setViews(views.map((old, i) => i === index ? value : old))} />
        {views.length > 1 && <Button disabled={disabled} onClick={() => setViews(views.filter((_, i) => i !== index))}>
          {t('移除')}
        </Button>}
      </Space>
      <label>{t('最终提示词')}
        <Input.TextArea aria-label={t('最终提示词')} value={!supportedViews.includes(angle) || angle === 'UNKNOWN' ? prompt : prompt + '\n视角：' + viewNames[angle]}
          readOnly autoSize={{ minRows: 2, maxRows: 6 }} />
      </label>
    </div>)}
    <Button disabled={disabled || !model || !!warning || views.length >= max} onClick={() => setViews([...views, 'UNKNOWN'])}>
      {t('增加一张')}
    </Button>
  </>
}
