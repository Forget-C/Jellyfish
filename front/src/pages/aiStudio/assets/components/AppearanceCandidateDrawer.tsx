import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Image, Input, Spin } from 'antd'
import { FilmService, StudioGenerationTasksService, StudioProjectsService, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { ResourceEditorFrame } from './ResourceEditorFrame'

/** 关闭抽屉只停止查看，已受理的候选由统一任务继续执行。 */
export function AppearanceCandidateDrawer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const id = useId()
  const t = useUiText()
  const [project, setProject] = useState('')
  const [appearance, setAppearance] = useState('')
  const [taskId, setTaskId] = useState('')
  const [result, setResult] = useState<TaskResultRead>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)

  useEffect(() => {
    const request = StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
    request.then(({ data }) => setProject(data?.name ?? ''))
      .catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId])

  useEffect(() => {
    if (!taskId) return
    let active = true
    let timer: number | undefined
    const read = async () => {
      try {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
        if (!active || !data) return
        setResult(data)
        if (data.status === 'queued' || data.status === 'running') timer = window.setTimeout(read, 1500)
      } catch (cause) {
        if (active) setError(apiErrorMessage(cause))
      }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [taskId])

  const submit = async () => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody: { appearance: appearance.trim() } })
      if (!data) throw new Error(t('未收到任务编号'))
      setTaskId(data.task_id)
    } catch (cause) {
      locked.current = false
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const output = result?.outputs?.[0]
  return <ResourceEditorFrame id={id} className="resource-upload-drawer" open drawer drawerWidth={720}
    title={t('智能创建')} backLabel={t('返回')} onClose={onClose}
    actions={taskId ? <Button onClick={onClose}>{t('关闭')}</Button> :
      <Button type="primary" loading={busy} disabled={!project || !appearance.trim()} onClick={submit}>{t('生成候选')}</Button>}>
    <div className="resource-editor-fields resource-upload-form">
      <strong>{project} · {t('外貌候选 · 1 张辨识图')}</strong>
      <label>{t('外貌要求')}<Input.TextArea aria-label={t('外貌要求')} maxLength={8000} rows={5} value={appearance}
        disabled={!!taskId || busy} onChange={event => setAppearance(event.target.value)} /></label>
      <p>{t('仅生成候选，选图确认后才创建演员。')}</p>
      {error && <Alert type="error" message={error} />}
      {taskId && <div role="status">
        <p>{t('任务编号')} · {taskId}</p>
        {output && !output.deleted ? <>
          <p>{t('已归档，待采用')}</p>
          <Image width={240} src={buildFileDownloadUrl(output.file_id)} alt={t('外貌候选')} />
        </> : result && !['running', 'queued'].includes(result.status)
          ? <Alert type="warning" message={result.error || t('暂无可用图片')} />
          : !error && <><Spin size="small" /> {t('等待生成和归档')}</>}
      </div>}
    </div>
  </ResourceEditorFrame>
}
