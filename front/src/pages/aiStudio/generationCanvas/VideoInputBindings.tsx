import type { VideoCard } from './videoCardOptions'
import { useUiText } from '../../../uiText'
import { pendingOutputLabel } from './associationSources'
import { InputBindingReferences } from './InputBindingReferences'
import { NamedImageSummary } from './NamedImageSummary'
import { useState } from 'react'
import { Input, Space } from 'antd'
import type { CanvasDocument, CanvasModelCapability, CanvasResolvedOutput, InputBinding } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { bindingReferences, withoutInputBinding } from './inputBindings'
import { sourceKey } from './promptRules'
import { useGraphRules } from './CanvasCatalogContext'
import { changeVideoIntent, isVideoEditPort, trimVideoSubjectName, videoSubjectKey } from './videoCardOptions'

export function videoAutomaticSubject(document: CanvasDocument, card: VideoCard, output: CanvasResolvedOutput, automatic: Record<string, string>) {
  const id = output.source.card_id
  if (output.source.port_id !== 'image' || output.source.position !== 0 || !document.cards?.some(source => source.id === id && source.type === 'reference.character')) return undefined
  const excluded = card.excluded_subject_card_ids || []
  const omitted = excluded.includes(id) && !card.input_bindings?.some(binding => binding.source.card_id === id && binding.input_port === 'subject_image')
  if (!omitted && !automatic[id]) return undefined
  return { omitted, name: automatic[id], next: { ...card, excluded_subject_card_ids: omitted ? excluded.filter(value => value !== id) : [...excluded, id] } }
}

export function removeVideoInputBinding(document: CanvasDocument, card: VideoCard, binding: InputBinding) {
  const next = withoutInputBinding(card, binding.id) as VideoCard
  if (next !== card && binding.input_port === 'subject_image' && document.cards?.some(source => source.id === binding.source.card_id && source.type === 'reference.character')) {
    return { ...next, excluded_subject_card_ids: [...new Set([...(next.excluded_subject_card_ids || []), binding.source.card_id])] }
  }
  return next
}

/** The overview and the source detail use the same prospective binding and reference protection. */
export function videoBindingChoice(card: VideoCard, output: CanvasResolvedOutput, port: string, single: boolean, name: string | undefined, adoptionIssue: (next: VideoCard) => string | undefined) {
  const bindings = card.input_bindings || []
  const subject_name = port.startsWith('subject_') ? trimVideoSubjectName(name) : undefined
  const selected = bindings.some(binding => sourceKey(binding.source) === sourceKey(output.source) && binding.input_port === port && videoSubjectKey(binding.subject_name || '') === videoSubjectKey(subject_name))
  const intent = port === 'base_video' ? 'edit' : isVideoEditPort(port) ? card.video_intent || 'generate' : 'generate'
  const switched = changeVideoIntent(card, intent)
  const active = switched.input_bindings || []
  const prior = bindings.filter(binding => !active.includes(binding) || single && binding.input_port === port)
  const protectedBinding = prior.find(binding => bindingReferences(card, binding.id).length)
  const next = (id: string): VideoCard => ({ ...switched,
    ...(port === 'subject_image' && card.excluded_subject_card_ids?.includes(output.source.card_id)
      ? { excluded_subject_card_ids: card.excluded_subject_card_ids.filter(value => value !== output.source.card_id) } : {}),
    input_bindings: [...active.filter(binding => !prior.includes(binding)), { id, prompt_owned: false, source: output.source, input_port: port, subject_name }],
  })
  const requiresGroup = port.startsWith('subject_') && !subject_name
  const reason = port === 'text' || port === 'base_video' || selected || requiresGroup ? undefined : adoptionIssue(next(''))
  return { selected, prior, protectedBinding, next, reason, requiresGroup }
}

