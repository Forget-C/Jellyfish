import { useRef, useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, AudioOutlined, ExpandOutlined, FileTextOutlined, PictureOutlined, PlusOutlined, VideoCameraOutlined } from '@ant-design/icons'
import { AutoComplete, Input, Select, theme } from 'antd'
import type { CanvasDocument, CanvasModelCapability, CanvasResolvedOutput, VideoModelCard } from '../../../services/generated'
import { CanvasTextPreview } from '../../../components/workbench/CanvasTextPreview'
import { WorkbenchButton, WorkbenchIconButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import type { AssociationEntry } from './CanvasAssociations'
import { useGraphRules } from './CanvasCatalogContext'
import { InputBindingReferences } from './InputBindingReferences'
import { MediaPreview, PlaybackContent } from './MediaContentEditor'
import { pendingOutputLabel } from './associationSources'
import { bindingReferences } from './inputBindings'
import { sourceKey } from './promptRules'
import { removeVideoInputBinding, videoAutomaticSubject, videoBindingChoice } from './VideoInputBindings'
import { trimVideoSubjectName, videoSubjectKey } from './videoCardOptions'
import './videoMaterialCandidateDetails.css'

const mediaIcons = { image: PictureOutlined, video: VideoCameraOutlined, audio: AudioOutlined, text: FileTextOutlined }
const mediaLabels = { image: '图片', video: '视频', audio: '音频', text: '文本' }

export function VideoMaterialCandidateDetails({ entry, document, card, automatic, compiledGroups, capability, disabled, loading, onChange, adoptionIssue, getLabel, onLocateSource, onLocateReference }: {
  entry: AssociationEntry
  document: CanvasDocument
  card: VideoModelCard
  automatic: Record<string, string>
  compiledGroups?: string[]
  capability?: CanvasModelCapability
  disabled?: boolean
  loading?: boolean
  onChange: (card: VideoModelCard) => void | boolean
  adoptionIssue: (next: VideoModelCard) => string | undefined
  getLabel: (source: CanvasResolvedOutput['source']) => string
  onLocateSource?: () => void
  onLocateReference: () => void
}) {
  const uiText = useUiText()
  const { token } = theme.useToken()
  const { portLabels, cardDefinitions, candidatePorts } = useGraphRules()
  const title = useRef<HTMLElement>(null)
  const [imageOpen, setImageOpen] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [previewKey, setPreviewKey] = useState<string>()
  const [choiceId, setChoiceId] = useState<string>()
  const [group, setGroup] = useState('')
  const bindings = card.input_bindings || []
  const outputsByKey = new Map(entry.outputs.map(output => [sourceKey(output.source), output]))
  const adopted = bindings.filter(binding => outputsByKey.has(sourceKey(binding.source)))
  const automaticSubject = entry.outputs.map(output => videoAutomaticSubject(document, card, output, automatic)).find(Boolean)
  const isUsed = adopted.length > 0 || !!automaticSubject && !automaticSubject.omitted
  const labeledOutputs = entry.outputs.filter(output => output.available !== false || !!output.processing_status || adopted.some(binding => sourceKey(binding.source) === sourceKey(output.source)))
  const outputLabel = (output: CanvasResolvedOutput) => output.payload && 'angle' in output.payload && output.payload.angle
    ? uiText(output.payload.angle) : getLabel(output.source)
  const portName = (port: string) => uiText(portLabels[port] || port)
  const sourceIssue = (output: CanvasResolvedOutput) => {
    if (output.processing_status && output.available === false) return pendingOutputLabel(output)
    if (!loading && output.available === false) {
      if (output.file_id) return uiText("文件不可用")
      if (adopted.some(binding => sourceKey(binding.source) === sourceKey(output.source))) return uiText("来源输出缺失")
      if (entry.cardType?.startsWith('model.')) return uiText("尚无生成结果")
      if (output.modality === 'image' && entry.cardType?.startsWith('reference.')) return uiText("尚未选择图片")
      return uiText("暂无可用内容")
    }
    if (output.basis_current === false) return uiText("依据已变，需重新生成来源")
  }
  const groupNames = new Map<string, string>()
  for (const name of [...bindings.map(binding => binding.subject_name), ...Object.values(automatic), ...(compiledGroups || [])]) {
    const trimmed = trimVideoSubjectName(name ?? undefined)
    if (trimmed) groupNames.set(videoSubjectKey(trimmed), trimmed)
  }
  let unusedGroup = entry.label
  while (groupNames.has(videoSubjectKey(unusedGroup))) unusedGroup += '·'
  const choices = entry.outputs.flatMap(output => candidatePorts(document, output.source, card.id, capability).map(port => {
    const id = JSON.stringify([sourceKey(output.source), port])
    const single = !!cardDefinitions[card.type || '']?.inputs.some(input => input.id === port && input.max_sources === 1)
    const subject = port.startsWith('subject_')
    const choice = videoBindingChoice(card, output, port, single, choiceId === id ? group : undefined, adoptionIssue)
    let blocked = choice.reason
    if (subject) {
      // An existing group may still accept this source when the model disallows creating another group.
      const groupChoices = [...groupNames.values(), unusedGroup].map(name => videoBindingChoice(card, output, port, single, name, adoptionIssue))
      blocked = groupChoices.some(candidate => !candidate.selected && !candidate.reason) ? undefined : groupChoices.find(candidate => candidate.reason)?.reason
    }
    return { id, output, port, subject, ...choice, blocked }
  })).filter(choice => choice.output.available === true || !!choice.output.processing_status && choice.output.processing_status !== 'failed')
  const options = choices.filter(choice => choice.subject || !choice.selected)
  const available = options.filter(choice => !choice.protectedBinding && !choice.blocked)
  const selected = choices.find(choice => choice.id === choiceId)
  const choiceIssue = selected?.selected ? uiText("该素材已在此主体分组") : selected?.reason || selected?.blocked
  const preview = (previewKey && outputsByKey.get(previewKey)) || entry.outputs.find(output => output.file_id && output.available !== false)
    || entry.outputs.find(output => output.available) || entry.outputs[0]
  const file = preview.available === false ? undefined : preview.file_id
  const issue = sourceIssue(preview)
  const warning = issue || (!loading && !isUsed && !choices.length && (capability
    ? uiText("当前模型不支持此候选用途") : uiText("选择模型并加载能力后可采用输入")))
  const blockedChoices = disabled ? [] : options.filter(choice => choice.protectedBinding || !available.length && choice.blocked)
  const displayPort = (port: string) => port.startsWith('subject_') ? uiText("主体参考") : portName(port)
  const actionLabel = (choice: NonNullable<typeof selected>) => choice.prior.length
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
    const output = choices.find(choice => choice.id === id)?.output
    if (output) setPreviewKey(sourceKey(output.source))
  }
  const only = available.length === 1 ? available[0] : undefined
  const direct = only && !only.subject
  const replacement = choosing ? selected : direct ? only : undefined
  const Icon = mediaIcons[preview.modality]
  return <section className="video-material-candidate" aria-label={uiText("素材候选详情")}>
    <header>
      <span className="video-material-candidate-type" role="img" aria-label={uiText(mediaLabels[preview.modality])}><Icon aria-hidden /></span>
      <strong ref={title} tabIndex={-1} title={entry.label}>{entry.label}</strong>
      <span className="video-material-candidate-state" style={warning ? { color: token.colorWarningText } : undefined}>
        {uiText(warning ? "不可用" : isUsed ? "已采用" : automaticSubject?.omitted ? "已排除" : loading ? "正在读取" : "待选用途")}
      </span>
    </header>
    <div className="video-material-candidate-body">
      {labeledOutputs.length > 1 && <Select aria-label={uiText("选择预览")} virtual={false} value={sourceKey(preview.source)} onChange={setPreviewKey}
        options={labeledOutputs.map(output => ({ value: sourceKey(output.source), label: outputLabel(output) }))} />}
      {file && preview.modality !== 'text' ? <div className="video-material-candidate-media">
        {preview.modality === 'image' ? <MediaPreview key={file} fileId={file} type="image" />
          : <PlaybackContent key={file} fileId={file} type={preview.modality} />}
        {preview.modality === 'image' && <>
          <WorkbenchIconButton label={uiText("打开完整图片")} icon={<ExpandOutlined />} variant="quiet" onClick={() => setImageOpen(true)} />
          {imageOpen && <WorkbenchModal title={uiText("图片预览")} open onCancel={() => setImageOpen(false)} footer={null}>
            <img className="video-material-candidate-full" alt={uiText("完整图片")} src={buildFileDownloadUrl(file)} />
          </WorkbenchModal>}
        </>}
      </div> : preview.available !== false && preview.text && <CanvasTextPreview text={preview.text} label={uiText("来源内容")} lines={3} />}
      {warning && <div className="video-material-candidate-problem" role="status">
        <span>{warning}</span>
        {onLocateSource && <WorkbenchButton variant="quiet" onClick={onLocateSource}>{uiText("查看来源")}</WorkbenchButton>}
      </div>}
      {automaticSubject && !automaticSubject.omitted && <div className="video-material-candidate-use"><span>{uiText("主体参考")}</span><small>{uiText("按角色名匹配")}</small></div>}
      {adopted.map(binding => {
        const output = outputsByKey.get(sourceKey(binding.source))!
        const name = portName(binding.input_port)
        const usageLabel = [name, binding.subject_name].filter(Boolean).join(' ')
        const groupUse = binding.input_port.startsWith('subject_')
        const protectedUse = bindingReferences(card, binding.id).length > 0
        const useIssue = capability && !capability.input_ports.includes(binding.input_port) ? uiText("当前模型不支持此用途，已保留采用")
          : output === preview ? undefined : sourceIssue(output)
        const ordered = binding.input_port === 'key_frame' ? bindings.filter(use => use.input_port === binding.input_port) : []
        const order = ordered.indexOf(binding)
        const others = ordered.filter(use => outputsByKey.has(sourceKey(use.source)))
        const index = others.indexOf(binding)
        const move = (offset: number) => {
          const next = [...bindings]
          const from = next.indexOf(binding), to = next.indexOf(others[index + offset])
          ;[next[from], next[to]] = [next[to], next[from]]
          onChange({ ...card, input_bindings: next })
        }
        return <div key={binding.id} data-input-binding-id={binding.id} tabIndex={-1} className="video-material-candidate-binding">
          <div className="video-material-candidate-use">
            <span>{order >= 0 && <small>{order + 1}. </small>}{name}{labeledOutputs.length > 1 && <small> · {outputLabel(output)}</small>}</span>
            {!disabled && <div className="video-material-candidate-actions">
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
      {blockedChoices.map(choice => <div key={choice.id} className="video-material-candidate-problem">
        <span>{portName(choice.port)} · {choice.protectedBinding ? uiText("请先清理正文引用再解除关联") : choice.blocked}</span>
        {choice.protectedBinding && <InputBindingReferences card={card} bindingId={choice.protectedBinding.id} onLocate={onLocateReference} />}
      </div>)}
      {!disabled && choosing && <>
        {!only && <Select aria-label={uiText("选择用途")} placeholder={uiText("选择用途")} autoFocus defaultOpen virtual={false} value={selected?.id} onChange={choose}
          options={available.map(choice => ({ value: choice.id, label: labeledOutputs.length > 1 ? `${portName(choice.port)} · ${outputLabel(choice.output)}` : portName(choice.port) }))} />}
        {selected?.subject && <label className="video-material-candidate-group">
          <span>{uiText("主体分组")}</span>
          <AutoComplete aria-label={uiText("主体分组")} autoFocus virtual={false} value={group} onChange={setGroup}
            placeholder={uiText("主体分组名称")}
            options={[...groupNames.values()].map(value => ({ value }))}
            filterOption={(value, option) => videoSubjectKey(option?.value).includes(videoSubjectKey(value))}
          />
        </label>}
        {choiceIssue && <small className="video-material-candidate-context" role="status">{choiceIssue}</small>}
      </>}
    </div>
    {!disabled && (automaticSubject || available.length > 0 || choosing) && <footer>
      {replacement?.prior.map(binding => <small key={binding.id} className="video-material-candidate-context">
        {uiText("当前{{use}}：{{source}}", { use: portName(binding.input_port), source: getLabel(binding.source) })}
      </small>)}
      {selected?.protectedBinding && <div className="video-material-candidate-problem video-material-candidate-context">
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
        }}>{direct ? actionLabel(only) : uiText(only?.subject ? "添加主体参考" : "添加用途")}</WorkbenchButton>}
    </footer>}
  </section>
}
