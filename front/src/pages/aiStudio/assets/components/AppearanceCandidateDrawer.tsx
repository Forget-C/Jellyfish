import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Image, Input, Space, Spin } from 'antd'
import { FilmService, StudioGenerationTasksService, StudioProjectsService, type CandidateReference, type CandidateRound, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { DrawerDiscardDialog } from '../../../../components/layout/DrawerDiscardDialog'
import { buildFileDownloadUrl } from '../utils'
import { CandidateDestinations } from '../../components/CandidateDestinations'
import { useActorPhotoConfirmation } from './useActorPhotoConfirmation'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { CandidateActor, suggestedPortrait, type TrialActor } from './CandidateActor'
import { CandidateDirection, candidatePrompt, portraitTemplate, type CandidateCharacter, type Direction } from './CandidateDirection'
import { CandidateAssistance } from './CandidateAssistance'
import { CandidateReferences, referencePrompt } from './CandidateReferences'
import { CandidateViews, useCandidateViews, viewNames } from './CandidateViews'
import { CandidateHistory } from './CandidateHistory'
import { ResourceEditorFrame } from './ResourceEditorFrame'

type Step = 'edit' | 'select' | 'confirm'

/** 关闭抽屉只停止查看，已受理的候选由统一任务继续执行。 */
export function AppearanceCandidateDrawer({ projectId, initialTaskId, actor, character, onClose, onCreated }: {
  projectId?: string
  initialTaskId?: string
  actor?: TrialActor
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
  const [preview, setPreview] = useState('')
  const [draft, setDraft] = useState<string>()
  const [taskIds, setTaskIds] = useState<string[]>(initialTaskId ? [initialTaskId] : [])
  const [results, setResults] = useState<Record<string, TaskResultRead>>({})
  const [rounds, setRounds] = useState<CandidateRound[]>([])
  const taskId = taskIds[0]
  const result = results[taskId]
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  // 在途轮询只更新已提交依据，不能覆盖用户返回后继续编辑的文字。
  const basis = result?.metadata?.appearance_candidate
  const [references, setReferences] = useState<CandidateReference[]>(() => suggestedPortrait(actor?.photos ?? []))
  const initialAppearance = references.some(item => item.source_image_id) ? '保持参考照片中的五官辨识度' : prefill
  const baseline: string = taskId ? basis?.appearance ?? '' : initialAppearance
  const appearance = draft ?? baseline
  const defaults = {
    style: character?.style || (projectId ? projectStyle : [defaultVisualStyle, getDefaultStyle(defaultVisualStyle)].filter(Boolean).join(' · ')),
    portrait_template: portraitTemplate, actor_features: '', performance: '', suggestion: '',
  }
  const direction = overrides ?? defaults
  const plan = useCandidateViews(references.length)
  const edited = plan.views.length > 1 || plan.views[0] !== 'UNKNOWN' || references.length > 0 || appearance !== baseline || (Object.keys(defaults) as (keyof Direction)[]).some(key => defaults[key] !== direction[key])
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
    let active = true
    const timers = new Map<string, number>()
    const read = async (taskId: string) => {
      try {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
        if (!active) return
        const basis = data?.metadata?.appearance_candidate
        if (!data || basis?.project_id !== (projectId ?? null) || typeof basis.appearance !== 'string') {
          setError(projectId ? t('无法在当前项目找回这项候选任务') : t('无法在资产库找回这项候选任务'))
          return
        }
        setResults(current => ({ ...current, [taskId]: data }))
        if (data.status === 'queued' || data.status === 'running') {
          timers.set(taskId, window.setTimeout(() => read(taskId), 1500))
        }
      } catch (cause) {
        if (active) setError(apiErrorMessage(cause))
      }
    }
    taskIds.forEach(id => void read(id))
    return () => { active = false; timers.forEach(timer => window.clearTimeout(timer)) }
  }, [projectId, taskIds, t])

  // 从历史中的任一任务重开整批，仍定位到原批次。旧任务缺少分组时保持单项查看。
  const creationId: string | undefined = basis?.creation_id
  useEffect(() => {
    if (!creationId) return
    const request = StudioGenerationTasksService.listCandidateRounds({ creationId, projectId })
    request.then(({ data }) => {
      if (request.isCancelled || !data) return
      const active = data.find(round => round.task_ids.includes(taskId))
      if (!active) return
      setRounds(data)
      if (active.task_ids.length > taskIds.length) setTaskIds(active.task_ids)
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [creationId, projectId, taskId, taskIds.length])

  const submit = async () => {
    if (locked.current || !plan.valid) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const requestBody = { creation_id: creationId, appearance: appearance.trim(), source_character_id: character?.id, source_actor_id: actor?.id, ...confirmed, references,
        views: plan.views, expected_model_id: plan.model?.model_id, expected_model_name: plan.model?.model_name }
      const { data } = projectId
        ? await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody })
        : await StudioGenerationTasksService.submitLibraryAppearanceCandidate({ requestBody })
      if (!data) throw new Error(t('未收到任务编号'))
      setRounds([])
      setResults({})
      setSelected('')
      adoption.clearSelection()
      setDraft(undefined)
      setOverrides(undefined)
      setReferences([])
      plan.setViews(['UNKNOWN'])
      setTaskIds(data.task_ids)
      setStep('select')
    } catch (cause) {
      setError(references.length && [403, 404, 409, 410, 422].includes((cause as { status?: number }).status ?? 0)
        ? apiErrorMessage(cause) + ' · ' + t('请核对参考用途和数量，失效图片请重新选择。')
        : apiErrorMessage(cause))
    } finally { locked.current = false; setBusy(false) }
  }
  const chosen = Object.values(results).flatMap(item => item.outputs ?? []).find(item => item.file_id === selected && !item.deleted)
  const adoption = useActorPhotoConfirmation({
    projectId, fileId: chosen?.file_id ?? '',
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
  const count = editing ? plan.views.length : taskIds.length
  return <ResourceEditorFrame id={id} className="resource-upload-drawer" open drawer drawerWidth={720}
    title={t('智能创建')} backLabel={t('返回')} onClose={leave}
    actions={confirming ? adoption.action : editing ?
      <Button aria-label={t('生成候选')} type="primary" loading={busy} disabled={!!projectId && !project || !appearance.trim() || !plan.valid} onClick={submit}>{t('生成候选')}</Button> :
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
      <strong>{projectId ? project : t('资产库')} · {count === 1 ? t('外貌候选 · 1 张辨识图') : t('外貌候选 · {{count}} 张', { count })}</strong>
      {!editing && projectId && basis?.source_character_id && (basis.source_character_name
        ? <a target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(projectId)}/roles/${encodeURIComponent(basis.source_character_id)}/edit`}>
          {t('来源角色')} · {basis.source_character_name}
        </a> : <p>{t('来源角色已不可用')}</p>)}
      {editing && actor && <CandidateActor actor={actor} references={references} disabled={busy} onChange={setReferences} />}
      {!editing && basis?.actor && <p>{t('参考演员')} · {basis.actor.name} · {basis.actor.id}</p>}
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
      {editing && <CandidateDirection trialActor={actor} character={character} projectStyle={projectStyle} value={direction}
        disabled={busy || !!projectId && !project} onChange={setOverrides} />}
      {!confirming && <CandidateReferences key={step} projectId={projectId}
        value={editing ? references : basis?.references ?? []} disabled={busy}
        onChange={editing ? setReferences : undefined} />}
      {editing && <CandidateViews plan={plan} prompt={prompt} disabled={busy} />}
      {edited && taskId && <p>{t('外貌要求有未提交的修改，不影响原任务。')}</p>}
      {editing && <p>{t('仅生成候选，选图确认后才创建演员。')}</p>}
      {!busy && (!taskId || step === 'select' && !selected && !edited && !adoption.dirty) &&
        <CandidateHistory key={taskId} projectId={projectId} onOpen={id => {
        setError('')
        if (!edited) setDraft(undefined)
        setRounds([])
        setResults({})
        setTaskIds([id])
        setStep('select')
      }} />}
      {step === 'select' && rounds.length > 1 && <Space wrap>
        {rounds.map((round, index) => {
          const active = round.task_ids.includes(taskId)
          return <Button key={round.batch_id} aria-expanded={active} type={active ? 'primary' : 'default'}
            disabled={active || !!selected} onClick={() => {
              setError('')
              setResults({})
              setTaskIds(round.task_ids)
            }}>
            {t('第 {{number}} 批', { number: rounds.length - index })} · {t('{{count}} 张', { count: round.task_ids.length })}
          </Button>
        })}
      </Space>}
      {step === 'select' && <p>{t('任务仅保留已提交的内容，无法恢复未提交的输入。')}</p>}
      {error && <Alert type="error" message={error} />}
      {!editing && taskIds.map(id => {
        const item = results[id]
        const output = item?.outputs?.[0]
        if (confirming && output?.file_id !== selected) return null
        const submission = item?.metadata?.appearance_candidate
        const view = submission?.view
        return <div key={id} role="status">
          <p>{t('任务编号')} · {id}</p>
          {submission && <>
            <p>{submission.model_name} · {t('目标比例')} {submission.target_ratio} {view && <>· {view.position}/{view.total} · {t(viewNames[view.angle as keyof typeof viewNames])}</>}</p>
            {!confirming && <label>{t('最终提示词')}
              <Input.TextArea aria-label={t('最终提示词')} value={submission.execution_prompt} readOnly autoSize={{ minRows: 2, maxRows: 6 }} />
            </label>}
          </>}
          {output && !output.deleted ? <>
            <Image width={200} src={buildFileDownloadUrl(output.file_id)} alt={t('外貌候选')}
              preview={{ open: preview === output.file_id, onOpenChange: open => setPreview(open ? output.file_id : '') }} />
            <div><Button onClick={() => setPreview(output.file_id)}>{t('查看大图')}</Button></div>
            {adoption.created ? <p>{t('已加入演员档案')}</p> : <CandidateDestinations key={output.file_id} fileId={output.file_id}>
              <Button disabled={adoption.busy} onClick={() => {
                adoption.clearSelection()
                const cancel = selected === output.file_id
                setSelected(cancel ? '' : output.file_id)
                setStep(cancel ? 'select' : 'confirm')
                setError('')
              }}>{selected === output.file_id ? t('取消选择') : t('选用这张图片')}</Button>
            </CandidateDestinations>}
          </> : item && !['running', 'queued'].includes(item.status)
            ? <Alert type="warning" message={item.error || t('暂无可用图片')} />
            : !error && <><Spin size="small" /> {t('等待生成和归档')}</>}
        </div>
      })}
      {step === 'select' && !selected && basis && <Button disabled={busy} onClick={() => setStep('edit')}>{t('继续调整')}</Button>}
      {confirming && adoption.fields}
    </div>
  </ResourceEditorFrame>
}
