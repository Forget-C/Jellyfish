import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import type { CanvasDocument } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { useId } from 'react'
import { EditorAttribute } from './EditorAttribute'
import { Input } from 'antd'
import type { DescriptionCardData } from './DescriptionCard'
import { CardComposer } from './CardComposer'
import './descriptionCard.css'

/** 四类描述共用名称和正文；类别由卡片类型固定，内部稳定身份不作为编辑字段。 */
export function ObjectDescriptionEditor({ card, disabled, onChange, document, onLocate }: {
  document: CanvasDocument; onLocate: (id: string) => void
  card: DescriptionCardData; disabled?: boolean; onChange: (card: DescriptionCardData) => void
}) {
  const uiText = useUiText()
  const id = useId()
  const basis = document.fixed_source?.shot_basis
  const shots = document.cards?.filter(item => item.type === 'direction.shot' &&
    basis?.[item.id]?.appearances?.some(row => row.card_id === card.id))
  const links = shots?.length ? shots.map(shot =>
    <WorkbenchButton variant="quiet" size="small" key={shot.id} onClick={() => onLocate(shot.id)}>
      {uiText('关联镜头')} · {'name' in shot && shot.name}
    </WorkbenchButton>) : null
  const kind = ({ character: '人物', place: '场所', costume: '服装', prop: '道具' } as Record<string,string>)[(card.type || '').split('.')[1]] || '对象'
  const parameters = <EditorAttribute id={id} label={uiText("名称")} required readOnly={disabled} value={card.name || ''} help={uiText("同类型内唯一")}><Input data-diagnostic-name id={id} aria-describedby={`${id}-hint`} aria-label={uiText("对象名称")} aria-required="true" placeholder={uiText("输入{{kind}}名称", { kind })} maxLength={255} value={card.name || ''} disabled={disabled}
      onChange={event => onChange({ ...card, name: event.target.value, object_id: card.object_id || (event.target.value.trim() ? crypto.randomUUID() : null) })} /></EditorAttribute>
  return <div className="generation-description-editor"><CardComposer associations={links} parametersPosition="top" parameters={parameters}
    status={<span>{disabled && uiText("只读 · ")}{card.text?.length || 0} {uiText("字")}</span>}>
    <textarea className="generation-description-input" aria-label={uiText("对象描述正文")} placeholder={uiText("描述正文")} value={card.text || ''} readOnly={disabled}
      onChange={event => onChange({ ...card, text: event.target.value })} />
  </CardComposer></div>
}
