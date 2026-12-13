import { PromptEditor } from './PromptEditor'
import { sourceKey, type Candidate } from './promptRules'
import { AcceptanceTargetCount } from './AcceptanceCandidates'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MoreOutlined } from '@ant-design/icons'
import { Dropdown, Flex, Input, Select, Switch } from 'antd'
import type { DesignFieldReference, DesignFieldText, CheckCard, AcceptanceRequirement } from '../../../services/generated'
import { WorkbenchButton } from '../../../components/workbench/WorkbenchButton'
import { useUiText } from '../../../uiText'
import { LinkShotTargets } from './LinkShotTargets'
import type { CanvasInspectTarget } from './canvasDiagnosticNavigation'
import type { CardRendererProps } from './rendererRegistry'

type Props = Pick<CardRendererProps, 'document' | 'disabled' | 'onChange'> & {
  inspect?: CanvasInspectTarget
  candidates?: Candidate[]
  footer?: HTMLElement | null
  sessionOpen?: boolean
  onUndoDesign?: () => void
  card: CheckCard
}

export function AcceptanceRequirementsEditor({ card, inspect, candidates, document, disabled, onChange, sessionOpen, footer, onUndoDesign }: Props) {
  const uiText = useUiText()
  const items = card.acceptance_requirements || []
  const active = items.filter(item => item.enabled !== false && item.content.trim())
  const save = (next: AcceptanceRequirement[]) => onChange({ ...card, acceptance_requirements: next })
  const list = useRef<HTMLDivElement>(null)
  const fresh = useRef<string>()
  const [focusId, setFocusId] = useState<string>()
  const [removedReference, setRemovedReference] = useState<string>()
  const path = inspect?.diagnostic?.path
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
  return <Flex ref={list} vertical gap="middle" data-design-field="acceptance_requirements">
    <label>{uiText('验收卡名称')}<Input aria-label={uiText('验收卡名称')} disabled={disabled}
      value={card.name} onChange={event => onChange({ ...card, name: event.target.value })} /></label>
    {items.map((item, index) => {
      const update = (patch: Partial<AcceptanceRequirement>) => {
        if (item.id === fresh.current) fresh.current = undefined
        save(items.map(other => other.id === item.id ? { ...item, ...patch } : other))
      }
      const refs = item.document?.segments?.filter(part => part.kind === 'reference')
      return <Flex vertical gap="small" key={item.id} data-requirement-id={item.id}>
        {Array.isArray(path) && path[0] === 'acceptance_requirements' && path[1] === item.id && refs?.some(part => part.id === inspect?.diagnostic?.segment_id)
          && <small role="alert">{uiText('请先替换或移除验收要求中的引用')}</small>}
        {item.id === removedReference && !refs?.length && item.content.trim() &&
          <small role="status">{uiText('已移除最后一处引用，此要求将适用于全部关联目标。')}</small>}
        <PromptEditor compact allReferences document={document} card={card} candidates={candidates} disabled={disabled}
          fieldLabel={uiText('要求内容 {{index}}', { index: index + 1 })} fieldPlaceholder={uiText('例如：右手始终握伞')}
          value={item.document || { segments: [{ id: 'text', kind: 'text', text: item.content }] }}
          onChange={next => {
            const segments = (next.segments || []).filter((segment): segment is DesignFieldReference | DesignFieldText => segment.kind === 'reference' || segment.kind === 'text')
            const content = segments.map(segment => segment.kind === 'text' ? segment.text :
              candidates?.find(candidate => sourceKey(candidate.source) === sourceKey(segment.source))?.token || uiText('@缺失来源')).join('')
            if (!content.trim() || segments.some(part => part.kind === 'reference')) setRemovedReference(undefined)
            else if (refs?.length) setRemovedReference(item.id)
            update({ content, document: { segments } })
          }} />
        <Flex wrap gap="small" align="center">
          <Select aria-label={uiText('重要程度')} disabled={disabled} value={item.importance || 'required'} onChange={importance => update({ importance })}
            options={[{ value: 'required', label: uiText('必须') }, { value: 'advisory', label: uiText('建议') }]} />
          <Select aria-label={uiText('检查阶段')} disabled={disabled} value={item.stage || 'both'} onChange={stage => update({ stage })}
            options={[{ value: 'both', label: uiText('生成前后') }, { value: 'pre', label: uiText('生成前') }, { value: 'post', label: uiText('生成后') }]} />
          <Switch disabled={disabled} aria-label={uiText('启用')} checked={item.enabled !== false} onChange={enabled => update({ enabled })} />
          <Dropdown trigger={['click']} disabled={disabled} menu={{ items: [
            { key: 'up', label: uiText('上移'), disabled: !index, onClick: () => move(index, -1) },
            { key: 'down', label: uiText('下移'), disabled: index === items.length - 1, onClick: () => move(index, 1) },
            { key: 'remove', label: uiText('删除'), danger: true, onClick: () => save(items.filter(other => other.id !== item.id)) },
          ] }}>
            <WorkbenchButton variant="quiet" disabled={disabled} icon={<MoreOutlined />}
              aria-label={uiText('更多操作：{{name}}', { name: uiText('要求内容 {{index}}', { index: index + 1 }) })} />
          </Dropdown>
        </Flex>
        {item.source && <small className="check-requirement-source">{uiText('来源：{{name}}', { name: item.source })}</small>}
      </Flex>
    })}
    {footer && createPortal(<div className="check-requirement-actions">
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
}
