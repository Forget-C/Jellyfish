import { PromptEditor } from './PromptEditor'
import { sourceKey, type Candidate } from './promptRules'
import { AcceptanceTargetCount } from './AcceptanceCandidates'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MoreOutlined } from '@ant-design/icons'
import { Checkbox, Dropdown, Flex, Input, Select, Switch } from 'antd'
import type { DesignFieldReference, DesignFieldText, CheckCard, AcceptanceCriterionCard, AcceptanceRequirement, ShotDesignCard, ImageModelCard, TextModelCard, VideoModelCard } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { useUiText } from '../../../uiText'
import { LinkShotTargets } from './LinkShotTargets'
import type { CanvasInspectTarget } from './canvasDiagnosticNavigation'
import type { CardRendererProps } from './rendererRegistry'

type Props = Pick<CardRendererProps, 'document' | 'disabled' | 'onChange' | 'onAcceptanceToggle' | 'onLinkShot'> & {
  inspect?: CanvasInspectTarget
  candidates?: Candidate[]
  footer?: HTMLElement | null
  sessionOpen?: boolean
  onUndoDesign?: () => void
  card: CheckCard | AcceptanceCriterionCard | ImageModelCard | TextModelCard | VideoModelCard
}

export function AcceptanceRequirementsEditor({ card, inspect, candidates, document, disabled, onChange, onAcceptanceToggle, onLinkShot, sessionOpen, footer, onUndoDesign }: Props) {
  const uiText = useUiText()
  const [open, setOpen] = useState(false)
  const [shotId, setShotId] = useState<string>()
  const review = card.type === 'review.check'
  const items = card.acceptance_requirements || []
  const active = items.filter(item => item.enabled !== false && item.content.trim())
  const groups = document.cards?.filter((group): group is AcceptanceCriterionCard => group.type === 'direction.criterion') || []
  const save = (next: AcceptanceRequirement[]) => onChange({ ...card, acceptance_requirements: next })
  const list = useRef<HTMLDivElement>(null)
  const fresh = useRef<string>()
  const [focusId, setFocusId] = useState<string>()
  const [removedReference, setRemovedReference] = useState<string>()
  useLayoutEffect(() => {
    const id = inspect?.diagnostic?.requirement_id
    if (typeof id === 'string') setFocusId(id)
  }, [inspect])
  useLayoutEffect(() => {
    if (!sessionOpen) fresh.current = undefined
    if (!footer) return
    if (!focusId) return
    const input = list.current?.querySelector<HTMLElement>(`[data-requirement-id="${CSS.escape(focusId)}"] [role="textbox"]`)
    input?.scrollIntoView({ block: 'nearest' })
    input?.focus({ preventScroll: true })
    setFocusId(undefined)
  }, [focusId, footer, sessionOpen])
  const add = () => {
    // 只有本次打开后新建且从未改过的空行可复用，旧空行保留独立身份。
    const empty = items.find(item => item.id === fresh.current)
    if (empty && !empty.content && empty.enabled !== false && (!empty.stage || empty.stage === 'both')
      && (!empty.importance || empty.importance === 'required') && !empty.source && !empty.scope) {
      setFocusId(empty.id)
      return
    }
    const id = crypto.randomUUID()
    fresh.current = id
    save([...items, { id, content: '' }])
    setFocusId(id)
  }
  const move = (index: number, delta: number) => {
    fresh.current = undefined
    const next = [...items]
    next.splice(index + delta, 0, ...next.splice(index, 1))
    save(next)
  }
  const close = () => setOpen(false)
  const linked = new Set(document.edges?.filter(edge => edge.source_card === card.id && edge.target_port === 'acceptance_basis')
    .map(edge => edge.target_card))
  const targets = document.cards?.filter(target => target.type?.startsWith('model.') && linked.has(target.id)) ?? []
  const shots = document.cards?.filter((item): item is ShotDesignCard => item.type === 'direction.shot') ?? []
  const shot = shots.find(item => item.id === shotId)
  const missing = shot?.productions?.some(item => !linked.has(item.model_card_id))
  const editor = <Flex ref={list} vertical gap="middle" data-design-field="acceptance_requirements">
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
    {!review && <span>{uiText('关联验收要求不会修改提示词或自动发起检查。')}</span>}
    {onAcceptanceToggle && groups.map(group => <div key={group.id}>
      <Checkbox checked={document.edges?.some(edge => edge.target_card === card.id && edge.target_port === 'acceptance_basis' && edge.source_card === group.id) || false}
        disabled={disabled || !group.name?.trim()} onChange={event => onAcceptanceToggle(group.id, event.target.checked)}>
        {uiText('关联验收要求：{{name}}', { name: group.name || uiText('未命名') })}
      </Checkbox>
      <ul>{group.acceptance_requirements?.map(item => <li key={item.id}>{item.enabled === false && uiText('已停用')}{item.content}</li>)}</ul>
    </div>)}
    {onAcceptanceToggle && <strong>{uiText('本卡局部要求')}</strong>}
    {items.map((item, index) => {
      const update = (patch: Partial<AcceptanceRequirement>) => {
        if (item.id === fresh.current) fresh.current = undefined
        save(items.map(other => other.id === item.id ? { ...item, ...patch } : other))
      }
      const refs = item.document?.segments?.filter(part => part.kind === 'reference')
      return <Flex vertical gap="small" key={item.id} data-requirement-id={item.id}>
        {item.id === inspect?.diagnostic?.requirement_id && refs?.some(part => part.id === inspect?.diagnostic?.reference_id)
          && <small role="alert">{uiText('请先替换或移除验收要求中的引用')}</small>}
        {item.id === removedReference && !refs?.length && item.content.trim() &&
          <small role="status">{uiText('已移除最后一处引用，此要求将适用于全部关联目标。')}</small>}
        {review ? <PromptEditor compact allReferences document={document} card={card} candidates={candidates} disabled={disabled}
          fieldLabel={uiText('要求内容 {{index}}', { index: index + 1 })} fieldPlaceholder={uiText('例如：右手始终握伞')}
          value={item.document || { segments: [{ id: 'text', kind: 'text', text: item.content }] }}
          onChange={next => {
            const segments = (next.segments || []).filter((segment): segment is DesignFieldReference | DesignFieldText => segment.kind === 'reference' || segment.kind === 'text')
            const content = segments.map(segment => segment.kind === 'text' ? segment.text :
              candidates?.find(candidate => sourceKey(candidate.source) === sourceKey(segment.source))?.token || uiText('@缺失来源')).join('')
            if (!content.trim() || segments.some(part => part.kind === 'reference')) setRemovedReference(undefined)
            else if (refs?.length) setRemovedReference(item.id)
            update({ content, document: { segments } })
          }} /> : <Input.TextArea placeholder={uiText('例如：右手始终握伞')} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={16000} disabled={disabled} aria-label={uiText('要求内容 {{index}}', { index: index + 1 })} value={item.content} onChange={event => update({ content: event.target.value })} />}
        <Flex wrap gap="small" align="center">
          {!review && <Input style={{ width: 160 }} disabled={disabled} maxLength={1000} aria-label={uiText('适用范围')} placeholder={uiText('适用范围')} value={item.scope} onChange={event => update({ scope: event.target.value })} />}
          {!review && <Input style={{ width: 160 }} disabled={disabled} maxLength={1000} aria-label={uiText('来源')} placeholder={uiText('来源')} value={item.source} onChange={event => update({ source: event.target.value })} />}
          <Select aria-label={uiText('重要程度')} disabled={disabled} value={item.importance || 'required'} onChange={importance => update({ importance })}
            options={[{ value: 'required', label: uiText('必须') }, { value: 'advisory', label: uiText('建议') }]} />
          <Select aria-label={uiText('检查阶段')} disabled={disabled} value={item.stage || 'both'} onChange={stage => update({ stage })}
            options={[{ value: 'both', label: uiText('生成前后') }, { value: 'pre', label: uiText('生成前') }, { value: 'post', label: uiText('生成后') }]} />
          <Switch disabled={disabled} aria-label={uiText('启用')} checked={item.enabled !== false} onChange={enabled => update({ enabled })} />
          {review ? <Dropdown trigger={['click']} disabled={disabled} menu={{ items: [
            { key: 'up', label: uiText('上移'), disabled: !index, onClick: () => move(index, -1) },
            { key: 'down', label: uiText('下移'), disabled: index === items.length - 1, onClick: () => move(index, 1) },
            { key: 'remove', label: uiText('删除'), danger: true, onClick: () => save(items.filter(other => other.id !== item.id)) },
          ] }}>
            <WorkbenchButton variant="quiet" disabled={disabled} icon={<MoreOutlined />}
              aria-label={uiText('更多操作：{{name}}', { name: uiText('要求内容 {{index}}', { index: index + 1 }) })} />
          </Dropdown> : <>
            <WorkbenchButton disabled={disabled || !index} onClick={() => move(index, -1)}>{uiText('上移')}</WorkbenchButton>
            <WorkbenchButton disabled={disabled || index === items.length - 1} onClick={() => move(index, 1)}>{uiText('下移')}</WorkbenchButton>
            <WorkbenchButton disabled={disabled} variant="danger" onClick={() => save(items.filter(other => other.id !== item.id))}>{uiText('删除')}</WorkbenchButton>
          </>}
        </Flex>
        {review && item.source && <small className="check-requirement-source">{uiText('来源：{{name}}', { name: item.source })}</small>}
      </Flex>
    })}
    {!review && <WorkbenchButton disabled={disabled} onClick={() => save([...items, { id: crypto.randomUUID(), content: '' }])}>{uiText('添加要求')}</WorkbenchButton>}
    {review && footer && createPortal(<div className="check-requirement-actions">
      <div>
        <span>{uiText('启用 {{enabled}} 条 · 共 {{total}} 条', {
          enabled: active.length, total: items.length,
        })}</span>
        <AcceptanceTargetCount />
      </div>
      <LinkShotTargets />
      <WorkbenchButton variant="quiet" disabled={disabled || !onUndoDesign} onClick={onUndoDesign}>{uiText('撤销')}</WorkbenchButton>
      <WorkbenchButton variant="primary" disabled={disabled} onClick={add}>{uiText('添加要求')}</WorkbenchButton>
    </div>, footer)}
  </Flex>
  if (review || card.type === 'direction.criterion') return editor
  return <>
    <WorkbenchButton size="small" variant="quiet" onClick={() => setOpen(true)}>{uiText('验收要求')}</WorkbenchButton>
    <WorkbenchModal open={open} title={uiText('验收要求')} onCancel={close} footer={<WorkbenchButton variant="primary" onClick={close}>{uiText('完成')}</WorkbenchButton>}>
      {editor}
    </WorkbenchModal>
  </>
}
