import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Image, Input, Select, Spin } from 'antd'
import { FilmService, StudioEntitiesService, StudioGenerationTasksService, StudioProjectsService, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { buildFileDownloadUrl } from '../utils'
import { CandidateDestinations } from '../../components/CandidateDestinations'
import { CandidateHistory } from './CandidateHistory'
import { ResourceEditorFrame } from './ResourceEditorFrame'

/** 关闭抽屉只停止查看，已受理的候选由统一任务继续执行。 */
export function AppearanceCandidateDrawer({ projectId, initialTaskId, character, onClose, onCreated }: {
  projectId?: string
  initialTaskId?: string
  character?: { id?: string; name?: string; description: string }
  onClose: () => void
  onCreated: (id: string) => void | Promise<unknown>
}) {
  const id = useId()
  const t = useUiText()
  const [project, setProject] = useState('')
  // 仅预填显式标注的外貌片段，其他设定由用户逐段选择。
  const fragments = character?.description.split(/[。；;！？!?\n]/).map(text => text.trim()).filter(Boolean) ?? []
  const [appearance, setAppearance] = useState(() => fragments.flatMap(text => {
    const match = /^(?:基础外貌|外貌|外观|长相|appearance)\s*[：:]\s*(.+)$/i.exec(text)
    return match ? [match[1]] : []
  }).join('，').slice(0, 8000))
  const [taskId, setTaskId] = useState(initialTaskId ?? '')
  const [result, setResult] = useState<TaskResultRead>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [supplement, setSupplement] = useState('')
  const [angle, setAngle] = useState('UNKNOWN')
  const [created, setCreated] = useState(false)
  const [requestId] = useState(() => crypto.randomUUID())
  const saving = useRef(false)

  useEffect(() => {
    if (!projectId) return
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
        if (!active) return
        const basis = data?.metadata?.appearance_candidate
        if (!data || basis?.project_id !== (projectId ?? null) || typeof basis.appearance !== 'string') {
          setResult(undefined)
          setAppearance('')
          setError(projectId ? t('无法在当前项目找回这项候选任务') : t('无法在资产库找回这项候选任务'))
          return
        }
        setAppearance(basis.appearance)
        setResult(data)
        if (data.status === 'queued' || data.status === 'running') timer = window.setTimeout(read, 1500)
      } catch (cause) {
        if (active) setError(apiErrorMessage(cause))
      }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [projectId, taskId, t])

  const submit = async () => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const requestBody = { appearance: appearance.trim(), source_character_id: character?.id }
      const { data } = projectId
        ? await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody })
        : await StudioGenerationTasksService.submitLibraryAppearanceCandidate({ requestBody })
      if (!data) throw new Error(t('未收到任务编号'))
      setTaskId(data.task_id)
    } catch (cause) {
      locked.current = false
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const basis = result?.metadata?.appearance_candidate
  const output = result?.outputs?.[0]
  const confirm = async () => {
    if (saving.current || !name.trim() || !selected || selected !== output?.file_id || output.deleted) return
    saving.current = true
    setBusy(true)
    setError('')
    let saved = created
    try {
      if (!created) {
        await StudioEntitiesService.createImageSourceEntityApiV1StudioEntitiesEntityTypeImageSourcePost({
          entityType: 'actor',
          requestBody: {
            id: requestId, project_id: projectId, name: name.trim(),
            supplementary_info: supplement.trim() || undefined,
            images: [{ file_id: selected, view_angle: angle }], primary_file_id: selected,
          },
        })
        saved = true
        setCreated(true)
      }
      await onCreated(requestId)
      onClose()
    } catch (cause) {
      setError((saved ? t('资源已创建，列表刷新失败；重试不会重复创建。') : '') + apiErrorMessage(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return <ResourceEditorFrame id={id} className="resource-upload-drawer" open drawer drawerWidth={720}
    title={t('智能创建')} backLabel={t('返回')} onClose={() => { if (!saving.current) onClose() }}
    actions={selected ? <Button aria-label={created ? t('重试刷新') : t('确认创建演员')} type="primary" loading={busy} disabled={!name.trim()} onClick={confirm}>
      {created ? t('重试刷新') : t('确认创建演员')}
    </Button> : taskId ? <Button onClick={onClose}>{t('关闭')}</Button> :
      <Button type="primary" loading={busy} disabled={!!projectId && !project || !appearance.trim()} onClick={submit}>{t('生成候选')}</Button>}>
    <div className="resource-editor-fields resource-upload-form">
      <strong>{projectId ? project : t('资产库')} · {t('外貌候选 · 1 张辨识图')}</strong>
      {projectId && basis?.source_character_id && (basis.source_character_name
        ? <a target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(projectId)}/roles/${encodeURIComponent(basis.source_character_id)}/edit`}>
          {t('来源角色')} · {basis.source_character_name}
        </a> : <p>{t('来源角色已不可用')}</p>)}
      {!taskId && character && <>
        <p>{character.id ? t('来源角色') + ' · ' + character.name : t('未保存的角色')} · {t('仅发送确认的外貌要求，不保存角色或选角。')}</p>
        {!!fragments.length && <details><summary>{t('选取角色设定片段')}</summary>
          {fragments.map((text, index) => <Button key={index} block className="!h-auto whitespace-normal break-all"
            disabled={busy || appearance.length + text.length + (appearance ? 1 : 0) > 8000}
            onClick={() => setAppearance(previous => previous ? previous + '，' + text : text)}>{text}</Button>)}
        </details>}
      </>}
      <label>{t('外貌要求')}<Input.TextArea aria-label={t('外貌要求')} maxLength={8000} rows={5} value={appearance}
        disabled={!!taskId || busy} onChange={event => setAppearance(event.target.value)} /></label>
      <p>{t('仅生成候选，选图确认后才创建演员。')}</p>
      {!taskId && !busy && <CandidateHistory projectId={projectId} onOpen={id => {
        setError('')
        setAppearance('')
        setTaskId(id)
      }} />}
      {taskId && <p>{t('任务仅保留已提交的内容，无法恢复未提交的输入。')}</p>}
      {error && <Alert type="error" message={error} />}
      {taskId && <div role="status">
        <p>{t('任务编号')} · {taskId}</p>
        {output && !output.deleted ? <>
          <Image width={240} src={buildFileDownloadUrl(output.file_id)} alt={t('外貌候选')} />
          {created ? <p>{t('已加入演员档案')}</p> : <CandidateDestinations key={output.file_id} fileId={output.file_id}>
            <Button disabled={busy} onClick={() => {
              setSelected(selected ? '' : output.file_id)
              setError('')
            }}>{selected ? t('取消选择') : t('选用这张图片')}</Button>
          </CandidateDestinations>}
          {!selected && <Button disabled={busy} onClick={() => {
            locked.current = false
            setResult(undefined)
            setTaskId('')
            setError('')
          }}>{t('继续调整')}</Button>}
        </> : result && !['running', 'queued'].includes(result.status)
          ? <Alert type="warning" message={result.error || t('暂无可用图片')} />
          : !error && <><Spin size="small" /> {t('等待生成和归档')}</>}
      </div>}
      {selected && <>
        <label>{t('演员姓名')}<Input aria-label={t('演员姓名')} maxLength={255} value={name}
          disabled={busy || created} onChange={event => setName(event.target.value)} /></label>
        <label>{t('外貌补充信息（可选）')}<Input.TextArea aria-label={t('外貌补充信息（可选）')} rows={2}
          maxLength={8000} value={supplement} disabled={busy || created} onChange={event => setSupplement(event.target.value)} /></label>
        <div>{t('档案照视角')}<Select aria-label={t('档案照视角')} value={angle} onChange={setAngle}
          disabled={busy || created} options={[
            { value: 'UNKNOWN', label: t('角度未定') }, { value: 'FRONT', label: t('正面') },
            { value: 'LEFT', label: t('侧面') }, { value: 'TOP', label: t('俯视') }, { value: 'BACK', label: t('背面') },
          ]} /></div>
        <p>{t('这张照片将作为演员主图。指定视角后，也会作为该视角的默认图。')}</p>
      </>}
    </div>
  </ResourceEditorFrame>
}
