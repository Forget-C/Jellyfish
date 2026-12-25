import { useFileConfirmation } from './useFileConfirmation'
import { useRef, useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { Alert, Button, Space, message } from 'antd'
import { ApiError, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileRemoval({ file, projectId: fixedProject, onRemoved }: {
  file: FileDetailRead
  projectId?: string
  onRemoved: () => void
}) {
  const confirm = useFileConfirmation(file.id, 'remove')
  const uiText = useUiText()
  const [status, setStatus] = useState<'idle' | 'confirm' | 'saving' | 'blocked' | 'denied' | 'unknown' | 'reversed'>('idle')
  const [reason, setReason] = useState('')
  const [selected, setSelected] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const targets = file.removal_project_ids ?? []
  if (!targets.length || (fixedProject && !targets.includes(fixedProject))) return null
  const projectId = fixedProject ?? selected
  if (status === 'idle') return <Button ref={trigger} onClick={() => setStatus('confirm')}>{uiText("从项目移除")}</Button>

  const saving = status === 'saving'
  async function remove() {
    if (saving || !targets.includes(projectId)) return
    setStatus('saving')
    try {
      const result = await confirm(projectId)
      if (!result) setStatus('unknown')
      else if (result.present) setStatus('reversed')
      else {
        void message.success(uiText('已从项目移除'))
        onRemoved()
      }
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        setReason(uiText(apiErrorMessage(error)))
        setStatus(error.status === 409 ? 'blocked' : 'denied')
      } else setStatus('unknown')
    }
  }
  return <section style={{ overflowWrap: 'anywhere' }}>
    {!fixedProject && <div className="file-join">
      <select autoFocus aria-label={uiText("移除归属的项目")} value={selected} disabled={saving || status === 'unknown'}
        onChange={event => { setSelected(event.target.value); setStatus('confirm') }}>
        <option value="">{uiText("选择目标项目")}</option>
        {targets.map(id => <option key={id} value={id}>{file.projects?.[id]} · #{id}</option>)}
      </select>
    </div>}
    {projectId && <>
      <strong>{uiText("从项目移除")} · {file.projects?.[projectId]} · #{projectId}</strong>
      <p>{file.name} · #{file.id}</p>
      <p>{uiText("保留原件和其他项目的使用。移除后，你可能失去对原件的访问权限。")}</p>
      {status === 'blocked' && <Alert type="warning" description={reason} message={uiText("本项目仍有使用或保护尚未核清。请查看使用位置，处理后重试。")} />}
      {status === 'denied' && <Alert type="error" description={reason} message={uiText("移除被拒，请重新打开文件核对归属和权限。")} />}
      {status === 'reversed' && <Alert type="warning" message={uiText("原请求已移除归属，当前已重新加入。")} />}
      {status === 'unknown' && <Alert type="error" message={uiText("未能确认移除结果，请重新打开文件核对归属和权限。")} />}
    </>}
    <Space wrap>
      <Button autoFocus={!!fixedProject} disabled={saving} onClick={() => {
        setSelected('')
        setStatus('idle')
        requestAnimationFrame(() => trigger.current?.focus())
      }}>{uiText("取消")}</Button>
      {projectId && <Button type="primary" loading={saving} disabled={status === 'unknown' || status === 'denied'} onClick={remove}>{uiText("确认移除")}</Button>}
    </Space>
  </section>
}
