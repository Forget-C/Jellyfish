import { useRef } from 'react'
import { Button, Modal, Space, Typography } from 'antd'
import { useUiText } from '../../uiText'

type Props = {
  open: boolean
  drawerId: string
  onContinue: () => void
  onDiscard: () => void
  onKeep?: () => void
}

export function DrawerDiscardDialog({ open, drawerId, onContinue, onDiscard, onKeep }: Props) {
  const uiText = useUiText()
  const stay = useRef<HTMLButtonElement>(null)

  return (
    <Modal className="drawer-discard-dialog" title={uiText("放弃未保存的修改？")} open={open} centered width="min(360px, calc(100vw - 32px))"
      closable={false} maskClosable={false} onCancel={onContinue}
      afterOpenChange={visible => {
        if (visible) stay.current?.focus({ preventScroll: true })
        else {
          // Keyboard activation of outside navigation can leave the trigger outside the drawer.
          const drawer = document.getElementById(drawerId)
          if (drawer && !drawer.contains(document.activeElement)) drawer.querySelector('button')?.focus({ preventScroll: true })
        }
      }}
      footer={<Space wrap>
        <Button danger onClick={onDiscard}>{uiText("放弃修改")}</Button>
        {onKeep && <Button onClick={onKeep}>{uiText("保留本机稿并离开")}</Button>}
        <Button type="primary" ref={stay} onClick={onContinue}>{uiText("继续编辑")}</Button>
      </Space>}>
      <Typography.Text type="secondary">{onKeep ? uiText("放弃仅清除本机输入，不取消任务或删除成果。") : uiText("离开后，本次填写的内容将丢失。")}</Typography.Text>
    </Modal>
  )
}
