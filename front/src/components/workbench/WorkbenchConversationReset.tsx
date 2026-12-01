import { Alert } from 'antd'
import { useRef } from 'react'
import { useUiText } from '../../uiText'
import { WorkbenchButton } from './WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from './WorkbenchModal'

/** Confirm a permanent conversation reset using the owning profile's guard and request. */
export function WorkbenchConversationReset({ open, pending, error, target, onCancel, onConfirm, onClosed }: {
  open: boolean
  pending: boolean
  error?: string
  target?: string
  onCancel: () => void
  onConfirm: () => void
  onClosed?: () => void
}) {
  const uiText = useUiText()
  const cancel = useRef<HTMLElement>(null)
  return <WorkbenchModal open={open} title={target
    ? <span style={{ overflowWrap: 'anywhere' }}>{uiText('永久清除对话「{{value1}}」', {value1: target})}</span>
    : uiText('永久清除当前对话')} width={480}
    closable={!pending} keyboard={!pending} mask={{ closable: !pending }} onCancel={onCancel}
    afterOpenChange={opened => {
      if (opened) cancel.current?.focus()
      else onClosed?.()
    }}
    footer={<WorkbenchDialogActions secondary={<WorkbenchButton ref={cancel} variant="quiet" disabled={pending} onClick={onCancel}>
      {uiText('取消')}
    </WorkbenchButton>}>
      <WorkbenchButton variant="danger" loading={pending} onClick={onConfirm}>{uiText('永久清除对话')}</WorkbenchButton>
    </WorkbenchDialogActions>}>
    <p>{uiText('旧消息、待办和未发送内容将永久清除，新对话将使用默认设置。')}</p>
    <p>{uiText('已经保存的内容、文件和独立任务仍可在原处查看。')}</p>
    {error && <Alert type="error" role="alert" message={error} />}
  </WorkbenchModal>
}
