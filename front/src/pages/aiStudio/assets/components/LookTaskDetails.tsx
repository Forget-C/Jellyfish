import type { LookTaskBasis } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { angleLabels } from './ResourceReferencePage'
import { LookReferences } from './LookReferences'

const actions = { edit: '局部修改', create: '生成新套', append: '追加图片', remake: '换角重制', trial: '在原套试做' }
const labels: Record<string, string> = {
  style: '风格', visual_style: '视觉风格', edit_instruction: '修改要求', preserve_instruction: '保持内容',
  framing_instruction: '构图', background_instruction: '背景', lighting_instruction: '灯光',
  visible_detail_instruction: '细节强调', negative_prompt: '排除内容', additional_instruction: '本次附加要求',
}

/** 只读取本次任务的私有快照，同一文件承担多种用途时沿用实际提交的图号。 */
export function LookTaskDetails({ basis }: { basis: LookTaskBasis }) {
  const t = useUiText()
  const actor = basis.actual_actor
  return <section className="my-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
    <strong>{[basis.character_name || basis.character_id, basis.look_name || basis.look_id,
      basis.action && t(actions[basis.action]), t(angleLabels[basis.view_angle])].filter(Boolean).join(' · ')}</strong>
    {actor && <p>{t('实际演员 · {{name}}', { name: actor.name })} · {actor.id}</p>}
    <p>{t('图片模型')} · {basis.model_name}{typeof basis.count === 'number' && <> · {basis.count} {t('张')}</>}</p>
    <dl>{Object.entries(basis.instructions).map(([key, text]) => <div key={key}>
      <dt>{t(labels[key] ?? key)}</dt><dd>{text}</dd>
    </div>)}</dl>
    {basis.reference_file_ids.map((id, index) => <div key={id}>
      {t('参考图 {{number}}', { number: index + 1 })}
      <LookReferences value={basis.references.filter(ref => ref.file_id === id)} historicalNames={basis.reference_names} />
    </div>)}
    <h4>{t('最终提示词')}</h4>
    <p>{basis.execution_prompt}</p>
  </section>
}
