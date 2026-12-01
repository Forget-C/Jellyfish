import { Alert } from 'antd'
import { useUiText } from '../../uiText'
import { WorkbenchButton } from './WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from './WorkbenchModal'

/** Confirm a permanent conversation reset using the owning profile's guard and request. */
export function WorkbenchConversationReset({ open, pending, error, onCancel, onConfirm }: {
  open: boolean
  pending: boolean
  error?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const uiText = useUiText()
  return <WorkbenchModal open={open} title={uiText('永久清除当前对话')} width={480}
    closable={!pending} keyboard={!pending} mask={{ closable: !pending }} onCancel={onCancel}
    footer={<WorkbenchDialogActions secondary={<WorkbenchButton variant="quiet" disabled={pending} onClick={onCancel}>
      {uiText('取消')}
    </WorkbenchButton>}>
      <WorkbenchButton variant="danger" loading={pending} onClick={onConfirm}>{uiText('永久清除对话')}</WorkbenchButton>
    </WorkbenchDialogActions>}>
    <p>{uiText('旧消息、待办和未发送内容将永久清除，新对话将使用默认设置。')}</p>
    <p>{uiText('已经保存的内容、文件和独立任务仍可在原处查看。')}</p>
    {error && <Alert type="error" role="alert" message={error} />}
  </WorkbenchModal>
}
