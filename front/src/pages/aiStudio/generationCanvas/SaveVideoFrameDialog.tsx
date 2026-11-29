import { useRef, useState } from 'react'
import { Alert } from 'antd'
import { StudioGenerationCanvasesService as Canvases } from '../../../services/generated'
import { WorkbenchButton as Button } from '../../../components/workbench/WorkbenchButton'
import { WorkbenchDialogActions, WorkbenchModal } from '../../../components/workbench/WorkbenchModal'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { VideoFramePicker } from './VideoFramePicker'

export type FramePickerSource = { fileId: string; version: string; selectionId: string | null }

export function SaveVideoFrameDialog({ source, projectId, canvasId, cardId, disabled, onClose }: {
  source: FramePickerSource; projectId: string; canvasId: string; cardId: string; disabled?: boolean; onClose: () => void
}) {
  const uiText = useUiText()
  const [atMs, setAtMs] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<{ atMs: number; requestId: string }>()
  const submitting = useRef(false)
  const submit = async () => {
    if (atMs === undefined || disabled || submitting.current) return
    submitting.current = true
    setBusy(true); setError('')
    const request = pending.current?.atMs === atMs ? pending.current : { atMs, requestId: crypto.randomUUID() }
    pending.current = request
    try {
      await Canvases.canvasConfirmFrame({ projectId, canvasId, cardId, requestBody: { request_id: request.requestId,
        source_version: source.version, expected_selection_id: source.selectionId, at_ms: atMs } })
      onClose()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return <WorkbenchModal title={uiText("选帧为图片")} open width={640} closable={!busy} maskClosable={!busy} keyboard={!busy}
    onCancel={onClose} footer={<WorkbenchDialogActions secondary={<Button disabled={busy} onClick={onClose}>{uiText("取消")}</Button>}>
      <Button variant="primary" disabled={disabled || atMs === undefined} loading={busy} onClick={() => void submit()}>{uiText("使用此帧")}</Button>
    </WorkbenchDialogActions>}>
    <VideoFramePicker fileId={source.fileId} disabled={busy || disabled} onPosition={setAtMs} />
    {error && <Alert type="error" message={error} />}
  </WorkbenchModal>
}
