import { useRef, useState } from 'react'
import type { CanvasResolvedOutput, ImageModelCard, InputBinding, TextModelCard } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import type { AssociationEntry } from './CanvasAssociations'
import { InputBindingReferences } from './InputBindingReferences'
import { MaterialCandidateDetails, materialCandidateOutputLabel } from './MaterialCandidateDetails'
import { materialCandidateSourceIssue } from './associationSources'
import { bindingReferences } from './inputBindings'
import { sourceKey } from './promptRules'

/** 文本和图片模型的直接素材采用沿用模型卡的绑定及正文引用规则。 */
export function ModelMaterialCandidateDetails({ entry, card, loading, readOnly, getLabel, adoptionIssue, referenceIssue, onAdopt, onRemove, onReference, onLocateSource, onLocateReference }: {
  entry: AssociationEntry
  card: TextModelCard | ImageModelCard
  loading?: boolean
  readOnly?: boolean
  getLabel: (output: CanvasResolvedOutput) => string
  adoptionIssue: (output: CanvasResolvedOutput) => string | undefined
  referenceIssue: (output: CanvasResolvedOutput) => string | undefined
  onAdopt: (output: CanvasResolvedOutput, binding?: InputBinding) => void
  onRemove: (binding: InputBinding) => void
  onReference: (output: CanvasResolvedOutput) => void
  onLocateSource?: () => void
  onLocateReference: () => void
}) {
  const uiText = useUiText()
  const title = useRef<HTMLElement>(null)
  const [selectedKey, setSelectedKey] = useState<string>()
  const outputs = new Map(entry.outputs.map(output => [sourceKey(output.source), output]))
  const bindings = card.input_bindings || []
  const bound = bindings.filter(binding => outputs.has(sourceKey(binding.source)))
  const visible = entry.outputs.filter(output => output.available !== false || !!output.processing_status
    || bound.some(binding => sourceKey(binding.source) === sourceKey(output.source)))
  const preview = (selectedKey && outputs.get(selectedKey)) || visible[0] || entry.outputs[0]
  const outputLabel = (output: CanvasResolvedOutput) => uiText(materialCandidateOutputLabel(output, getLabel(output)))
  const previewKey = sourceKey(preview.source)
  const current = bound.find(binding => sourceKey(binding.source) === previewKey && binding.input_port === preview.modality)
  const isIndependent = (binding: InputBinding) => binding.prompt_owned === false
    || (binding.prompt_owned !== true && !bindingReferences(card, binding.id).length)
  const independent = current && isIndependent(current)
  const imageBindings = bindings.filter(binding => binding.input_port === 'image')
  const sourceIssue = (output: CanvasResolvedOutput) => materialCandidateSourceIssue(output, entry.cardType,
    bound.some(binding => sourceKey(binding.source) === sourceKey(output.source)), loading)
  const warning = sourceIssue(preview)
  const independentUseLabel = (port: string) => uiText(port === 'image' ? "参考图" : card.type === 'model.image' ? "文本依据" : "文本输入")
  const referenceFirst = card.type === 'model.text'
  const adoptLabel = uiText(referenceFirst ? "采用为输入" : preview.modality === 'image' ? "采用为参考图" : "采用为文本依据")
  const adoptWhy = adoptionIssue(preview)
  const referenceWhy = referenceIssue(preview)
  const canOfferAdoption = ['text', 'image'].includes(preview.modality) && !independent
  const canOfferReference = ['text', 'image'].includes(preview.modality)
  const focusTitle = () => title.current?.focus({ preventScroll: true })
  const adoptionButton = canOfferAdoption && <WorkbenchButton variant={referenceFirst ? 'secondary' : 'primary'}
    disabled={loading || !!adoptWhy} onClick={() => { focusTitle(); onAdopt(preview, current) }}>{adoptLabel}</WorkbenchButton>
  const referenceButton = canOfferReference && <WorkbenchButton variant={referenceFirst || independent ? 'primary' : 'quiet'}
    disabled={loading || !!referenceWhy} onClick={() => onReference(preview)}>{uiText("引用到正文")}</WorkbenchButton>
  const actions = !readOnly && (adoptionButton || referenceButton) ? <>
    {canOfferAdoption && adoptWhy && adoptWhy !== warning && <small className="material-candidate-context">{adoptWhy}</small>}
    {canOfferReference && referenceWhy && referenceWhy !== warning && (!canOfferAdoption || referenceWhy !== adoptWhy) && <small className="material-candidate-context">{referenceWhy}</small>}
    {referenceFirst ? <>{adoptionButton}{referenceButton}</> : <>{referenceButton}{adoptionButton}</>}
  </> : undefined
  return <MaterialCandidateDetails label={entry.label} preview={preview} titleRef={title}
    status={uiText(warning ? "不可用" : bound.some(binding => sourceKey(binding.source) === previewKey) ? "已采用" : loading ? "正在读取" : "候选")}
    previewOptions={visible.map(output => ({ value: sourceKey(output.source), label: outputLabel(output) }))}
    onSelectPreview={setSelectedKey} warning={warning} onLocate={onLocateSource} actions={actions}>
    {loading && bound.length > 0 && <small role="status">{uiText("正在读取候选来源…")}</small>}
    {bound.map(binding => {
      const output = outputs.get(sourceKey(binding.source))!
      const references = bindingReferences(card, binding.id)
      const independentUse = isIndependent(binding)
      const order = imageBindings.indexOf(binding)
      return <div className="material-candidate-binding" key={binding.id} data-input-binding-id={binding.id} tabIndex={-1}>
        <div className="material-candidate-use">
          <span>{independentUse ? independentUseLabel(binding.input_port) : uiText("正文引用")}
            {order >= 0 && <small> · {uiText("顺序 {{value1}}", { value1: order + 1 })}</small>}
            {visible.length > 1 && <small> · {outputLabel(output)}</small>}
          </span>
          {independentUse && !readOnly && <WorkbenchButton variant="quiet" disabled={loading || !!references.length}
            onClick={() => { focusTitle(); onRemove(binding) }}>{uiText("取消采用")}</WorkbenchButton>}
        </div>
        {references.length > 0 && <>
          {independentUse && !readOnly && <small>{uiText("请先清理正文引用再解除关联")}</small>}
          <div className="material-candidate-actions"><InputBindingReferences card={card} bindingId={binding.id} onLocate={onLocateReference} /></div>
        </>}
        {output !== preview && sourceIssue(output) && <small role="status">{sourceIssue(output)}</small>}
      </div>
    })}
  </MaterialCandidateDetails>
}