/** 管理显式用途与主体分组，同名角色的自动采用由编译结果展示。 */
export function VideoInputBindings({ document, card, candidates, labels, automatic, capability, loading, disabled, onChange, sourceOnly, onLocate, adoptionIssue }: {
  automatic: Record<string, string>; document: CanvasDocument; sourceOnly?: Set<string>; onLocate?: () => void; card: VideoCard; candidates: CanvasResolvedOutput[]; labels: Map<string, string>; capability?: CanvasModelCapability; loading?: boolean; disabled?: boolean; onChange: (card: VideoCard) => void; adoptionIssue: (next: VideoCard) => string | undefined
}) {
  const uiText = useUiText()
  const { portLabels, cardDefinitions, candidatePorts } = useGraphRules()
  const [names, setNames] = useState<Record<string, string>>({})
  const bindings = card.input_bindings || []
  const change = (input_bindings: InputBinding[]) => onChange({ ...card, input_bindings })
  return <section role="region" aria-label={uiText("视频实际输入")}>
    <small>{(card.type === 'model.video' && card.video_intent === 'edit') ? uiText("请选择一段待编辑原片。") : uiText("同名角色图可自动采用。其他素材请指定用途，关键帧与同组媒体按所选顺序提交。视频保留原音轨。")}</small>
    {loading && <p role="status">{uiText("正在读取直接候选，实际绑定已保留")}</p>}
    {candidates.filter(output => output.modality !== 'text').map(output => {
      const key = sourceKey(output.source)
      const label = labels.get(key) || output.token
      const supported = candidatePorts(document, output.source, card.id, capability)
      const subject = videoAutomaticSubject(document, card, output, automatic)
      const character = subject?.omitted && document.cards?.find(source => source.id === output.source.card_id)
      const automaticName = character && 'name' in character ? character.name || label : subject?.name
      return <div key={key}>
        <strong>{label} · {automaticName ? uiText(subject?.omitted ? "已排除同名参考 · {{name}}" : "按角色名自动采用 · {{name}}", { name: automaticName }) : output.available ? uiText("候选") : pendingOutputLabel(output)}</strong>
        {subject && <WorkbenchButton size="small" disabled={disabled || loading} onClick={() => onChange(subject.next)}>{uiText(subject.omitted ? "恢复自动采用" : "排除自动采用")}</WorkbenchButton>}
        <NamedImageSummary output={output} displayLabel={label} />
        {supported.some(port => port.startsWith('subject_')) && <Input aria-label={uiText("主体分组 {{label}}", { label })} placeholder={uiText("明确填写主体分组名称")} value={names[key] || ''}
          disabled={disabled} onChange={event => setNames({ ...names, [key]: event.target.value })} />}
        <Space wrap>{supported.map(port => {
          const single = port === 'base_video' || !!cardDefinitions[card.type || '']?.inputs.some(input => input.id === port && input.max_sources === 1)
          const { selected, prior, protectedBinding, next, reason, requiresGroup } = videoBindingChoice(card, output, port, single, names[key], adoptionIssue)
          return <div key={port}><WorkbenchButton size="small" title={reason} disabled={disabled || loading || (!output.available && !output.processing_status) || selected || !!protectedBinding || !!reason || requiresGroup}
            onClick={() => onChange(next(crypto.randomUUID()))}>{prior.some(binding => binding.input_port === port) && !selected ? uiText("替换{{value1}}为 {{label}}", { value1: uiText(portLabels[port]), label }) : uiText("采用 {{label}} 为{{value2}}", { label, value2: uiText(portLabels[port]) })}</WorkbenchButton>
            {reason && <small>{reason}</small>}
            {protectedBinding && !selected && <InputBindingReferences card={card} bindingId={protectedBinding.id} onLocate={onLocate} />}
          </div>
        })}</Space>
        {!supported.length && <small>{uiText(capability ? "当前模型不支持此候选用途" : "选择模型并加载能力后可采用输入")}</small>}
      </div>
    })}
    {bindings.map((binding, index) => {
      if (sourceOnly && !sourceOnly.has(sourceKey(binding.source))) return null
      const output = candidates.find(candidate => sourceKey(candidate.source) === sourceKey(binding.source))
      const label = labels.get(sourceKey(binding.source)) || output?.token || binding.source.card_id
      const protectedReference = bindingReferences(card, binding.id).length > 0
      const move = (offset: number) => { const next = [...bindings]; [next[index], next[index + offset]] = [next[index + offset], next[index]]; change(next) }
      return <div key={binding.id} data-input-binding-id={binding.id} tabIndex={-1}>
        <strong>{uiText(portLabels[binding.input_port])} · {label}</strong>
        {binding.input_port.startsWith('subject_') && <Input aria-label={uiText("已采用主体分组 {{label}}", { label })} value={binding.subject_name || ''} disabled={disabled}
          onChange={event => change(bindings.map(value => value.id === binding.id ? { ...value, subject_name: event.target.value } : value))} />}
        {binding.input_port !== 'base_video' && capability && !capability.input_ports.includes(binding.input_port) && <small role="alert">{uiText("当前模型不支持此用途，已保留采用")}</small>}
        {!loading && !output?.available && <small role="alert">{output?.processing_status ? pendingOutputLabel(output) : uiText("来源输出缺失，请替换或取消采用")}</small>}
        <Space wrap>
          <WorkbenchButton size="small" disabled={disabled || index === 0} onClick={() => move(-1)}>{uiText("前移")}{uiText(portLabels[binding.input_port])} {label}</WorkbenchButton>
          <WorkbenchButton size="small" disabled={disabled || index === bindings.length - 1} onClick={() => move(1)}>{uiText("后移")}{uiText(portLabels[binding.input_port])} {label}</WorkbenchButton>
          <WorkbenchButton size="small" title={protectedReference ? uiText("请先清理正文引用再解除关联") : undefined} disabled={disabled || protectedReference} onClick={() => onChange(removeVideoInputBinding(document, card, binding))}>{uiText("取消")}{uiText(portLabels[binding.input_port])} {label}</WorkbenchButton>
          <InputBindingReferences card={card} bindingId={binding.id} onLocate={onLocate} />
        </Space>
      </div>
    })}
  </section>
}
