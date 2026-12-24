import { useState } from 'react'
import { Alert, Button, Space } from 'antd'
import { ApiError, StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileRemoval({ file, projectId, onRemoved }: {
  file: FileDetailRead
  projectId: string
  onRemoved: () => void
}) {
  const uiText = useUiText()
  const [status, setStatus] = useState<'idle' | 'confirm' | 'saving' | 'blocked' | 'unknown'>('idle')
  if (!file.removal_project_ids?.includes(projectId)) return null
  if (status === 'idle') return <Button onClick={() => setStatus('confirm')}>{uiText("从项目移除")}</Button>

  const saving = status === 'saving'
  async function remove() {
    setStatus('saving')
    try {
      await StudioFilesService.removeFileProject({ fileId: file.id, projectId })
      onRemoved()
    } catch (error) {
      setStatus(error instanceof ApiError && error.status === 409 ? 'blocked' : 'unknown')
    }
  }
  return <section style={{ overflowWrap: 'anywhere' }}>
    <strong>{uiText("从项目移除")} · {file.projects?.[projectId]} · #{projectId}</strong>
    <p>{file.name} · #{file.id}</p>
    <p>{uiText("保留原件和其他项目的使用。移除后，你可能失去对原件的访问权限。")}</p>
    {status === 'blocked' && <Alert type="warning" message={uiText("本项目仍有使用或保护尚未核清。请查看使用位置，处理后重试。")} />}
    {status === 'unknown' && <Alert type="error" message={uiText("未能确认移除结果，请重新打开文件核对归属和权限。")} />}
    <Space wrap>
      <Button disabled={saving} onClick={() => setStatus('idle')}>{uiText("取消")}</Button>
      <Button type="primary" loading={saving} disabled={status === 'unknown'} onClick={remove}>{uiText("确认移除")}</Button>
    </Space>
  </section>
}
