import { Button, Input, Space } from 'antd'
import { useUiText } from '../../../../uiText'

export type CandidateCharacter = {
  id?: string
  name?: string
  description: string
  style?: string
  actor?: { name: string; description?: string }
}

export const portraitTemplate = '清晰呈现稳定的五官特征，背景简洁，弱化剧情和特定妆造。'

export type Direction = {
  portrait_template: string
  style: string
  actor_features: string
  performance: string
  suggestion: string
}

/** 用户核对的内容与生成请求使用同一组文字，切换界面语言不改变发给模型的提示词。 */
export function candidatePrompt(appearance: string, direction: Direction) {
  return [
    appearance.trim(),
    direction.actor_features && '演员基础特征：' + direction.actor_features,
    direction.performance && '角色表现要求：' + direction.performance,
    direction.style && '风格：' + direction.style,
    direction.portrait_template,
    direction.suggestion && '本次建议：' + direction.suggestion,
  ].filter(Boolean).join('\n')
}

export function CandidateDirection({ trialActor, character, projectStyle, value, disabled, onChange }: {
  trialActor?: CandidateCharacter['actor']
  character?: CandidateCharacter
  projectStyle?: string
  value: Direction
  disabled: boolean
  onChange: (next: Direction) => void
}) {
  const t = useUiText()
  const actor = trialActor ?? character?.actor
  const field = (key: keyof Direction, label: string, maxLength = 1000) =>
    <label>{label}
      <Input.TextArea aria-label={label} autoSize={{ minRows: 1, maxRows: 4 }} disabled={disabled}
        value={value[key]} maxLength={maxLength}
        onChange={event => onChange({ ...value, [key]: event.target.value })} />
    </label>
  return <>
    {actor?.description && <>
      <div className="break-all">{t('演员基础特征')} · {actor.name} · {actor.description}</div>
      <Button disabled={disabled || actor.description.length > 8000}
        onClick={() => onChange({ ...value, actor_features: actor.description ?? '' })}>{t('取用演员特征')}</Button>
      {field('actor_features', t('演员基础特征'), 8000)}
    </>}
    {field('performance', t('角色表现要求'), 8000)}
    {field('style', t('建议风格'), 200)}
    {character && projectStyle && character.style && projectStyle !== character.style &&
      <Space wrap>
        <Button disabled={disabled} onClick={() => onChange({ ...value, style: character.style! })}>{t('角色风格')} · {character.style}</Button>
        <Button disabled={disabled} onClick={() => onChange({ ...value, style: projectStyle })}>{t('项目风格')} · {projectStyle}</Button>
      </Space>}
    {field('portrait_template', t('外貌模板'))}
    {field('suggestion', t('本次建议'))}
  </>
}
