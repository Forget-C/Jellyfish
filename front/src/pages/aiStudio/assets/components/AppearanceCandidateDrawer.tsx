import { useAppearanceRequest } from './useAppearanceRequest'
import { useAppearanceDraft } from './useAppearanceDraft'
import { CandidateProgress } from '../../components/CandidateProgress'
import { PortraitChanges } from './PortraitChanges'
import { useEffect, useId, useRef, useState } from 'react'
import { Alert, Button, Image, Input, Space, Spin } from 'antd'
import { FilmService, StudioGenerationTasksService, StudioProjectsService, type CandidateReference, type CandidateEditSource, type PortraitEditSource, type AppearanceCandidateRequest, type CandidateRound, type TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { DrawerDiscardDialog } from '../../../../components/layout/DrawerDiscardDialog'
import { buildFileDownloadUrl } from '../utils'
import { CandidateDestinations } from '../../components/CandidateDestinations'
import { type CandidateCasting, useActorPhotoConfirmation } from './useActorPhotoConfirmation'
import { useProjectStyleOptions } from '../../project/useProjectStyleOptions'
import { ActorTemplate } from './ActorTemplate'
import { CandidateActor, suggestedPortrait, type TrialActor } from './CandidateActor'
import { CandidateDirection, candidatePrompt, portraitTemplate, type CandidateCharacter, type Direction } from './CandidateDirection'
import { CandidateAssistance, type AssistanceDraft } from './CandidateAssistance'
import { CandidateReferences, referencePrompt } from './CandidateReferences'
import { CandidateViews, useCandidateViews, portraitViewNames } from './CandidateViews'
import { CandidateCaption, CandidateComparison, candidatePhoto, matchesCandidateScope, type Comparison, type Photo } from './CandidateComparison'
import { CandidateEditDialog } from './CandidateEditDialog'
import { CandidateHistory } from './CandidateHistory'
import { ResourceEditorFrame } from './ResourceEditorFrame'

type Step = 'edit' | 'select' | 'confirm'

/** 关闭抽屉只停止查看，已受理的候选由统一任务继续执行。 */
export function AppearanceCandidateDrawer({ projectId, initialLookFile, initialTaskId, actor, initialEdit, portrait, character, casting, onClose, onCreated, onAppended }: {
  projectId?: string
  initialLookFile?: string
  initialTaskId?: string
  initialEdit?: PortraitEditSource
  actor?: TrialActor
  portrait?: boolean
  character?: CandidateCharacter
  casting?: CandidateCasting
  onClose: () => void
  onAppended?: (id: string) => void | Promise<unknown>
  onCreated: (id: string) => void | Promise<unknown>
}) {
  const id = useId()
  const t = useUiText()
  const { defaultVisualStyle, getDefaultStyle } = useProjectStyleOptions()
  const [projectStyle, setProjectStyle] = useState('')
  const [templatePending, setTemplatePending] = useState(false)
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
  const [edit, setEdit] = useState<{ source: CandidateEditSource | PortraitEditSource, initial: string } | undefined>(initialEdit && { source: initialEdit, initial: '' })
  const [preview, setPreview] = useState('')
  const [review, setReview] = useState<AssistanceDraft>()
  const reviewEdited = review?.text !== review?.original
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
  const [suggested] = useState<CandidateReference[]>(() => initialLookFile
    ? [{ file_id: initialLookFile, purpose: 'look' }]
    : suggestedPortrait(actor?.photos ?? []))
  const [references, setReferences] = useState<CandidateReference[]>(suggested)
  const initialAppearance = references.some(item => item.source_image_id) ? '保持参考照片中的五官辨识度' : prefill
  // 局改指令只用于原件，不能自动作为下一次普通生成的外貌。
  const baseline: string = basis?.edit_source ? '' : taskId ? basis?.appearance ?? '' : initialAppearance
  const appearance = draft ?? baseline
  const defaults = {
    style: character?.style || (projectId ? projectStyle : [defaultVisualStyle, getDefaultStyle(defaultVisualStyle)].filter(Boolean).join(' · ')),
    portrait_template: portraitTemplate, actor_features: '', performance: '', suggestion: '',
  }
  const direction = overrides ?? defaults
  const plan = useCandidateViews(references.length)
  const edited = plan.views.length > 1 || plan.views[0] !== 'UNKNOWN' || JSON.stringify(references) !== JSON.stringify(taskId ? [] : suggested) || appearance !== baseline || (Object.keys(defaults) as (keyof Direction)[]).some(key => defaults[key] !== direction[key])
  const confirmed = {
    style: direction.style.trim(), portrait_template: direction.portrait_template.trim(),
    actor_features: direction.actor_features.trim(), performance: direction.performance.trim(), suggestion: direction.suggestion.trim(),
  }
  const prompt = [candidatePrompt(appearance, confirmed), ...referencePrompt(references)].join('\n')
  const [pair, setPair] = useState<Comparison>({})
  const [selected, setSelected] = useState<string[]>([])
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
    const unavailable = (taskId: string, message: string) => {
      setResults(current => {
        const next = { ...current }
        delete next[taskId]
        return next
      })
      setError(message)
    }
    const read = async (taskId: string) => {
      try {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId })
        if (!active) return
        if (!data || !matchesCandidateScope(data, projectId, portrait ? actor?.id : undefined)) {
          unavailable(taskId, projectId ? t('无法在当前项目找回这项候选任务') : t('无法在资产库找回这项候选任务'))
          return
        }
        setResults(current => ({ ...current, [taskId]: data }))
        if (data.status === 'queued' || data.status === 'running') {
          timers.set(taskId, window.setTimeout(() => read(taskId), 1500))
        }
      } catch (cause) {
        if (active) unavailable(taskId, apiErrorMessage(cause))
      }
    }
    taskIds.forEach(id => void read(id))
    return () => { active = false; timers.forEach(timer => window.clearTimeout(timer)) }
  }, [projectId, taskIds, t, portrait, actor?.id])

  // 从历史中的任一任务重开整批，仍定位到原批次。旧任务缺少分组时保持单项查看。
  const creationId: string | undefined = portrait ? undefined : basis?.creation_id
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

  // 只跨批保留仍在对比或已选的原输出，其余结果回到该批时重新核权读取。
  const openBatch = (ids: string[]) => {
    const keep = [pair.left, pair.right, ...selected]
    setResults(current => Object.fromEntries(Object.entries(current).filter(([, result]) => {
      const photo = candidatePhoto(result, rounds)
      return photo && keep.includes(photo.key)
    })))
    setTaskIds(ids)
  }

  const editPhoto = (photo: Photo) => {
    setError('')
    setEdit({ source: { task_id: photo.taskId, ordinal: photo.ordinal, file_id: photo.fileId }, initial: '' })
  }
  const request = useAppearanceRequest()
  const submit = async (change?: AppearanceCandidateRequest) => {
    if (locked.current || (change ? !portrait && !creationId : templatePending || !plan.valid)) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const requestBody = change ? { ...change, creation_id: creationId } : { creation_id: creationId, appearance: appearance.trim(), source_character_id: character?.id, source_actor_id: actor?.id, ...confirmed, references,
        views: plan.views, expected_model_id: plan.model?.model_id, expected_model_name: plan.model?.model_name }
      const { idempotencyKey, accepted } = request.begin(projectId, portrait && actor?.id, requestBody)
      const { data } = portrait && actor
        ? await StudioGenerationTasksService.submitActorPortrait({ actorId: actor.id, projectId, requestBody, idempotencyKey })
        : projectId
        ? await StudioGenerationTasksService.submitAppearanceCandidate({ projectId, requestBody, idempotencyKey })
        : await StudioGenerationTasksService.submitLibraryAppearanceCandidate({ requestBody, idempotencyKey })
      if (!data?.task_id) throw new Error(request.missing)
      accepted()
      setRounds([])
      setEdit(undefined)
      if (change && !portrait) {
        setDraft(edited ? appearance : undefined)
      } else {
        setDraft(undefined)
        setOverrides(undefined)
        setReferences([])
        plan.setViews(['UNKNOWN'])
      }
      openBatch(data.task_ids)
      setStep('select')
    } catch (cause) {
      setError(request.uncertain(cause) ? request.missing : !change && references.length && [403, 404, 409, 410, 422].includes((cause as { status?: number }).status ?? 0)
        ? apiErrorMessage(cause) + ' · ' + t('请核对参考用途和数量，失效图片请重新选择。')
        : apiErrorMessage(cause))
    } finally { locked.current = false; setBusy(false) }
  }
  const photos = Object.values(results).flatMap(item => candidatePhoto(item, rounds) ?? [])
  const chosen = selected.flatMap(key => photos.find(photo => photo.key === key) ?? [])
  // 重读失败时不能将未取回的选项从本次确认中静默删去。
  const complete = chosen.length === selected.length
  const adoption = useActorPhotoConfirmation({
    projectId, casting, photos: complete ? chosen : [], hasSelection: selected.length > 0,
    onCreated, onAppended: onAppended ?? onCreated,
    onClose: () => {
      if (!edited && !reviewEdited) local.clear()
      else if (!local.keepInput()) return
      onClose()
    },
  })
  const local = useAppearanceDraft({
    projectId, actorId: actor?.id, portrait, role: character ? character.id ?? 'unsaved' : undefined,
    dirty: reviewEdited || edited || adoption.dirty,
    content: {
      review: reviewEdited ? review : undefined, appearance: draft, direction, defaultStyle: defaults.style, views: plan.views,
      references, taskIds, selected, photo: adoption.draft,
    },
  })
  const restore = async (entry: typeof local.entries[number]) => {
    if (busy || reviewEdited || edited || adoption.dirty) return
    setBusy(true)
    setError('')
    try {
      if (projectId) {
        const { data } = await StudioProjectsService.getProjectApiV1StudioProjectsProjectIdGet({ projectId })
        if (!data) throw new Error()
        const latestStyle = [data.visual_style, data.style].filter(Boolean).join(' · ')
        setProject(data.name)
        if (latestStyle !== projectStyle) {
          setProjectStyle(latestStyle)
          setError(t('项目风格已变化，请核对后再恢复。'))
          return
        }
      }
      const recovered = await local.restore(entry)
      const saved = recovered.draft
      setResults(recovered.results)
      setTaskIds(saved.taskIds)
      setReview(saved.review)
      setDraft(saved.appearance)
      setReferences(saved.references)
      setOverrides(saved.direction)
      plan.setViews(saved.views)
      setSelected(saved.selected)
      if (saved.photo) adoption.restore(saved.photo)
      setStep('edit')
    } catch { setError(t('暂时无法恢复本机草稿，请重新打开核实')) }
    finally { setBusy(false) }
  }
  const selectPhoto = (key: string) => {
    const cancel = selected.includes(key)
    if (cancel) adoption.clearSelection(photos.find(photo => photo.key === key)?.fileId)
    setSelected(cancel ? selected.filter(id => id !== key) : [...selected, key])
    setStep(cancel ? 'select' : 'confirm')
    setError('')
  }
  const addReference = (fileId: string) => {
    // 仅明确选定的原件进入编辑区，保留当前要求、比较图和建档选择。
    if (!references.some(item => item.file_id === fileId)) {
      setReferences([...references, { file_id: fileId, purpose: 'appearance' }])
    }
    setDraft(appearance)
    setStep('edit')
    setError('')
  }
  const leave = () => {
    if (busy || adoption.busy || discardOpen || edit) return
    if (reviewEdited || edited || adoption.dirty) setDiscardOpen(true)
    else onClose()
  }
  const editing = step === 'edit'
  const confirming = step === 'confirm'
  const steps: [Step, string, boolean][] = [
    ['edit', t('外貌要求'), !!taskId && !basis && !error],
    ['select', t('生成与选择'), !taskId],
    ['confirm', t('核对建档'), !chosen.length || !complete],
  ]
  const shownTasks = confirming ? chosen.map(photo => photo.taskId) : taskIds
  const source = results[shownTasks[0]]?.metadata?.appearance_candidate
  const count = editing ? plan.views.length : confirming ? shownTasks.length : source?.view?.total ?? 1
  const submitLabel = portrait ? t('生成并补入档案') : t('生成候选')
  return <>
  <ResourceEditorFrame id={id} className="resource-upload-drawer" open drawer drawerWidth={720}
    title={portrait ? t('演员补图') : t('智能创建')} backLabel={t('返回')} onClose={leave}
    actions={confirming ? adoption.action : editing ?
      <Button aria-label={submitLabel} type="primary" loading={busy} disabled={!!projectId && !project || !appearance.trim() || templatePending || !plan.valid} onClick={() => submit()}>{submitLabel}</Button> :
      <Button aria-label={t('关闭')} onClick={leave}>{t('关闭')}</Button>}>
    <DrawerDiscardDialog open={discardOpen} drawerId={id} onContinue={() => setDiscardOpen(false)} onKeep={local.saved ? onClose : undefined}
      onDiscard={() => { local.clear(); onClose() }} />
    <div className="resource-editor-fields resource-upload-form">
      <Space wrap>
        {!portrait && steps.map(([key, label, disabled], index) => <Button key={key} aria-label={label}
          aria-current={step === key ? 'step' : undefined} type={step === key ? 'primary' : 'default'}
          disabled={disabled || busy || adoption.busy || adoption.created} onClick={() => setStep(key)}>
          {index + 1} · {label}
        </Button>)}
      </Space>
      <strong>{projectId ? project : t('资产库')} · {portrait ? t('补入演员档案') + ' · ' + actor?.name + ' · ' + actor?.id : count === 1 ? t('外貌候选 · 1 张辨识图') : t('外貌候选 · {{count}} 张', { count })}</strong>
      {local.warning && <Alert type="warning" message={local.warning} />}
      {local.saved && <small>{t('已暂存到本浏览器，清除数据或换设备后无法恢复。')}</small>}
      {editing && !taskId && !reviewEdited && !edited && !adoption.dirty && local.entries.map(entry =>
        <div key={entry.draftKey}>
          <Button disabled={busy || !!projectId && !project} onClick={() => restore(entry)}>{t('恢复本机草稿')}</Button>
          <small> · {new Date(entry.updated).toLocaleString()}</small>
          {entry.defaultStyle !== defaults.style && <p>{t('建议风格已变化，恢复将保留本机设置。')} · {defaults.style}</p>}
        </div>)}
      {!editing && projectId && source?.source_character_id && (source.source_character_name
        ? <a target="_blank" rel="noopener noreferrer" href={`/projects/${encodeURIComponent(projectId)}/roles/${encodeURIComponent(source.source_character_id)}/edit`}>
          {t('来源角色')} · {source.source_character_name}
        </a> : <p>{t('来源角色已不可用')}</p>)}
      {editing && actor && <CandidateActor actor={actor} portrait={portrait} references={references} disabled={busy} onChange={setReferences} onEdit={source => { setError(''); setEdit({ source, initial: '' }) }} />}
      {!editing && source?.actor && <p>{t('参考演员')} · {source.actor.name} · {source.actor.id}</p>}
      {editing && character && <>
        <p>{character.id ? t('来源角色') + ' · ' + character.name : t('未保存的角色')} · {t('仅发送确认的外貌要求，不保存角色或选角。')}</p>
        {!!fragments.length && <details><summary>{t('选取角色设定片段')}</summary>
          {fragments.map((text, index) => <Button key={index} block className="!h-auto whitespace-normal break-all"
            disabled={busy || appearance.length + text.length + (appearance ? 1 : 0) > 8000}
            onClick={() => setDraft(appearance ? appearance + '，' + text : text)}>{text}</Button>)}
        </details>}
      </>}
      {!confirming && <label>{editing ? t('外貌要求') : basis?.edit_source ? t('提交时的修改要求') : t('提交时的外貌要求')}
        <Input.TextArea aria-label={!editing && basis?.edit_source ? t('提交时的修改要求') : t('外貌要求')} maxLength={8000} rows={editing ? 5 : 2}
          value={editing ? appearance : basis?.appearance ?? ''} readOnly={!editing} disabled={busy}
          onChange={event => setDraft(event.target.value)} /></label>}
      {editing && <CandidateAssistance review={review} onReview={setReview} projectId={projectId} appearance={appearance}
        disabled={busy || !!projectId && !project} onApply={setDraft} />}
      {editing && actor && <ActorTemplate actor={actor} disabled={busy} onPending={setTemplatePending}
        onUse={text => setOverrides(current => ({ ...(current ?? defaults), portrait_template: text }))} />}
      {editing && <CandidateDirection trialActor={actor} character={character} projectStyle={projectStyle} value={direction}
        disabled={busy || !!projectId && !project} onChange={setOverrides} />}
      {!confirming && <CandidateReferences key={step} projectId={projectId}
        value={editing ? references : basis?.references ?? []} disabled={busy}
        onChange={editing ? setReferences : undefined} />}
      {editing && <CandidateViews plan={plan} prompt={prompt} disabled={busy} />}
      {edited && taskId && <p>{t('外貌要求有未提交的修改，不影响原任务。')}</p>}
      {editing && <p>{portrait ? t('成功图片直接加入指定演员档案，已有主图和视角默认保持不变。') : t('仅生成候选，选图确认后才创建演员。')}</p>}
      {!portrait && !busy && (!taskId || step === 'select' && !selected.length && !edited && !adoption.dirty) &&
        <CandidateHistory key={taskId} projectId={projectId} onOpen={id => {
        setError('')
        if (!edited) setDraft(undefined)
        setRounds([])
        setPair({})
        setResults({})
        setTaskIds([id])
        setStep('select')
      }} />}
      {step === 'select' && rounds.length > 1 && <Space wrap>
        {rounds.map((round, index) => {
          const active = round.task_ids.includes(taskId)
          return <Button key={round.batch_id} aria-expanded={active} type={active ? 'primary' : 'default'}
            disabled={active} onClick={() => {
              setError('')
              openBatch(round.task_ids)
            }}>
            {t('第 {{number}} 批', { number: rounds.length - index })} · {round.task_ids.length === 1 ? t('{{count}} 张', { count: 1 }) : t('{{count}} 项任务', { count: round.task_ids.length })}
          </Button>
        })}
      </Space>}
      {step === 'select' && <p>{t('任务仅保留已提交的内容，无法恢复未提交的输入。')}</p>}
      {!edit && error && <Alert type="error" message={error} />}
      {!portrait && step === 'select' && actor && actor.photos.length > 0 && <section aria-label={t('正式相册')}>
        <strong>{t('正式相册')} · {actor.name}</strong>
        <div className="resource-import-pictures">
          {actor.photos.map(photo => <figure key={photo.id}>
            <Image src={buildFileDownloadUrl(photo.file_id)} alt={t('档案照')} />
            <figcaption>{t(portraitViewNames[photo.view_angle as keyof typeof portraitViewNames] ?? '角度未定')} #{photo.id}</figcaption>
          </figure>)}
        </div>
      </section>}
      {!portrait && step === 'select' && <CandidateComparison photos={photos} pair={pair} onChange={setPair}
        selected={selected} onSelect={selectPhoto} onReference={basis ? addReference : undefined} onEdit={creationId ? editPhoto : undefined} />}
      {confirming && adoption.fields}
      {selected.length > 1 && !editing && !adoption.appending && <p>{t('已选 {{count}} 张照片，共同创建一位演员。', { count: selected.length })}</p>}
      {!editing && shownTasks.map(id => {
        const item = results[id]
        const output = item?.outputs?.[0]
        const photo = candidatePhoto(item, rounds)
        if (confirming && (!photo || !selected.includes(photo.key))) return null
        const submission = item?.metadata?.appearance_candidate
        const view = submission?.view
        return <div key={id} role="status" className="grid min-w-0 gap-3">
          <section aria-label={t('任务执行记录')} className="min-w-0 space-y-1">
            <strong>{t('任务执行记录')}</strong>
            {item?.status === 'cancelled' && <span>{t('已取消')}</span>}
            <p>{t('任务编号')} · {id}</p>
            {submission && <>
              <CandidateProgress result={item} output={output} onRetry={child => {
                setTaskIds(current => !current.includes(id) || current.includes(child) ? current : [...current, child])
              }} />
              <PortraitChanges changes={submission.portrait_changes} />
              {submission.edit_source?.task_id && <p>{t('原图任务')} · {submission.edit_source.task_id}</p>}
              {submission.edit_source?.image_id && <p>{t('原图')} · #{submission.edit_source.image_id}</p>}
              <p>{submission.model_name} · {t('目标比例')} {submission.target_ratio} {view && <>· {view.position}/{view.total} · {t(portraitViewNames[view.angle as keyof typeof portraitViewNames])}</>}</p>
              {!confirming && <label>{t('最终提示词')}
                <Input.TextArea aria-label={t('最终提示词')} value={submission.execution_prompt} readOnly autoSize={{ minRows: 2, maxRows: 6 }} />
              </label>}
            </>}
          </section>
          {portrait && output && photo ? <section>
            <Image width={200} src={buildFileDownloadUrl(output.file_id)} alt={t('补图结果')} />
            <CandidateDestinations key={output.file_id} fileId={output.file_id}
              deliveredTo={output.delivery_status === 'published' ? submission?.portrait_actor_id : undefined} />
          </section> : output && photo ? <section aria-label={t('外貌候选')} className="min-w-0 space-y-2">
            <p><strong>{t('外貌候选')}</strong> · <CandidateCaption photo={photo} /></p>
            <Image width={200} src={buildFileDownloadUrl(output.file_id)} alt={t('外貌候选')}
              preview={{ open: preview === output.file_id, onOpenChange: open => setPreview(open ? output.file_id : '') }} />
            <div><Button onClick={() => setPreview(output.file_id)}>{t('查看大图')}</Button></div>
            {!confirming && <Space wrap>
              <Button disabled={!creationId} onClick={() => editPhoto(photo)}>{t('局部修改')}</Button>
              <Button disabled={!basis} onClick={() => addReference(photo.fileId)}>{t('用作参考')}</Button>
              <Button disabled={Object.values(pair).includes(photo.key)} onClick={() => setPair({ ...pair, left: photo.key })}>{t('放到左侧')}</Button>
              <Button disabled={Object.values(pair).includes(photo.key)} onClick={() => setPair({ ...pair, right: photo.key })}>{t('放到右侧')}</Button>
            </Space>}
            {confirming && adoption.photoFields(photo.fileId)}
            {adoption.created ? <p>{t('已加入演员档案')}</p> : <CandidateDestinations key={output.file_id} fileId={output.file_id}>
              {adopted => !selected.includes(photo.key) && <Button disabled={adoption.busy} onClick={() => selectPhoto(photo.key)}>
                {adopted ? t('另行采用') : t('选用这张图片')}
              </Button>}
            </CandidateDestinations>}
            {/* 撤选只改变本地确认范围，原件失效或无权读取去处时仍可操作。 */}
            {!adoption.created && selected.includes(photo.key) &&
              <Button disabled={adoption.busy} onClick={() => selectPhoto(photo.key)}>{t('取消选择')}</Button>}
          </section> : item && !['running', 'queued'].includes(item.status)
            ? <><Alert type="warning" message={item.error ? t(item.error) : t('暂无可用图片')} />
              {item.status === 'failed' && (item.error_code === 'generation_rejected' || item.error_code === 'provider_failed') && submission?.edit_source && <Button onClick={() => {
                setError('')
                setEdit({ source: submission.edit_source, initial: submission.execution_prompt })
              }}>{t('核对原图并重试局改')}</Button>}</>
            : item?.stage !== 'submission_unknown' && !error && <><Spin size="small" /> {submission?.archive_source ? t('等待取回和归档') : t('等待生成和归档')}</>}
        </div>
      })}
      {!portrait && step === 'select' && !selected.length && basis && <Button disabled={busy} onClick={() => setStep('edit')}>{t('继续调整')}</Button>}
    </div>
  </ResourceEditorFrame>
  {/* 独立挂载弹窗，避免抽屉拦截其 Esc 键。 */}
    {edit && <CandidateEditDialog actor={actor} source={edit.source} initial={edit.initial} busy={busy} error={error}
      onSubmit={submit} onClose={() => { setEdit(undefined); setError('') }} />}
  </>
}
