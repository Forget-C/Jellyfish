import { useUiText } from '../../../uiText'
import type { AcceptanceCriterionCard, ShotDesignCard } from '../../../services/generated'
import { AcceptanceRequirementsEditor } from './AcceptanceRequirementsEditor'
import { useGraphRules } from './CanvasCatalogContext'
import { DesignNameField } from './DesignNameField'
import { DesignPresetEditor } from './DesignPresetEditor'
import { ReferencedDesignFieldEditor } from './DesignReferenceEditor'
import { DesignScopePopover } from './DesignScopePopover'
import { ShotProductions } from './ShotProductions'
import { designFieldEntries } from './designFieldReferences'
import { designSummary } from './designSummary'
import type { CardRendererProps } from './rendererRegistry'
import { applyPreset, designPresets } from './visualPresets'

export function DesignCardEditor({ card: raw, document, onChange, disabled, editorOpen, onUndoDesign, requirementNameValidationRequested }: CardRendererProps) {
  const uiText = useUiText()
  const { cardDefinitions } = useGraphRules()
  const card = raw as AcceptanceCriterionCard | ShotDesignCard
  const shot = card.type === 'direction.shot'
  const fields = Object.fromEntries(designFieldEntries(card))
  const definitions = cardDefinitions[card.type!].fields
  const relations = <>
    <DesignNameField label={uiText(shot ? '镜头名称' : '验收要求名称')} placeholder={shot ? '例如：手部取钥匙特写' : '例如：手部与钥匙清晰可见'}
      value={card.name} disabled={disabled} error={!shot && requirementNameValidationRequested && !card.name?.trim() ? '请先填写验收要求名称' : undefined}
      onChange={name => onChange({ ...card, name })} />
    {shot ? <ShotProductions shot={card} document={document} disabled={disabled} onChange={productions => onChange({ ...card, productions })} />
      : <AcceptanceRequirementsEditor card={card as AcceptanceCriterionCard} document={document} disabled={disabled} onChange={onChange} />}
  </>
  return <DesignPresetEditor scopeTools={<DesignScopePopover card={card} disabled={disabled} onChange={onChange} editorOpen={editorOpen} />}
    fields={fields} labels={Object.fromEntries(definitions.map(field => [field.id, field.label]))} presets={designPresets[card.type!]}
    current={designSummary([], Object.values(fields))} disabled={disabled} editorOpen={editorOpen} onUndo={onUndoDesign} relations={relations}
    onApply={preset => onChange({ ...card, ...applyPreset(fields, preset) })}>
    <div className={shot ? 'design-preset-fields design-preset-fields-compact' : undefined}>
      {definitions.map(({ id, label }) => <ReferencedDesignFieldEditor compact key={id} label={uiText(label)}
        purpose={shot ? 'design' : 'constraint'} value={fields[id]} onChange={value => onChange({ ...card, [id]: value })} />)}
    </div>
  </DesignPresetEditor>
}
