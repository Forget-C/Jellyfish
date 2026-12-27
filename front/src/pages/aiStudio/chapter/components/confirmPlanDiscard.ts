import { Modal } from 'antd'
import { uiText } from '../../../../uiText'

/** 在当前编辑器上确认实际丢弃范围。取消后继续操作原入口。 */
export function confirmPlanDiscard(title: string, action = uiText('放弃修改')) {
  const source = document.activeElement
  return new Promise<boolean>(resolve => {
    let discard = false
    Modal.confirm({
      title, okText: action, cancelText: uiText('继续编辑'), autoFocusButton: 'cancel',
      okButtonProps: { danger: true },
      onOk: () => { discard = true },
      afterClose: () => {
        if (!discard && source instanceof HTMLElement) source.focus({ preventScroll: true })
        resolve(discard)
      },
    })
  })
}
