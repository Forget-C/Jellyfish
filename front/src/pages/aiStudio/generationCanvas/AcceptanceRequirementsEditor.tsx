import { useState, type RefObject } from 'react'
import type { PromptEditorHandle } from './PromptEditor'
import { Checkbox, Flex, Input, Select, Switch } from 'antd'
import type { CheckCard, AcceptanceCriterionCard, AcceptanceRequirement, ShotDesignCard, ImageModelCard, TextModelCard, VideoModelCard } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import type { CardRendererProps } from './rendererRegistry'

type Props = Pick<CardRendererProps, 'document' | 'disabled' | 'onChange' | 'onAcceptanceToggle' | 'onLinkShot'> & {
  promptEditor?: RefObject<PromptEditorHandle>
  card: CheckCard | AcceptanceCriterionCard | ImageModelCard | TextModelCard | VideoModelCard
}

export function AcceptanceRequirementsEditor({ card, document, disabled, onChange, onAcceptanceToggle, onLinkShot, promptEditor }: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [shotId, setShotId] = useState<string>()
  const review = card.type === 'review.check'
  const items = card.acceptance_requirements || []
  const groups = document.cards?.filter((group): group is AcceptanceCriterionCard => group.type === 'direction.criterion') || []
  const save = (next: AcceptanceRequirement[]) => onChange({ ...card, acceptance_requirements: next })
  const move = (index: number, delta: number) => {
    const next = [...items]
    next.splice(index + delta, 0, ...next.splice(index, 1))
    save(next)
  }
  const close = () => setOpen(false)
  const insert = (owner: string, item: AcceptanceRequirement) => {
    if (!promptEditor?.current || !item.content.trim()) return null
    const action = promptEditor.current.requirementAction(item.content)
    return <WorkbenchButton size="small" disabled={disabled} aria-label={action + '：' + item.content} onClick={() => {
      promptEditor.current?.insertRequirement(owner, item)
      close()
    }}>{action}</WorkbenchButton>
  }
  const references = document.cards?.flatMap(target => {
    if (!('prompt' in target) || !target.type?.startsWith('model.')) return []
    const segments = target.prompt?.segments ?? []
    return segments.flatMap((segment, index) => {
      if (segment.kind !== 'requirement' || segment.card_id !== card.id) return []
      const location = uiText('{{id}} · 正文第 {{index}} 段', { id: target.id, index: index + 1 })
      const replace = (text?: string) => {
        const next = segments.slice()
        if (text === undefined) next.splice(index, 1)
        else next[index] = { id: segment.id, kind: 'text', text }
        onChange({ ...target, prompt: { ...target.prompt, segments: next } })
      }
      return [{ id: segment.requirement_id, location, replace }]
    })
  }) ?? []
  const linked = new Set(document.edges?.filter(edge => edge.source_card === card.id && edge.target_port === 'acceptance_basis')
    .map(edge => edge.target_card))
  const targets = document.cards?.filter(target => target.type?.startsWith('model.') && linked.has(target.id)) ?? []
  const shots = document.cards?.filter((item): item is ShotDesignCard => item.type === 'direction.shot') ?? []
  const shot = shots.find(item => item.id === shotId)
  const missing = shot?.productions?.some(item => !linked.has(item.model_card_id))
  const editor = <Flex vertical gap="middle" data-design-field="acceptance_requirements">
    {review && <label>{uiText('验收卡名称')}<Input aria-label={uiText('验收卡名称')} disabled={disabled}
      value={(card as CheckCard).name} onChange={event => onChange({ ...card as CheckCard, name: event.target.value })} /></label>}
    {card.type === 'direction.criterion' && <details>
      <summary>{uiText('关联生成卡 {{count}} 张', { count: targets.length })}</summary>
      <ul aria-label={uiText('关联生成卡')}>{targets.map(target => <li key={target.id}>
        {document.display_titles?.[`card:${target.id}`] || target.id}
      </li>)}</ul>
    </details>}
    {onLinkShot && shots.length > 0 && <Flex wrap gap="small" align="center">
      <Select aria-label={uiText('选择镜头')} placeholder={uiText('选择镜头')} showSearch optionFilterProp="label"
        style={{ minWidth: 160, maxWidth: '100%' }} disabled={disabled} value={shot?.id} onChange={setShotId}
        options={shots.map(item => ({ value: item.id, label: item.name || item.id, disabled: !item.productions?.length }))} />
      <WorkbenchButton disabled={disabled || !('name' in card && card.name?.trim()) || !missing} onClick={() => shot && onLinkShot(shot.id)}>
        {uiText('关联到本镜头全部制作')}
      </WorkbenchButton>
    </Flex>}
    <span>{uiText('关联验收要求不会修改提示词或自动发起检查。')}</span>
    {onAcceptanceToggle && groups.map(group => <div key={group.id}>
      <Checkbox checked={document.edges?.some(edge => edge.target_card === card.id && edge.target_port === 'acceptance_basis' && edge.source_card === group.id) || false}
        disabled={disabled || !group.name?.trim()} onChange={event => onAcceptanceToggle(group.id, event.target.checked)}>
        {uiText('关联验收要求：{{name}}', { name: group.name || uiText('未命名') })}
      </Checkbox>
      <ul>{group.acceptance_requirements?.map(item => <li key={item.id}>{item.enabled === false && uiText('已停用')}{item.content} {insert(group.id, item)}</li>)}</ul>
    </div>)}
    {onAcceptanceToggle && <strong>{uiText('本卡局部要求')}</strong>}
    {items.map((item, index) => {
      const uses = references.filter(ref => ref.id === item.id)
      const update = (patch: Partial<AcceptanceRequirement>) => save(items.map(other => other.id === item.id ? { ...item, ...patch } : other))
      return <Flex vertical gap="small" key={item.id}>
        <Input.TextArea placeholder={uiText('例如：右手始终握伞')} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={16000} disabled={disabled} aria-label={uiText('要求内容 {{index}}', { index: index + 1 })} value={item.content} onChange={event => update({ content: event.target.value })} />
        <Flex wrap gap="small" align="center">
          {!review && <Input style={{ width: 160 }} disabled={disabled} maxLength={1000} aria-label={uiText('适用范围')} placeholder={uiText('适用范围')} value={item.scope} onChange={event => update({ scope: event.target.value })} />}
          {!review && <Input style={{ width: 160 }} disabled={disabled} maxLength={1000} aria-label={uiText('来源')} placeholder={uiText('来源')} value={item.source} onChange={event => update({ source: event.target.value })} />}
          <Select aria-label={uiText('重要程度')} disabled={disabled} value={item.importance || 'required'} onChange={importance => update({ importance })}
            options={[{ value: 'required', label: uiText('必须') }, { value: 'advisory', label: uiText('建议') }]} />
          <Select aria-label={uiText('检查阶段')} disabled={disabled} value={item.stage || 'both'} onChange={stage => update({ stage })}
            options={[{ value: 'both', label: uiText('生成前后') }, { value: 'pre', label: uiText('生成前') }, { value: 'post', label: uiText('生成后') }]} />
          <Switch disabled={disabled} aria-label={uiText('启用')} checked={item.enabled !== false} onChange={enabled => update({ enabled })} />
          {insert(card.id, item)}
          <WorkbenchButton disabled={disabled || !index} onClick={() => move(index, -1)}>{uiText('上移')}</WorkbenchButton>
          <WorkbenchButton disabled={disabled || index === items.length - 1} onClick={() => move(index, 1)}>{uiText('下移')}</WorkbenchButton>
          <WorkbenchButton disabled={disabled || uses.length > 0} variant="danger" onClick={() => save(items.filter(other => other.id !== item.id))}>{uiText('删除')}</WorkbenchButton>
        </Flex>
        {uses.length > 0 && <small>{uiText('删除前请先处理以下正文引用')}</small>}
        {uses.map(({ location, replace }) => <Flex key={location} wrap gap="small" align="center">
          <span>{location}</span>
          <WorkbenchButton size="small" disabled={disabled || !item.content.trim()} aria-label={uiText('转为普通文字') + '：' + location}
            onClick={() => replace(item.content)}>{uiText('转为普通文字')}</WorkbenchButton>
          <WorkbenchButton size="small" disabled={disabled} aria-label={uiText('移除引用') + '：' + location}
            onClick={() => replace()}>{uiText('移除引用')}</WorkbenchButton>
        </Flex>)}
      </Flex>
    })}
    <WorkbenchButton disabled={disabled} onClick={() => save([...items, { id: crypto.randomUUID(), content: '' }])}>{uiText('添加要求')}</WorkbenchButton>
  </Flex>
  if (review || card.type === 'direction.criterion') return editor
  return <>
    <WorkbenchButton size="small" variant="quiet" onClick={() => setOpen(true)}>{uiText('验收要求')}</WorkbenchButton>
    <WorkbenchModal open={open} title={uiText('验收要求')} onCancel={close} footer={<WorkbenchButton variant="primary" onClick={close}>{uiText('完成')}</WorkbenchButton>}>
      {editor}
    </WorkbenchModal>
  </>
}
