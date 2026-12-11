import type { VideoCard } from './videoCardOptions'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, PlusOutlined } from '@ant-design/icons'
import { AutoComplete, Input, Select } from 'antd'
import type { CanvasDocument, CanvasModelCapability, CanvasResolvedOutput } from '../../../services/generated'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import type { AssociationEntry } from './CanvasAssociations'
import { useGraphRules } from './CanvasCatalogContext'
import { MaterialCandidateDetails, materialCandidateOutputLabel } from './MaterialCandidateDetails'
import { InputBindingReferences } from './InputBindingReferences'
import { materialCandidateSourceIssue } from './associationSources'
import { bindingReferences } from './inputBindings'
import { sourceKey } from './promptRules'
import { removeVideoInputBinding, videoAutomaticSubject, videoBindingChoice } from './VideoInputBindings'
import { trimVideoSubjectName, videoSubjectKey } from './videoCardOptions'

export function VideoMaterialCandidateDetails({ entry, document, card, automatic, compiledGroups, capability, disabled, loading, onChange, adoptionIssue, getLabel, onLocateSource, onLocateReference }: {
  entry: AssociationEntry
  document: CanvasDocument
  card: VideoCard
  automatic: Record<string, string>
  compiledGroups?: string[]
  capability?: CanvasModelCapability
  disabled?: boolean
  loading?: boolean
  onChange: (card: VideoCard) => void | boolean
  adoptionIssue: (next: VideoCard) => string | undefined
  getLabel: (source: CanvasResolvedOutput['source']) => string
  onLocateSource?: () => void
  onLocateReference: () => void
}) {
  const uiText = useUiText()
  const { portLabels, cardDefinitions, candidatePorts } = useGraphRules()
  const title = useRef<HTMLElement>(null)
  const [choosing, setChoosing] = useState(false)
  const [previewKey, setPreviewKey] = useState<string>()
  const [choiceId, setChoiceId] = useState<string>()
  const [group, setGroup] = useState('')
  const bindings = card.input_bindings || []
  const outputsByKey = new Map(entry.outputs.map(output => [sourceKey(output.source), output]))
  const adopted = bindings.filter(binding => outputsByKey.has(sourceKey(binding.source)))
  const preview = (previewKey && outputsByKey.get(previewKey)) || entry.outputs.find(output => output.file_id && output.available !== false)
    || entry.outputs.find(output => output.available) || entry.outputs[0]
  const previewSourceKey = sourceKey(preview.source)
  const automaticSubject = videoAutomaticSubject(document, card, preview, automatic)
  const isUsed = adopted.some(binding => sourceKey(binding.source) === previewSourceKey) || !!automaticSubject && !automaticSubject.omitted
  const labeledOutputs = entry.outputs.filter(output => output.available !== false || !!output.processing_status || adopted.some(binding => sourceKey(binding.source) === sourceKey(output.source)))
  const outputLabel = (output: CanvasResolvedOutput) => uiText(materialCandidateOutputLabel(output, getLabel(output.source)))
  const portName = (port: string) => uiText(portLabels[port] || port)
  const sourceIssue = (output: CanvasResolvedOutput) => materialCandidateSourceIssue(output, entry.cardType,
    adopted.some(binding => sourceKey(binding.source) === sourceKey(output.source)), loading)
  const groupNames = new Map<string, string>()
  for (const name of [...bindings.map(binding => binding.subject_name), ...Object.values(automatic), ...(compiledGroups || [])]) {
    const trimmed = trimVideoSubjectName(name ?? undefined)
    if (trimmed) groupNames.set(videoSubjectKey(trimmed), trimmed)
  }
  let unusedGroup = entry.label
  while (groupNames.has(videoSubjectKey(unusedGroup))) unusedGroup += '·'
  useEffect(() => {
    setChoosing(false)
    setChoiceId(undefined)
    setGroup('')
  }, [previewSourceKey, card.video_intent])
  const hasUsablePreview = preview.available === true || !!preview.processing_status && preview.processing_status !== 'failed'
  const choices = (hasUsablePreview ? candidatePorts(document, preview.source, card.id, capability) : []).map(port => {
    const id = JSON.stringify([previewSourceKey, port])
    const single = port === 'base_video' || !!cardDefinitions[card.type || '']?.inputs.some(input => input.id === port && input.max_sources === 1)
    const subject = port.startsWith('subject_')
    const choice = videoBindingChoice(card, preview, port, single, choiceId === id ? group : undefined, adoptionIssue)
    let blocked = choice.reason
    if (subject) {
      // An existing group may still accept this source when the model disallows creating another group.
      const groupChoices = [...groupNames.values(), unusedGroup].map(name => videoBindingChoice(card, preview, port, single, name, adoptionIssue))
      blocked = groupChoices.some(candidate => !candidate.selected && !candidate.reason) ? undefined : groupChoices.find(candidate => candidate.reason)?.reason
    }
    return { id, port, subject, ...choice, blocked }
  })
  const options = choices.filter(choice => choice.subject || !choice.selected)
  const available = options.filter(choice => !choice.protectedBinding && !choice.blocked)
  const selected = choices.find(choice => choice.id === choiceId)
  const choiceIssue = selected?.selected ? uiText("该素材已在此主体分组") : selected?.reason || selected?.blocked
  const issue = sourceIssue(preview)
  const warning = issue || (!loading && !isUsed && !choices.length && (capability
    ? uiText("当前模型不支持此候选用途") : uiText("选择模型并加载能力后可采用输入")))
  const blockedChoices = disabled ? [] : options.filter(choice => choice.protectedBinding || !available.length && choice.blocked)
  const displayPort = (port: string) => port.startsWith('subject_') ? uiText("主体参考") : portName(port)
  const actionLabel = (choice: NonNullable<typeof selected>) => choice.prior.some(binding => binding.input_port === choice.port)
    ? uiText("替换{{use}}", { use: displayPort(choice.port) })
    : uiText("采用为{{use}}", { use: displayPort(choice.port) })
  const clearDraft = () => {
    setChoosing(false)
    setChoiceId(undefined)
    setGroup('')
    title.current?.focus({ preventScroll: true })
  }
  const apply = (choice: NonNullable<typeof selected>) => {
    if (onChange(choice.next(crypto.randomUUID())) !== false) clearDraft()
  }
  const choose = (id: string) => {
    setChoiceId(id)
    setGroup('')
  }
  const only = available.length === 1 ? available[0] : undefined
  const direct = only && !only.subject && preview.modality !== 'video'
  const replacement = choosing ? selected : direct ? only : undefined
  const actions = !disabled && (automaticSubject || available.length > 0 || choosing) ? <>
      {replacement?.prior.filter(binding => binding.input_port === replacement.port).map(binding => <small key={binding.id} className="material-candidate-context">
        {uiText("当前{{use}}：{{source}}", { use: portName(binding.input_port), source: getLabel(binding.source) })}
      </small>)}
      {selected?.protectedBinding && <div className="material-candidate-problem material-candidate-context">
        <span>{uiText("请先清理正文引用再解除关联")}</span>
        <InputBindingReferences card={card} bindingId={selected.protectedBinding.id} onLocate={onLocateReference} />
      </div>}
      {!choosing && automaticSubject && <WorkbenchButton variant="quiet" disabled={loading} onClick={() => onChange(automaticSubject.next)}>
        {uiText(automaticSubject.omitted ? "恢复自动采用" : "排除自动采用")}
      </WorkbenchButton>}
      {choosing && <WorkbenchButton variant="quiet" onClick={clearDraft}>{uiText("取消")}</WorkbenchButton>}
      {choosing ? selected && <WorkbenchButton variant="primary" disabled={loading || selected.requiresGroup || selected.selected || !!selected.reason || !!selected.blocked || !!selected.protectedBinding} onClick={() => apply(selected)}>{actionLabel(selected)}</WorkbenchButton>
        : available.length > 0 && <WorkbenchButton variant="primary" icon={only ? undefined : <PlusOutlined />} disabled={loading} onClick={() => {
          if (direct) apply(only)
          else {
            if (only) choose(only.id)
            setChoosing(true)
          }
        }}>{direct ? actionLabel(only) : uiText(only?.subject && preview.modality !== 'video' ? "添加主体参考" : "添加用途")}</WorkbenchButton>}
    </> : undefined
  return <MaterialCandidateDetails label={entry.label} preview={preview} titleRef={title}
    status={uiText(warning ? "不可用" : isUsed ? "已采用" : automaticSubject?.omitted ? "已排除" : loading ? "正在读取" : "待选用途")}
    previewOptions={labeledOutputs.map(output => ({ value: sourceKey(output.source), label: outputLabel(output) }))}
    onSelectPreview={setPreviewKey} warning={warning || undefined} onLocate={onLocateSource} actions={actions}>
      {automaticSubject && !automaticSubject.omitted && <div className="material-candidate-use"><span>{uiText("主体参考")}</span><small>{uiText("按角色名匹配")}</small></div>}
      {adopted.map(binding => {
        const output = outputsByKey.get(sourceKey(binding.source))!
        const name = portName(binding.input_port)
        const usageLabel = [name, binding.subject_name].filter(Boolean).join(' ')
        const groupUse = binding.input_port.startsWith('subject_')
        const protectedUse = bindingReferences(card, binding.id).length > 0
        const useIssue = binding.input_port !== 'base_video' && capability && !capability.input_ports.includes(binding.input_port) ? uiText("当前模型不支持此用途，已保留采用")
          : output === preview ? undefined : sourceIssue(output)
        const ordered = ['key_frame', 'reference_image'].includes(binding.input_port) ? bindings.filter(use => use.input_port === binding.input_port) : []
        const order = ordered.indexOf(binding)
        const others = ordered.filter(use => outputsByKey.has(sourceKey(use.source)))
        const index = others.indexOf(binding)
        const move = (offset: number) => {
          const next = [...bindings]
          const from = next.indexOf(binding), to = next.indexOf(others[index + offset])
          ;[next[from], next[to]] = [next[to], next[from]]
          onChange({ ...card, input_bindings: next })
        }
        return <div key={binding.id} data-input-binding-id={binding.id} tabIndex={-1} className="material-candidate-binding">
          <div className="material-candidate-use">
            <span>{order >= 0 && <small>{order + 1}. </small>}{name}{labeledOutputs.length > 1 && <small> · {outputLabel(output)}</small>}</span>
            {!disabled && <div className="material-candidate-actions">
              {others.length > 1 && <>
                <WorkbenchIconButton variant="quiet" label={uiText("前移 {{value1}}", { value1: name })} icon={<ArrowUpOutlined />} disabled={loading || index === 0} onClick={() => move(-1)} />
                <WorkbenchIconButton variant="quiet" label={uiText("后移 {{value1}}", { value1: name })} icon={<ArrowDownOutlined />} disabled={loading || index === others.length - 1} onClick={() => move(1)} />
              </>}
              <WorkbenchButton variant="quiet" aria-label={uiText("取消采用 {{use}}", { use: usageLabel })} disabled={loading || protectedUse} onClick={() => onChange(removeVideoInputBinding(document, card, binding))}>{uiText("取消采用")}</WorkbenchButton>
            </div>}
          </div>
          {groupUse && (disabled ? <small>{binding.subject_name}</small> : <Input aria-label={uiText("已采用主体分组 {{label}}", { label: name })} value={binding.subject_name || ''}
            onChange={event => onChange({ ...card, input_bindings: bindings.map(use => use.id === binding.id ? { ...use, subject_name: event.target.value } : use) })} />)}
          {useIssue && <small role="status">{useIssue}</small>}
          {protectedUse && !disabled && <small>{uiText("请先清理正文引用再解除关联")}</small>}
          <InputBindingReferences card={card} bindingId={binding.id} onLocate={onLocateReference} />
        </div>
      })}
      {blockedChoices.map(choice => <div key={choice.id} className="material-candidate-problem">
        <span>{portName(choice.port)} · {choice.protectedBinding ? uiText("请先清理正文引用再解除关联") : choice.blocked}</span>
        {choice.protectedBinding && <InputBindingReferences card={card} bindingId={choice.protectedBinding.id} onLocate={onLocateReference} />}
      </div>)}
      {!disabled && choosing && <>
        {!only && <Select aria-label={uiText("选择用途")} placeholder={uiText("选择用途")} autoFocus defaultOpen virtual={false} value={selected?.id} onChange={choose}
          options={available.map(choice => ({ value: choice.id, label: portName(choice.port) }))} />}
        {selected?.subject && <label className="material-candidate-group">
          <span>{uiText("主体分组")}</span>
          <AutoComplete aria-label={uiText("主体分组")} autoFocus virtual={false} value={group} onChange={setGroup}
            placeholder={uiText("主体分组名称")}
            options={[...groupNames.values()].map(value => ({ value }))}
            filterOption={(value, option) => videoSubjectKey(option?.value).includes(videoSubjectKey(value))}
          />
        </label>}
        {choiceIssue && <small className="material-candidate-context" role="status">{choiceIssue}</small>}
      </>}
  </MaterialCandidateDetails>
}
