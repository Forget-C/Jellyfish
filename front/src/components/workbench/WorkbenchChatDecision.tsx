import { createContext, useContext, useId, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRightOutlined, CheckOutlined, CloseOutlined } from '@ant-design/icons'
import { Checkbox } from 'antd'
import { useUiText } from '../../uiText'
import { WorkbenchIconButton } from './WorkbenchButton'
import './workbenchChatDecision.css'

export type WorkbenchChatDecisionPlacement = {
  target: HTMLElement | null
  open: boolean
  setOpen: (open: boolean) => void
  disabled?: boolean
  queue?: { key: string; register: (key: string) => () => void }
}

const CloseDecision = createContext<(() => void) | undefined>(undefined)

/** Keeps an entry in the original message while presenting the active decision beside the composer. */
export function WorkbenchChatDecisionEntry({ title, summary, placement, children }: {
  title: string
  summary?: ReactNode
  placement: WorkbenchChatDecisionPlacement
  children: ReactNode
}) {
  const id = useId()
  const entry = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const focusOnOpen = useRef(false)
  const { open, target, setOpen } = placement
  const { key: queueKey, register } = placement.queue ?? {}
  useLayoutEffect(() => {
    if (queueKey && register) return register(queueKey)
  }, [queueKey, register])
  useLayoutEffect(() => {
    if (!open || !target || (!focusOnOpen.current && !queueKey)) return
    focusOnOpen.current = false
    if (!panel.current?.contains(document.activeElement)) panel.current?.querySelector<HTMLHeadingElement>('h4')?.focus()
  }, [open, target, queueKey])
  const close = () => {
    setOpen(false)
    entry.current?.focus()
  }
  return <>
    {!queueKey && <div className="wb-chat-decision-entry">
      <button ref={entry} type="button" disabled={placement.disabled} aria-expanded={open} aria-controls={open && target ? id : undefined}
        onClick={() => {
          if (open) panel.current?.querySelector<HTMLHeadingElement>('h4')?.focus()
          else {
            focusOnOpen.current = true
            setOpen(true)
          }
        }}>
        {title}<ArrowRightOutlined aria-hidden="true" />
      </button>
      {summary}
    </div>}
    {open && target && createPortal(<div ref={panel} id={id} className="wb-chat-decision-panel" data-automatic={!!queueKey}
      onKeyDown={event => {
        if (queueKey || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
          (event.target instanceof HTMLElement && event.target.getAttribute('aria-expanded') === 'true')) return
        event.stopPropagation()
        close()
      }}>
      <CloseDecision.Provider value={queueKey ? undefined : close}>{children}</CloseDecision.Provider>
    </div>, target)}
  </>
}

/** Shared presentation for a chat question or approval. The caller owns the decision and its timing. */
export function WorkbenchChatDecision({ title, context, kind, meta, children, actions, ariaLabel, headingRef }: {
  title: string
  context?: string
  kind?: { label: string; icon: ReactNode }
  meta?: ReactNode
  children: ReactNode
  actions?: ReactNode
  ariaLabel?: string
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const uiText = useUiText()
  const close = useContext(CloseDecision)
  return <section className="wb-chat-decision" aria-label={ariaLabel ?? title}>
    <header className="wb-chat-decision-heading">
      {kind && <small className="wb-chat-decision-kind">{kind.icon}{kind.label}</small>}
      {context && <small className="wb-chat-decision-context">{context}</small>}
      <h4 ref={headingRef} tabIndex={-1}>{title}</h4>
      {meta && <small>{meta}</small>}
      {close && <span className="wb-chat-decision-close">
        <WorkbenchIconButton label={uiText('收起确认卡')} variant="quiet" tooltipTrigger={['hover', 'focus']}
          icon={<CloseOutlined aria-hidden="true" />} onClick={close} />
      </span>}
    </header>
    {children}
    {actions && <div className="wb-chat-decision-actions">{actions}</div>}
  </section>
}

/** Direct answers are buttons. Approval groups remain independently selectable checkboxes. */
export function WorkbenchChatChoice({ children, description, disabled, checked, selected, onChoose, buttonRef }: {
  children: ReactNode
  description?: string
  disabled?: boolean
  checked?: boolean
  selected?: boolean
  onChoose: () => void
  buttonRef?: Ref<HTMLButtonElement>
}) {
  if (checked !== undefined) return <Checkbox className="wb-chat-choice" checked={checked} disabled={disabled}
    onChange={onChoose}>{children}</Checkbox>
  return <button type="button" className="wb-chat-choice" disabled={disabled} aria-pressed={selected}
    onClick={onChoose} ref={buttonRef}>
    <span>{children}{description && <small>{description}</small>}</span>
    {selected ? <CheckOutlined aria-hidden="true" /> : <ArrowRightOutlined aria-hidden="true" />}
  </button>
}
