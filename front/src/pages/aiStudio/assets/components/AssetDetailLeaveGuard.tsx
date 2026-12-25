import { useUiText } from '../../../../uiText'
import { Alert, Button, Modal, Space } from 'antd'
import { useCallback, useRef, useState } from 'react'
import { useBeforeUnload, useBlocker, type Blocker } from 'react-router-dom'

type Props = {
  navigationManaged?: boolean
  closeRequested?: boolean
  onDiscard?: () => void
  onContinue?: () => void
  onClose?: () => void | Promise<void>
  reviewDirty?: boolean
  dirty: boolean
  busy: boolean
  detecting: boolean
  canCancelDetection: boolean
  cancellingDetection: boolean
  savedActions?: string[]
  saveAction?: string
  partialSave: boolean
  save: () => Promise<boolean>
  cancelDetection: () => Promise<boolean>
}

/** 独立资产详情注册路由保护，内嵌档案继续由工作台统一管理。 */
function AssetLeaveDialog({ closeRequested = false, onContinue, onDiscard, onClose, dirty, reviewDirty, busy, detecting, canCancelDetection, cancellingDetection, partialSave, savedActions, saveAction, save, cancelDetection, blocker }: Props & { blocker?: Blocker }) {
  const uiText = useUiText()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const continueButton = useRef<HTMLButtonElement>(null)
  const saveLabel = saveAction ?? (partialSave && !dirty ? uiText("重试视角准备并离开") : uiText("保存并离开"))
  const stay = () => {
    if (lock.current || busy) return
    setError('')
    if (blocker?.state === 'blocked') blocker.reset()
    onContinue?.()
  }
  const leave = async (saveFirst: boolean) => {
    if ((!closeRequested && blocker?.state !== 'blocked') || lock.current || busy || detecting) return
    lock.current = true
    setSubmitting(true)
    setError('')
    try {
      if (saveFirst && !await save()) { setError(uiText("保存未完整完成，请处理页面提示后重试。")); return }
      if (!saveFirst && dirty) onDiscard?.()
      if (blocker?.state === 'blocked') blocker.proceed()
      else await onClose?.()
    } catch { setError(uiText("保存失败，编辑内容已保留。")) }
    finally { lock.current = false; setSubmitting(false) }
  }
  return <Modal title={busy ? uiText("当前操作尚未完成") : detecting ? uiText("智能检测进行中") : uiText("离开资产详情")}
    open={closeRequested || blocker?.state === 'blocked'} zIndex={2100} maskClosable={false}
    closable={!busy && !submitting} keyboard={!busy && !submitting} onCancel={stay}
    afterOpenChange={open => { if (open) continueButton.current?.focus() }}
    footer={<Space wrap>
      <Button ref={continueButton} disabled={busy || submitting} onClick={stay}>{detecting ? uiText("继续等待") : uiText("继续编辑")}</Button>
      {detecting ? <Button disabled={!canCancelDetection || cancellingDetection || submitting} onClick={async () => {
        if (lock.current) return
        lock.current = true
        setSubmitting(true)
        setError('')
        try { if (!await cancelDetection()) setError(uiText("取消检测失败，请重试或继续等待。")) }
        finally { lock.current = false; setSubmitting(false) }
      }}>{cancellingDetection ? uiText("等待取消确认") : uiText("取消检测")}</Button> : <>
        <Button danger disabled={busy || submitting} onClick={() => void leave(false)}>{dirty ? uiText("放弃修改并离开") : partialSave ? uiText("离开（档案已保存）") : uiText("离开")}</Button>
        {(dirty || partialSave) && <Button type="primary" aria-label={saveLabel} disabled={busy} loading={submitting} onClick={() => void leave(true)}>{saveLabel}</Button>}
      </>}
    </Space>}>
    <p>{busy ? uiText("请等待当前保存或提交完成，再决定是否离开。") : detecting ? uiText("检测结束或取消确认后，再处理未保存的修改。取消请求已受理不代表检测已经结束。") : dirty ? uiText("当前有未保存的修改，请选择保存、放弃或继续编辑。") : uiText("当前没有未保存的表单修改。")}</p>
    {reviewDirty && <Alert message={uiText('手改稿尚未提交。放弃修改会删除本次手改稿。')} />}
    {!!savedActions?.length && <Alert type="info" message={uiText("{{actions}}已生效，放弃未保存的修改不会撤销这些操作。", { actions: savedActions.join("、") })} />}
    {partialSave && <Alert type="warning" message={uiText("档案已保存，图片视角准备未完成。离开不会撤销已保存的档案。")} />}
    {error && <Alert type="error" message={error} />}
  </Modal>
}


function StandaloneAssetLeaveGuard(props: Props) {
  const { dirty, busy, detecting, partialSave } = props
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    // The list can repaginate after a save or resize while its drawer stays open.
    if (historyAction === 'REPLACE' && currentLocation.pathname === '/assets'
      && nextLocation.pathname === '/assets' && nextLocation.state?.assetLibraryPagination) {
      const currentTab = new URLSearchParams(currentLocation.search).get('tab') ?? 'actor'
      const nextTab = new URLSearchParams(nextLocation.search).get('tab') ?? 'actor'
      if (currentTab === nextTab) return false
    }
    return (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search)
      && (dirty || busy || detecting || partialSave)
  })
  useBeforeUnload(useCallback(event => {
    if (dirty || busy || detecting || partialSave) { event.preventDefault(); event.returnValue = '' }
  }, [dirty, busy, detecting, partialSave]))
  return <AssetLeaveDialog {...props} blocker={blocker} />
}

export function AssetDetailLeaveGuard(props: Props) {
  return props.navigationManaged ? <AssetLeaveDialog {...props} /> : <StandaloneAssetLeaveGuard {...props} />
}
