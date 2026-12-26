import { useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioGenerationPromptsService, type ActorCreate } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { pickAssetFacts } from './AssetFactsFields'
import type { TrialActor } from './CandidateActor'

/** 旧模板仍由原渲染器解释。只取可编辑的文字，不创建空成员或隐式加入参考图。 */
export function ActorTemplate({ actor, disabled, onUse }: {
  actor: TrialActor
  disabled: boolean
  onUse: (prompt: string) => void
}) {
  const t = useUiText()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState('')
  const read = async () => {
    setLoading(true)
    setError('')
    setPreview('')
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
      if (!data?.execution_prompt || (actor.prompt_template_id && data.template_id !== actor.prompt_template_id)) {
        setError(t('模板已变更，请重新打开演员详情。'))
        return
      }
      setPreview(data.execution_prompt)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setLoading(false) }
  }
  return <>
    <Button disabled={disabled} loading={loading} onClick={read}>{t('取用原模板')}</Button>
    {error && <Alert type="warning" message={error} />}
    {preview && <>
      <p className="break-all whitespace-pre-wrap">{preview}</p>
      <Button disabled={disabled || preview.length > 1000} onClick={() => { onUse(preview); setPreview('') }}>
        {t('用正面预览文字替换外貌模板')}
      </Button>
      {preview.length > 1000 && <p>{t('模板超过 1000 字，请选取需要的文字。')}</p>}
    </>}
  </>
}
