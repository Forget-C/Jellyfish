import { useEffect, useState } from 'react'
import { Alert, Button } from 'antd'
import { StudioFilesService, type FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

export function FileJoin({ file, onJoined }: {
  file: FileDetailRead
  onJoined: (id: string, name: string) => void
}) {
  const uiText = useUiText()
  const [targets, setTargets] = useState<Record<string, string> | null>()
  const [target, setTarget] = useState('')
  const [status, setStatus] = useState<'idle' | 'saving' | 'added' | 'error'>('idle')
  useEffect(() => {
    const request = StudioFilesService.fileJoinTargets({ fileId: file.id })
    void request.then(({ data }) => setTargets(data ?? null))
      .catch(() => { if (!request.isCancelled) setTargets(null) })
    return () => request.cancel()
  }, [file.id])
  if (targets === undefined) return null
  if (!targets || !Object.keys(targets).length) return <p>{uiText("暂无法加入项目")}</p>
  const saving = status === 'saving'
  const existing = !!target && Object.prototype.hasOwnProperty.call(file.projects ?? {}, target)
  async function join() {
    if (!target || !targets || saving || existing) return
    setStatus('saving')
    try {
      const { data } = await StudioFilesService.joinFileProject({ fileId: file.id, projectId: target })
      if (typeof data !== 'boolean') throw new Error()
      onJoined(target, targets[target])
      setStatus(data ? 'added' : 'idle')
    } catch {
      setStatus('error')
    }
  }
  return <div className="file-join">
    <select aria-label={uiText("目标项目")} value={target} disabled={saving}
      onChange={event => { setTarget(event.target.value); setStatus('idle') }}>
      <option value="">{uiText("选择目标项目")}</option>
      {Object.entries(targets).map(([id, name]) => <option key={id} value={id}>{name} · #{id}</option>)}
    </select>
    {target && (existing
      ? <p role="status">{status === 'added' ? uiText("已加入项目") : uiText("已在此项目中")}</p>
      : <>
        <p>{file.name} → {targets[target]} · #{target}</p>
        <p>{uiText("目标项目将共用原件，不复制项目资料或生成历史。")}</p>
        {status === 'error' && <Alert type="error" message={uiText("加入失败，请核对文件和项目权限后重试")} />}
        <Button type="primary" loading={saving} onClick={join}>{uiText("确认加入项目")}</Button>
      </>)}
  </div>
}
