import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Image, Input, Space, Spin } from 'antd'
import { FilmService, StudioGenerationTasksService, StudioProjectsService, type CandidateReference, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { DrawerDiscardDialog } from '../../../../components/layout/DrawerDiscardDialog'
import { buildFileDownloadUrl } from '../utils'
import { CandidateDestinations } from '../../components/CandidateDestinations'
import { useActorPhotoConfirmation } from './useActorPhotoConfirmation'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { CandidateDirection, candidatePrompt, portraitTemplate, type CandidateCharacter, type Direction } from './CandidateDirection'
import { CandidateAssistance } from './CandidateAssistance'
import { CandidateReferences, referencePrompt } from './CandidateReferences'
import { CandidateHistory } from './CandidateHistory'
import { ResourceEditorFrame } from './ResourceEditorFrame'

type Step = 'edit' | 'select' | 'confirm'

/** 关闭抽屉只停止查看，已受理的候选由统一任务继续执行。 */
export function AppearanceCandidateDrawer({ projectId, initialTaskId, character, onClose, onCreated }: {
  projectId?: string
  initialTaskId?: string
  character?: CandidateCharacter
  onClose: () => void
  onCreated: (id: string) => void | Promise<unknown>
}) {
  const id = useId()
  const t = useUiText()
  const { defaultVisualStyle, getDefaultStyle } = useProjectStyleOptions()
  const [projectStyle, setProjectStyle] = useState('')
  const [overrides, setOverrides] = useState<Direction>()
  const [project, setProject] = useState('')
  // 仅预填显式标注的外貌片段，其他设定由用户逐段选择。
  const fragments = character?.description.split(/[。；;！？!?\n]/).map(text => text.trim()).filter(Boolean) ?? []
  const [prefill] = useState(() => fragments.flatMap(text => {
    const match = /^(?:基础外貌|外貌|外观|长相|appearance)\s*[：:]\s*(.+)$/i.exec(text)
    return match ? [match[1]] : []
  }).join('，').slice(0, 8000))
  const [step, setStep] = useState<Step>(initialTaskId ? 'select' : 'edit')
  const [discardOpen, setDiscardOpen] = useState(false)
  const [preview, setPreview] = useState(false)
  const [draft, setDraft] = useState<string>()
  const [taskId, setTaskId] = useState(initialTaskId ?? '')
  const [result, setResult] = useState<TaskResultRead>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  // 在途轮询只更新已提交依据，不能覆盖用户返回后继续编辑的文字。
  const basis = result?.metadata?.appearance_candidate
  const baseline: string = taskId ? basis?.appearance ?? '' : prefill
  const appearance = draft ?? baseline
  const defaults = {
    style: character?.style || (projectId ? projectStyle : [defaultVisualStyle, getDefaultStyle(defaultVisualStyle)].filter(Boolean).join(' · ')),
    portrait_template: portraitTemplate, actor_features: '', performance: '', suggestion: '',
  }
  const direction = overrides ?? defaults
  const [references, setReferences] = useState<CandidateReference[]>([])
  const edited = references.length > 0 || appearance !== baseline || (Object.keys(defaults) as (keyof Direction)[]).some(key => defaults[key] !== direction[key])
  const confirmed = {
    style: direction.style.trim(), portrait_template: direction.portrait_template.trim(),
    actor_features: direction.actor_features.trim(), performance: direction.performance.trim(), suggestion: direction.suggestion.trim(),
  }
  const prompt = [candidatePrompt(appearance, confirmed), ...referencePrompt(references)].join('\n')
  const [selected, setSelected] = useState('')
  useEffect(() => {
    if (!projectId) return
    const request = StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
    request.then(({ data }) => {
      setProject(data?.name ?? '')
      setProjectStyle([data?.visual_style, data?.style].filter(Boolean).join(' · '))
    })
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
          setError(projectId ? t('无法在当前项目找回这项候选任务') : t('无法在资产库找回这项候选任务'))
          return
        }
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
      const requestBody = { appearance: appearance.trim(), source_character_id: character?.id, ...confirmed, references }
      const { data } = projectId
        ? await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody })
        : await StudioGenerationTasksService.submitLibraryAppearanceCandidate({ requestBody })
      if (!data) throw new Error(t('未收到任务编号'))
      setResult(undefined)
      setSelected('')
      adoption.clearSelection()
      setDraft(undefined)
      setOverrides(undefined)
      setReferences([])
      setTaskId(data.task_id)
      setStep('select')
    } catch (cause) {
      setError(references.length && [403, 404, 409, 410, 422].includes((cause as { status?: number }).status ?? 0)
        ? apiErrorMessage(cause) + ' · ' + t('请核对参考用途和数量，失效图片请重新选择。')
        : apiErrorMessage(cause))
    } finally { locked.current = false; setBusy(false) }
  }
  const output = result?.outputs?.[0]
  const adoption = useActorPhotoConfirmation({
    projectId, fileId: selected && !output?.deleted && selected === output?.file_id ? selected : '',
    onCreated, onClose,
  })
  const leave = () => {
    if (busy || adoption.busy || discardOpen) return
    if (edited || adoption.dirty) setDiscardOpen(true)
    else onClose()
  }
  const editing = step === 'edit'
  const confirming = step === 'confirm'
  const steps: [Step, string, boolean][] = [
    ['edit', t('外貌要求'), !!taskId && !basis && !error],
    ['select', t('生成与选择'), !taskId],
    ['confirm', t('核对建档'), !selected],
  ]
  return <ResourceEditorFrame id={id} className="resource-upload-drawer" open drawer drawerWidth={720}
    title={t('智能创建')} backLabel={t('返回')} onClose={leave}
    actions={confirming ? adoption.action : editing ?
      <Button aria-label={t('生成候选')} type="primary" loading={busy} disabled={!!projectId && !project || !appearance.trim()} onClick={submit}>{t('生成候选')}</Button> :
      <Button aria-label={t('关闭')} onClick={leave}>{t('关闭')}</Button>}>
    <DrawerDiscardDialog open={discardOpen} drawerId={id} onContinue={() => setDiscardOpen(false)} onDiscard={onClose} />
    <div className="resource-editor-fields resource-upload-form">
      <Space wrap>
        {steps.map(([key, label, disabled], index) => <Button key={key} aria-label={label}
          aria-current={step === key ? 'step' : undefined} type={step === key ? 'primary' : 'default'}
          disabled={disabled || busy || adoption.busy || adoption.created} onClick={() => setStep(key)}>
          {index + 1} · {label}
        </Button>)}
      </Space>
      <strong>{projectId ? project : t('资产库')} · {t('外貌候选 · 1 张辨识图')}</strong>
      {!editing && projectId && basis?.source_character_id && (basis.source_character_name
        ? <a target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(projectId)}/roles/${encodeURIComponent(basis.source_character_id)}/edit`}>
          {t('来源角色')} · {basis.source_character_name}
        </a> : <p>{t('来源角色已不可用')}</p>)}
      {editing && character && <>
        <p>{character.id ? t('来源角色') + ' · ' + character.name : t('未保存的角色')} · {t('仅发送确认的外貌要求，不保存角色或选角。')}</p>
        {!!fragments.length && <details><summary>{t('选取角色设定片段')}</summary>
          {fragments.map((text, index) => <Button key={index} block className="!h-auto whitespace-normal break-all"
            disabled={busy || appearance.length + text.length + (appearance ? 1 : 0) > 8000}
            onClick={() => setDraft(appearance ? appearance + '，' + text : text)}>{text}</Button>)}
        </details>}
      </>}
      {!confirming && <label>{editing ? t('外貌要求') : t('提交时的外貌要求')}
        <Input.TextArea aria-label={t('外貌要求')} maxLength={8000} rows={editing ? 5 : 2}
          value={editing ? appearance : baseline} readOnly={!editing} disabled={busy}
          onChange={event => setDraft(event.target.value)} /></label>}
      {editing && <CandidateAssistance projectId={projectId} appearance={appearance}
        disabled={busy || !!projectId && !project} onApply={setDraft} />}
      {editing && <CandidateDirection character={character} projectStyle={projectStyle} value={direction}
        disabled={busy || !!projectId && !project} onChange={setOverrides} />}
      {!confirming && <CandidateReferences key={step} projectId={projectId}
        value={editing ? references : basis?.references ?? []} disabled={busy}
        onChange={editing ? setReferences : undefined} />}
      {!confirming && (editing || basis) && <label>{t('最终提示词')}
        <Input.TextArea aria-label={t('最终提示词')} value={editing ? prompt : basis?.execution_prompt}
          readOnly autoSize={{ minRows: 2, maxRows: 6 }} />
      </label>}
      {edited && taskId && <p>{t('外貌要求有未提交的修改，不影响原任务。')}</p>}
      {editing && <p>{t('仅生成候选，选图确认后才创建演员。')}</p>}
      {!taskId && !busy && <CandidateHistory projectId={projectId} onOpen={id => {
        setError('')
        if (!edited) setDraft(undefined)
        setTaskId(id)
        setStep('select')
      }} />}
      {step === 'select' && <p>{t('任务仅保留已提交的内容，无法恢复未提交的输入。')}</p>}
      {error && <Alert type="error" message={error} />}
      {!editing && taskId && <div role="status">
        <p>{t('任务编号')} · {taskId}</p>
        {output && !output.deleted ? <>
          <Image width={200} src={buildFileDownloadUrl(output.file_id)} alt={t('外貌候选')}
            preview={{ open: preview, onOpenChange: setPreview }} />
          <div><Button onClick={() => setPreview(true)}>{t('查看大图')}</Button></div>
          {adoption.created ? <p>{t('已加入演员档案')}</p> : <CandidateDestinations key={output.file_id} fileId={output.file_id}>
            <Button disabled={adoption.busy} onClick={() => {
              adoption.clearSelection()
              setSelected(selected ? '' : output.file_id)
              setStep(selected ? 'select' : 'confirm')
              setError('')
            }}>{selected ? t('取消选择') : t('选用这张图片')}</Button>
          </CandidateDestinations>}
          {!selected && <Button disabled={busy} onClick={() => setStep('edit')}>{t('继续调整')}</Button>}
        </> : result && !['running', 'queued'].includes(result.status)
          ? <Alert type="warning" message={result.error || t('暂无可用图片')} />
          : !error && <><Spin size="small" /> {t('等待生成和归档')}</>}
      </div>}
      {confirming && adoption.fields}
    </div>
  </ResourceEditorFrame>
}
