import type { ReactNode, Ref } from 'react'
import { RightOutlined } from '@ant-design/icons'
import { Checkbox } from 'antd'
import './workbenchChatDecision.css'

/** Shared presentation for a chat question or approval. The caller owns the decision and its timing. */
export function WorkbenchChatDecision({ title, context, meta, children, actions, ariaLabel, headingRef }: {
  title: string
  context?: string
  meta?: ReactNode
  children: ReactNode
  actions?: ReactNode
  ariaLabel?: string
  headingRef?: Ref<HTMLHeadingElement>
}) {
  return <section className="wb-chat-decision" aria-label={ariaLabel ?? title}>
    <header className="wb-chat-decision-heading">
      {context && <small className="wb-chat-decision-context">{context}</small>}
      <h4 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h4>
      {meta && <small>{meta}</small>}
    </header>
    {children}
    {actions && <div className="wb-chat-decision-actions">{actions}</div>}
  </section>
}

/** Direct answers are buttons. Approval groups remain independently selectable checkboxes. */
export function WorkbenchChatChoice({ children, description, disabled, checked, onChoose, buttonRef }: {
  children: ReactNode
  description?: string
  disabled?: boolean
  checked?: boolean
  onChoose: () => void
  buttonRef?: Ref<HTMLButtonElement>
}) {
  if (checked !== undefined) return <Checkbox className="wb-chat-choice" checked={checked} disabled={disabled}
    onChange={onChoose}>{children}</Checkbox>
  return <button type="button" className="wb-chat-choice" disabled={disabled} onClick={onChoose} ref={buttonRef}>
    <span>{children}{description && <small>{description}</small>}</span>
    <RightOutlined aria-hidden="true" />
  </button>
}
