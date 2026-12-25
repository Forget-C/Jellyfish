import { WorkbenchButton } from '../../../../components/workbench/WorkbenchButton'
import { useFileConfirmation } from './useFileConfirmation'
import { useEffect, useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileJoin({ file, projectId, disabled, onJoined }: {
  projectId?: string
  disabled?: boolean
  file: FileDetailRead
  onJoined: (detail: FileDetailRead) => void
}) {
  const confirm = useFileConfirmation(file.id, 'join')
  const uiText = useUiText()
  const [targets, setTargets] = useState<Record<string, string> | null>()
  const [target, setTarget] = useState(projectId ?? '')
  const [status, setStatus] = useState<'idle' | 'saving' | 'added' | 'error' | 'reversed' | 'unknown' | 'confirmed'>('idle')
  useEffect(() => {
    const request = StudioFilesService.fileJoinTargets({ fileId: file.id })
    void request.then(({ data }) => setTargets(data ?? null))
      .catch(() => { if (!request.isCancelled) setTargets(null) })
    return () => request.cancel()
  }, [file.id])
  if (targets === undefined) return null
  if (!targets || !Object.keys(targets).length || (projectId && !Object.prototype.hasOwnProperty.call(targets, projectId))) return <p>{uiText("暂无法加入项目")}</p>
  const saving = status === 'saving'
  const existing = !!target && Object.prototype.hasOwnProperty.call(file.projects ?? {}, target)
  async function join() {
    if (disabled || !target || !targets || saving || existing) return
    setStatus('saving')
    let committed = false
    try {
      const result = await confirm(target)
      if (!result) {
        setStatus('unknown')
        return
      }
      committed = true
      const { data } = await StudioFilesService.getFileDetailApiV1StudioFilesFileIdGet({ fileId: file.id })
      if (data?.id !== file.id) throw new Error()
      onJoined(data)
      setStatus(!data.projects?.[target] ? 'reversed' : result.changed ? 'added' : 'idle')
    } catch {
      setStatus(committed ? 'confirmed' : 'error')
    }
  }
  const action = {
    loading: saving,
    disabled: disabled || status === 'confirmed',
    onClick: join,
    children: uiText("确认加入项目"),
  }
  return <div className="file-join">
    {!projectId && <select aria-label={uiText("目标项目")} value={target} disabled={saving}
      onChange={event => { setTarget(event.target.value); setStatus('idle') }}>
      <option value="">{uiText("选择目标项目")}</option>
      {Object.entries(targets).map(([id, name]) => <option key={id} value={id}>{name} · #{id}</option>)}
    </select>}
    {target && (existing
      ? <p role="status">{status === 'added' ? uiText("已加入项目") : uiText("已在此项目中")}</p>
      : <>
        <p>{file.name} → {targets[target]} · #{target}</p>
        <p>{uiText("目标项目将共用原件，不复制项目资料或生成历史。")}</p>
        {status === 'unknown' && <Alert type="warning" message={uiText("尚未核实加入结果，重试时会先查询原请求。")} />}
        {status === 'confirmed' && <Alert type="warning" message={uiText("加入请求已完成，详情刷新失败，请重新打开文件核对。")} />}
        {status === 'reversed' && <Alert type="warning" message={uiText("原请求已完成，当前已不在该项目中。")} />}
        {status === 'error' && <Alert type="error" message={uiText("加入失败，请核对文件和项目权限后重试")} />}
        {projectId ? <WorkbenchButton variant="primary" {...action} /> : <Button type="primary" {...action} />}
      </>)}
  </div>
}
