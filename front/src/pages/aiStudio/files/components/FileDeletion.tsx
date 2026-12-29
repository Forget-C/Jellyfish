import { FileDeletionProgress } from './FileDeletionProgress'
import { hasFileDraft } from '../fileDraft'
import { useRef, useState } from 'react'
import { Alert, Button, Space, notification } from 'antd'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { ApiError, StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileDeletion({ file, projectId, onAccepted, onCancel }: {
  file: FileDetailRead; projectId?: string; onAccepted: () => void; onCancel?: () => void
}) {
  const uiText = useUiText()
  const [status, setStatus] = useState<'idle' | 'confirm' | 'saving' | 'failed' | 'draft'>('idle')
  const [reason, setReason] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const saving = status === 'saving'
  const projects = Object.entries(file.projects ?? {})

  async function submit() {
    if (status !== 'confirm') return
    setStatus('saving')
    try {
      if (await hasFileDraft(file.id)) {
        setStatus('draft')
        return
      }
      await StudioFilesService.deleteFileApiApiV1StudioFilesFileIdDelete({
        fileId: file.id, projectId, confirmedRevision: file.deletion_revision ?? undefined,
        confirmedHistory: file.history_eligibility === 'extra_confirmation' ? 'include' : undefined,
        confirmedProjectIds: projectId || !projects.length ? undefined : projects.map(([id]) => id),
      })
      notification.info({
        key: file.id, duration: 0, message: uiText("删除申请已受理"),
        description: <><div style={{ overflowWrap: 'anywhere' }}>{file.name} · #{file.id}</div>
          <FileDeletionProgress fileId={file.id} /></>,
      })
      onAccepted()
    } catch (error) {
      setReason(error instanceof ApiError && error.status >= 400 && error.status < 500 ? uiText(apiErrorMessage(error)) : '')
      setStatus('failed')
    }
  }

  return <section style={{ overflowWrap: 'anywhere' }}>
    <Button ref={trigger} danger hidden={status !== 'idle'} onClick={() => setStatus('confirm')}>{uiText("删除文件")}</Button>
    {status !== 'idle' && <>
      <strong>{uiText("删除文件")} · {file.name} · #{file.id}</strong>
      {projects.map(([id, name]) => <div key={id}>{name} · #{id}</div>)}
      <p>{projectId
        ? uiText("将解除本项目归属并永久删除原件。所有人都无法再使用原件，且不可恢复。")
        : projects.length
          ? uiText("将解除以上所有项目归属并永久删除原件。所有人都无法再使用原件，且不可恢复。")
          : uiText("无项目归属。删除后所有人都无法再使用原件，且不可恢复。")}</p>
      <p>{file.history_eligibility === 'eligible'
        ? uiText('仅历史使用。删除后保留生成条件和原结论，不能再播放、下载、另存或选用原件。')
        : uiText("删除后保留文件记录，无法再预览或下载原件。")}</p>
      {status === 'draft' && <Alert type="warning" message={uiText("请先保存或放弃其他标签页中未保存的选图，再重新核对删除。")} />}
      {status === 'failed' && <Alert type="warning" message={reason || uiText("未能确认删除结果，请以核对进度为准。")}
        description={!reason && <FileDeletionProgress key={file.id} fileId={file.id} />} />}
      <Space wrap>
        <Button autoFocus disabled={saving} onClick={() => {
          setStatus('idle')
          onCancel?.()
          requestAnimationFrame(() => trigger.current?.focus())
        }}>{uiText("取消")}</Button>
        <Button danger type="primary" loading={saving} disabled={status === 'failed' || status === 'draft'} onClick={submit}>{uiText("确认删除")}</Button>
      </Space>
    </>}
  </section>
}
