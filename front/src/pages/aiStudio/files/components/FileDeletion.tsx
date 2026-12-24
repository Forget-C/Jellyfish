import { useRef, useState } from 'react'
import { Alert, Button, Space, message } from 'antd'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileDeletion({ file, projectId, onAccepted }: {
  file: FileDetailRead; projectId?: string; onAccepted: () => void
}) {
  const uiText = useUiText()
  const [status, setStatus] = useState<'idle' | 'confirm' | 'saving' | 'failed'>('idle')
  const trigger = useRef<HTMLButtonElement>(null)
  const saving = status === 'saving'

  async function submit() {
    if (status !== 'confirm') return
    setStatus('saving')
    try {
      await StudioFilesService.deleteFileApiApiV1StudioFilesFileIdDelete({ fileId: file.id, projectId })
      message.info(uiText("删除申请已受理，正在后台清理原件。"))
      onAccepted()
    } catch {
      setStatus('failed')
    }
  }

  return <section style={{ overflowWrap: 'anywhere' }}>
    <Button ref={trigger} danger hidden={status !== 'idle'} onClick={() => setStatus('confirm')}>{uiText("删除文件")}</Button>
    {status !== 'idle' && <>
      <strong>{uiText("删除文件")} · {file.name} · #{file.id}</strong>
      {projectId && <div>{file.projects?.[projectId]} · #{projectId}</div>}
      <p>{projectId
        ? uiText("将解除本项目归属并永久删除原件。所有人都无法再使用原件，且不可恢复。")
        : uiText("无项目归属。删除后所有人都无法再使用原件，且不可恢复。")}</p>
      {status === 'failed' && <Alert type="warning" message={uiText("未能确认删除结果，请重新打开文件核对归属、使用和权限。")} />}
      <Space wrap>
        <Button autoFocus disabled={saving} onClick={() => {
          setStatus('idle')
          requestAnimationFrame(() => trigger.current?.focus())
        }}>{uiText("取消")}</Button>
        <Button danger type="primary" loading={saving} disabled={status === 'failed'} onClick={submit}>{uiText("确认删除")}</Button>
      </Space>
    </>}
  </section>
}
