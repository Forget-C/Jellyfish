import { useEffect, useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioGenerationPromptsService, type ActorCreate, type RenderedPromptSnapshot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { pickAssetFacts } from './AssetFactsFields'
import type { TrialActor } from './CandidateActor'

/** 旧模板仍由原渲染器解释。只取可编辑的文字，不创建空成员或隐式加入参考图。 */
export function ActorTemplate({ actor, disabled, onPending, onUse }: {
  actor: TrialActor
  disabled: boolean
  onPending: (value: boolean) => void
  onUse: (prompt: string) => void
}) {
  const t = useUiText()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<RenderedPromptSnapshot>()
  useEffect(() => () => onPending(false), [onPending])
  const cancel = () => {
    setPreview(undefined)
    setError('')
    onPending(false)
  }
  // 取用前重新核对模板版本和渲染结果，避免用已变更的默认模板替换草稿。
  const read = async (expected?: RenderedPromptSnapshot) => {
    onPending(true)
    setLoading(true)
    setError('')
    setPreview(undefined)
    try {
      const { data } = await StudioGenerationPromptsService.renderDraftAssetImagePromptApiV1StudioGenerationPromptsAssetsDraftRenderPost({
        requestBody: {
          asset_type: 'actor', view_angle: 'FRONT', references: [],
          resource: {
            id: actor.id, name: actor.name, project_id: actor.project_id,
            ...pickAssetFacts('actor', actor), supplementary_info: actor.supplementary_info,
            // 生成客户端会折叠中文枚举，沿用档案已保存的风格值。
            visual_style: (actor.visual_style ?? undefined) as ActorCreate['visual_style'],
            style: (actor.style ?? undefined) as ActorCreate['style'],
          },
        },
      })
      if (!data?.execution_prompt || (actor.prompt_template_id && data.template_id !== actor.prompt_template_id)
        || (expected && (data.template_id !== expected.template_id || data.template_version !== expected.template_version
          || data.execution_prompt !== expected.execution_prompt))) {
        setError(t('模板已变更，请重新打开演员详情。'))
        return
      }
      if (expected) {
        onUse(data.execution_prompt)
        cancel()
      } else setPreview(data)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  return <>
    <Button aria-label={t('取用原模板')} disabled={disabled || loading} loading={loading} onClick={() => read()}>{t('取用原模板')}</Button>
    {(error || preview) && <Button disabled={disabled} onClick={cancel}>{t('取消取用')}</Button>}
    {error && <Alert type="warning" message={error} />}
    {preview && <>
      <p className="break-all whitespace-pre-wrap">{preview.execution_prompt}</p>
      <Button disabled={disabled || preview.execution_prompt.length > 1000} onClick={() => read(preview)}>
        {t('用正面预览文字替换外貌模板')}
      </Button>
      {preview.execution_prompt.length > 1000 && <p>{t('模板超过 1000 字，请选取需要的文字。')}</p>}
    </>}
  </>
}
