import { Alert, Button, Checkbox, Input, InputNumber, Select, Space } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type CandidateRevision, type DraftRead, type ObjectChoice, type SceneRun, type StoryboardAnswer } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { divisionLocation } from '../../../directing/StoryboardDivisionPage'

type Props = { projectId: string; chapterId: string; initial: DraftRead }

export function StoryboardGeneration({ projectId, chapterId, initial }: Props) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [opinions, setOpinions] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [accepted, setAccepted] = useState(false)
  const [choices, setChoices] = useState<Record<string, ObjectChoice>>({})
  const [retrySave, setRetrySave] = useState(false)
  const draftId = initial.id
  const canvasPath = (id: string) => `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/canvases/${encodeURIComponent(id)}`
  useEffect(() => {
    if (draft.delivered && draft.canvas_id) navigate(canvasPath(draft.canvas_id), { replace: true })
  }, [draft, projectId, chapterId, navigate])
  const running = draft.runs?.some(item => !item.question && ['running', 'queued'].includes(item.status))
  useEffect(() => {
    if (!running || busy) return
    let active = true
    const timer = setTimeout(() => {
      void StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
        .then(({ data }) => { if (active && data) setDraft(data) })
        .catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    }, 1000)
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draftId, draft, running, busy])
  const update = async (send: () => Promise<{ data?: DraftRead | null }>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { data } = await send()
      if (data) { setDraft(data); setAccepted(false); setRetrySave(false); setChoices({}) }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const location = { projectId, chapterId, draftId }
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const missingContinuity = selected.some(item => item.predecessor_id && !item.continuity_text &&
    !selected.some(candidate => candidate.id === item.predecessor_id))
  const pending = selected.filter(scene => !draft.runs?.some(run => run.scene_id === scene.id)
    && !selected.some(previous => previous.id === scene.predecessor_id))
  const generate = (sceneId?: string, retryTaskId?: string) => void update(() => StudioChaptersService.generateChapterStoryboard({
    ...location, requestBody: { revision: draft.revision, scene_id: sceneId, retry_task_id: retryTaskId },
  }))
  const saveScenes = (scenes: DraftRead['scenes']) => {
    void update(() => StudioChaptersService.saveStoryboardDivision({ ...location, requestBody: {
      scenes, stage: 'configure', name: draft.name, revision: draft.revision, source_version: draft.source_version,
    } }))
  }
  const select = (checked: boolean, sceneId?: string) => {
    saveScenes(draft.scenes.map(scene => !sceneId || scene.id === sceneId ? { ...scene, selected: checked } : scene))
  }
  const deliver = async () => {
    if (busy || !draft.runs) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.deliverChapterStoryboard({
        ...location, requestBody: { revision: draft.revision, task_ids: draft.runs.map(run => run.task_id), accept_issues: accepted, choices },
      })
      if (!data) throw new Error(uiText("保存结果未知"))
      navigate(canvasPath(data.canvas_id), { replace: true })
    } catch (cause) {
      setRetrySave(true)
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const answer = (run: SceneRun, action: StoryboardAnswer['action']) => {
    const question = run.question
    if (!question) return
    void update(() => StudioChaptersService.answerChapterStoryboard({ ...location, taskId: run.task_id,
      requestBody: { action, question_id: question.id, draft_revision: question.draft_revision,
        opinion: action === 'opinion' ? opinions[question.id] : null },
    }))
  }
  return <>
    <h3>{draft.name}</h3>
    {error && <Alert type="error" message={error} action={<Button onClick={() => void update(() => StudioChaptersService.storyboardDraft(location))}>{uiText("刷新")}</Button>} />}
    <Button disabled={busy} onClick={() => navigate(divisionLocation(projectId, chapterId, draft.id))}>{uiText("调整划分")}</Button>
    {draft.scenes.length > 1 && <Checkbox disabled={busy}
      checked={selected.length === draft.scenes.length} indeterminate={!!selected.length && selected.length < draft.scenes.length}
      onChange={event => select(event.target.checked)}>{uiText("全选")}</Checkbox>}
    {draft.scenes.map((scene, index) => {
      const previous = draft.scenes.find(item => item.id === scene.predecessor_id)
      const prior = draft.runs?.find(run => run.scene_id === previous?.id)
      return <section key={scene.id}>
      {draft.canvas_id && draft.scenes.length === 1 ? <strong>{scene.title}</strong> : <Checkbox disabled={busy} checked={scene.selected !== false}
        onChange={event => select(event.target.checked, scene.id)}>{scene.title}</Checkbox>}
      {draft.expired_reference_ids?.includes(scene.id) && <Alert type="error" message={uiText("项目参考已失效，请更新对象参考")} />}
      {draft.stale_scene_ids?.includes(scene.id) && <Alert type="warning" message={uiText("依据已变化，请重新生成")} />}
      <p>{draft.contexts?.[scene.id]?.note}</p>
      <p>{draft.contexts?.[scene.id]?.model_name}</p>
      {draft.contexts?.[scene.id]?.objects?.map(item => <p key={item.id}>{item.name} · {item.excerpt}</p>)}
      <Button disabled={busy} onClick={() => navigate(divisionLocation(projectId, chapterId, draft.id)
        + '?context=' + encodeURIComponent(scene.id))}>{uiText("核对生成依据")}</Button>
      <p>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</p>
      {index > 0 && <Select disabled={busy} allowClear
        aria-label={uiText("{{scene}}承接场次", { scene: scene.title })} placeholder={uiText("独立生成")}
        value={scene.predecessor_id ?? undefined}
        options={draft.scenes.slice(0, index).map(item => ({ value: item.id, label: item.title }))}
        onChange={value => saveScenes(draft.scenes.map(item => item.id === scene.id
          ? { ...item, predecessor_id: value ?? null, continuity_text: null } : item))} />}
      {previous && scene.selected !== false && !draft.runs?.some(item => item.scene_id === scene.id) &&
        (previous.selected === false ? <Space wrap>
          <Button disabled={busy} onClick={() => select(true, previous.id)}>
            {uiText("补选「{{scene}}」", { scene: previous.title })}
          </Button>
          {scene.continuity_text ? <span>{scene.continuity_text}</span> : <>
            <Input aria-label={uiText("{{scene}}承接说明", { scene: scene.title })} maxLength={2000}
              placeholder={uiText("填写「{{scene}}」的结束状态", { scene: previous.title })}
              value={notes[scene.id]} onChange={event => setNotes({ ...notes, [scene.id]: event.target.value })} />
            <Button disabled={busy || !notes[scene.id]?.trim()} onClick={() => saveScenes(draft.scenes.map(item =>
              item.id === scene.id ? { ...item, continuity_text: notes[scene.id].trim() } : item))}>
              {uiText("确认承接说明")}
            </Button>
          </>}
        </Space> : prior?.status === 'succeeded' ? <Space wrap>
          <Input aria-label={uiText("{{scene}}承接说明", { scene: scene.title })} maxLength={2000}
            placeholder={uiText("填写「{{scene}}」的结束状态", { scene: previous.title })}
            value={notes[scene.id]} onChange={event => setNotes({ ...notes, [scene.id]: event.target.value })} />
          <Button disabled={busy || !notes[scene.id]?.trim()} onClick={() => void update(() =>
            StudioChaptersService.generateChapterStoryboard({ ...location, requestBody: {
              revision: draft.revision, scene_id: scene.id,
              continuity: { scene_id: previous.id, task_id: prior.task_id, text: notes[scene.id].trim() },
            } }))}>{uiText("确认承接并生成")}</Button>
        </Space> : <p>{uiText("等待「{{scene}}」确认承接", { scene: previous.title })}</p>)}
      {draft.scenes.length > 1 && pending.includes(scene) && <Space>
        {draft.canvas_id && <span>{uiText("待生成")}</span>}
        <Button disabled={missingContinuity || busy} onClick={() => generate(scene.id)}>{uiText("生成本场")}</Button>
      </Space>}
    </section>})}
    {(!draft.canvas_id || pending.length > 0) && <Button disabled={missingContinuity || !pending.length} type="primary" loading={busy} onClick={() => generate()}>
      {draft.scenes.length === 1 ? uiText("开始生成") : uiText("开始生成（{{count}} 场）", { count: pending.length })}
    </Button>}
    {draft.canvas_id && <p>{draft.runs?.filter(run => run.status === 'succeeded').length}/{selected.length}</p>}
    {running && selected.length === 1 && <p role="status">{uiText("生成中")}</p>}
    {draft.runs?.map(run => <section key={run.task_id}>
      {selected.length > 1 && <h4>{draft.scenes.find(scene => scene.id === run.scene_id)?.title}
        {!run.question && run.status === 'queued' && uiText("排队中")}
        {!run.question && run.status === 'running' && uiText("生成中")}
      </h4>}
      {run.error && <Alert type="error" message={run.error} />}
      {['failed', 'cancelled'].includes(run.status) &&
        <Button disabled={busy} onClick={() => generate(run.scene_id, run.task_id)}>{uiText("重试本场")}</Button>}
      {run.question && <>
        <h4>{run.question.question}</h4>
        <p>{run.question.impact}</p>
        <p>{run.question.suggestion}</p>
        <Space wrap>
          <Button disabled={busy} onClick={() => answer(run, 'agree')}>{uiText("同意建议")}</Button>
          <Button disabled={busy} onClick={() => answer(run, 'reject')}>{uiText("拒绝建议")}</Button>
          <Input value={opinions[run.question.id] || ''} aria-label={uiText("其他意见")} onChange={event => setOpinions({ ...opinions, [run.question!.id]: event.target.value })} />
          <Button disabled={busy || !opinions[run.question.id]?.trim()} onClick={() => answer(run, 'opinion')}>{uiText("提交意见")}</Button>
        </Space>
      </>}
      {run.status === 'succeeded' && <>
        <h4>{uiText("待核对")}</h4>
        <CandidateShots run={run} busy={busy} title={draft.scenes.find(item => item.id === run.scene_id)!.title}
          onRevise={change => void update(() => StudioChaptersService.reviseChapterStoryboard({
            ...location, requestBody: { ...change, task_id: run.task_id, revision: draft.revision },
          }))} />
        {run.issues?.map((issue, i) => <Alert key={i} type="warning" message={issue.requirements} description={issue.suggestion} />)}
      </>}
    </section>)}
    {!!draft.conflicts?.length && <section>
      <h4>{uiText("待整合确认")}</h4>
      {draft.conflicts.map(({ current, previous }) => {
        const evidence = (item: typeof current) => <p>
          {draft.scenes.find(scene => scene.id === item.scene_id)?.title} · {item.name} · {item.excerpt}
          {' · '}{uiText("镜头")} {item.shot_numbers.join('、')} {item.file_id}
        </p>
        const decide = (action: ObjectChoice['action'], target?: string) =>
          setChoices({ ...choices, [current.card_id]: { action, target } })
        const choice = choices[current.card_id]
        return <section key={current.card_id}>
          {evidence(current)}
          <Button aria-pressed={choice?.action === 'separate'} onClick={() => decide('separate')}>{uiText("分别保留")}</Button>
          {previous.map(item => <div key={item.card_id}>
            {evidence(item)}
            <Space wrap>
              <Button type={choice?.target === item.card_id && choice.action === 'merge' ? 'primary' : 'default'}
                onClick={() => decide('merge', item.card_id)}>{uiText("确认合并")}</Button>
              <Button type={choice?.target === item.card_id && choice.action === 'local' ? 'primary' : 'default'}
                onClick={() => decide('local', item.card_id)}>{uiText("限定本场")}</Button>
            </Space>
          </div>)}
        </section>
      })}
    </section>}
    {!!draft.runs?.length && draft.runs.length === selected.length && draft.runs.every(run => run.status === 'succeeded') && <Space wrap>
      {draft.runs.some(run => run.issues?.length) && <Checkbox checked={accepted} onChange={event => setAccepted(event.target.checked)}>
        {uiText("已核对以上问题，仍采用本次分镜")}
      </Checkbox>}
      <Button type="primary" loading={busy} disabled={!!draft.expired_reference_ids?.length || draft.conflicts?.some(item => !choices[item.current.card_id]) || (!accepted && draft.runs.some(run => run.issues?.length))}
        onClick={() => void deliver()}>{retrySave ? uiText("重试保存") : uiText("确认并生成画布")}</Button>
    </Space>}
  </>
}


function CandidateShots({ run, title, busy, onRevise }: {
  run: SceneRun
  title: string
  busy: boolean
  onRevise: (change: Omit<CandidateRevision, 'revision' | 'task_id'>) => void
}) {
  const uiText = useUiText()
  const [edited, setEdited] = useState<Record<number, string>>({})
  const [operation, setOperation] = useState<{ index: number; action: 'split' | 'merge' | 'reorder' }>()
  const [cut, setCut] = useState(2)
  const [redo, setRedo] = useState(false)
  return <>{run.shots?.map((shot, i) => {
    const chars = Array.from(shot)
    const next = run.shots?.[i + 1]
    const description = run.descriptions?.[i] ?? shot
    const value = edited[i] ?? description
    return <div key={i}>
      <p>{uiText("镜头")} {i + 1} · {shot}</p>
      <Input.TextArea aria-label={uiText("{{scene}}镜头 {{number}} 描述", { scene: title, number: i + 1 })}
        disabled={busy} maxLength={4000} autoSize={{ minRows: 1, maxRows: 5 }} value={value}
        onChange={event => setEdited({ ...edited, [i]: event.target.value })} />
      {value !== description && <Button disabled={busy || !value.trim()}
        onClick={() => onRevise({ action: 'describe', number: i + 1, description: value.trim() })}>{uiText("保存镜头描述")}</Button>}
      {!operation && !redo && <Space wrap>
        {chars.length > 1 && <Button aria-label={uiText("拆镜")} disabled={busy} onClick={() => { setCut(2); setOperation({ index: i, action: 'split' }) }}>
          {uiText("拆镜")}
        </Button>}
        {next && <>
          <Button disabled={busy} onClick={() => setOperation({ index: i, action: 'merge' })}>{uiText("与下一镜合并")}</Button>
          <Button disabled={busy} onClick={() => setOperation({ index: i, action: 'reorder' })}>{uiText("与下一镜换序")}</Button>
        </>}
      </Space>}
      {operation?.index === i && <Alert type="info" message={uiText("核对受影响的镜头及承接")} description={<>
        {operation.action === 'split' && <label>{uiText("后一个镜头从第几个字开始")}
          <InputNumber min={2} max={chars.length} precision={0} value={cut} onChange={value => setCut(value ?? 2)} />
        </label>}
        <p>{operation.action === 'split' ? chars.slice(0, cut - 1).join('') + ' → ' + chars.slice(cut - 1).join('')
          : operation.action === 'merge' ? shot + ' + ' + next : next + ' → ' + shot}</p>
        <Space>
          <Button disabled={busy} onClick={() => setOperation(undefined)}>{uiText("取消")}</Button>
          <Button disabled={busy} onClick={() => onRevise({ number: i + 1, action: operation.action,
            split_at: operation.action === 'split' ? cut - 1 : undefined })}>{uiText("确认定向重做")}</Button>
        </Space>
      </>} />}
    </div>
  })}
    {redo ? <Alert type="warning" message={uiText("无法限定到单个镜头时，重新生成本场全部镜头。")} action={<Space>
      <Button disabled={busy} onClick={() => setRedo(false)}>{uiText("取消")}</Button>
      <Button disabled={busy} onClick={() => onRevise({ action: 'scene' })}>{uiText("确认重做本场")}</Button>
    </Space>} /> : <Button disabled={busy || !!operation} onClick={() => setRedo(true)}>{uiText("重做本场")}</Button>}
  </>
}
