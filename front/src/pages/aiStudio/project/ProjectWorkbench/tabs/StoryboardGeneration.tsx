import { StoryboardSecondary } from '../../../directing/StoryboardSecondary'
import { CrossSceneObjects } from './CrossSceneObjects'
import { useStoryboardImpact } from '../../../directing/useStoryboardImpact'
import { intersects } from '../../../directing/StoryboardNotes'
import { useStoryboardSubmission } from './useStoryboardSubmission'
import { ObjectBatchButton, StoryboardRange } from './StoryboardRange'
import { BatchVideoModelDialog, VideoModelInfo } from '../../../directing/StoryboardVideoModel'
import { xStoryboardWindow } from '../../../directing/storyboardWindow'
import { buildFileDownloadUrl } from '../../../assets/utils'
import { Alert, Button, Dropdown, Image, Input, InputNumber, Modal, Select, Space } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type DeliveryRequest, type GenerationRequest, type CandidateRevision, type DraftRead, type ObjectChoice, type ObjectConflict, type DraftScene, type SceneRun, type StoryboardAnswer } from '../../../../../services/generated'
import { SceneEvidence, useSceneProgress } from './StoryboardProgress'
import { useUiText } from '../../../../../uiText'
import { createPortal } from 'react-dom'
import { WorkspaceLayout, WorkspaceScrollPanel } from '../../../../../components/layout/PageLayout'
import type { useStoryboardTemporary } from './useStoryboardTemporary'
import type { SaveDraftScenes } from './useStoryboardAutosave'

type Props = {
  temporary: ReturnType<typeof useStoryboardTemporary>
  sceneId?: string
  onScene: (id: string) => void
  autosave: SaveDraftScenes
  blocked: boolean
  projectId: string
  chapterId: string
  draft: DraftRead
  progress: boolean
  onDeliver: (requestBody: DeliveryRequest) => Promise<void>
  onDirty: (dirty: boolean) => void
  onUpdate: (value: DraftRead, started?: boolean) => void
  onContext: (id: string) => void
  actions: HTMLDivElement | null
}

export function StoryboardGeneration({ temporary, projectId, chapterId, draft, progress, onDeliver, onDirty, onUpdate, onContext, actions, autosave, blocked, sceneId, onScene }: Props) {
  const uiText = useUiText()
  const browseKey = 'storyboard-cross-objects:' + JSON.stringify([projectId, chapterId, draft.id])
  const [cross, setCross] = useState(() => {
    try { return !progress && localStorage.getItem(browseKey) === 'open' } catch { return false }
  })
  const showCross = (value: boolean) => {
    setCross(value)
    try { localStorage.setItem(browseKey, value ? 'open' : '') } catch { /* 浏览位置仅保存在本机。 */ }
  }
  const [batch, setBatch] = useState(false)
  const [submitting, setBusy] = useState(false)
  const busy = submitting || !!draft.delivering || blocked || temporary.pending
  const [error, setError] = useState('')
  const { opinions, descriptions: edits, choices } = temporary.inputs
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [discardOpen, setDiscardOpen] = useState(false)
  const unsavedShots = draft.runs?.flatMap(run => run.shots?.flatMap((shot, i) => {
    const value = edits[run.task_id]?.[i]
    return value !== undefined && value !== (run.descriptions?.[i] ?? shot)
      ? [{ scene: run.scene_id, number: i + 1 }] : []
  }) ?? []) ?? []
  const ready = !draft.expired_reference_ids?.length && !draft.conflicts?.some(item => !choices[item.current.card_id])
    && draft.runs?.every(run => run.review_status === 'passed')
  const dirty = draft.scenes.some(scene => scene.selected !== false && scene.predecessor_id && !scene.continuity_text &&
      notes[scene.id] && !draft.runs?.some(run => run.scene_id === scene.id))
  useLayoutEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  const retrySave = !!draft.delivery_failed && ready
  const draftId = draft.id
  const running = Object.values(draft.object_task_statuses ?? {}).some(status => ['running', 'queued'].includes(status))
    || draft.runs?.some(item => !item.question && ['running', 'queued'].includes(item.status))
  useEffect(() => {
    if (!running || busy) return
    let active = true
    const timer = setTimeout(() => {
      void StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
        .then(({ data }) => { if (active && data) onUpdate(data) })
        .catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    }, 1000)
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, chapterId, draftId, draft, running, busy])
  const update = async (send: () => Promise<{ data?: DraftRead | null }>, started = false) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { data } = await send()
      if (data) { onUpdate(data, started); return true }
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const location = { xStoryboardWindow, projectId, chapterId, draftId }
  const extract = (ids: string[]) => update(() => StudioChaptersService.extractStoryboardObjectBatch({
    ...location, requestBody: { revision: draft.revision, request_id: crypto.randomUUID(),
      targets: Object.fromEntries(ids.map(id => [id, draft.object_task_ids?.[id] ?? null])) },
  }))
  const selected = draft.scenes.filter(scene => scene.selected !== false)
  const [firstScene] = useState(selected[0]?.id)
  const configured = draft.scenes.find(scene => scene.id === (sceneId ?? firstScene)) ?? draft.scenes[0]
  const { current, summary, navigation } = useSceneProgress(draft, selected, sceneId, onScene)
  const run = current?.run
  const affected = new Set(run ? [run.scene_id] : [])
  const downstream = selected.filter(scene => {
    if (!scene.predecessor_id || !affected.has(scene.predecessor_id)) return false
    affected.add(scene.id)
    return true
  }).map(scene => scene.title)
  const { unknown, send } = useStoryboardSubmission(projectId, chapterId, draftId)
  const unstarted = selected.filter(scene => !draft.runs?.some(run => run.scene_id === scene.id))
  const blockedScenes = unstarted.filter(scene => draft.blocked_scenes?.[scene.id])
  const waiting = unstarted.filter(scene => !draft.blocked_scenes?.[scene.id]
    && selected.some(previous => previous.id === scene.predecessor_id))
  const pending = unstarted.filter(scene => !blockedScenes.includes(scene) && !waiting.includes(scene))
  const authorized = waiting.filter(scene => draft.waiting_scene_ids?.includes(scene.id))
  const joining = waiting.filter(scene => !authorized.includes(scene))
  const starting = [...pending, ...joining]
  const submit = (body: GenerationRequest) => void update(() => send(body), true)
  const generate = (sceneId?: string, retryTaskId?: string, continuity?: GenerationRequest['continuity']) => {
    if (unknown) return
    submit({ revision: draft.revision, request_id: crypto.randomUUID(), scene_id: sceneId,
      scene_ids: sceneId ? undefined : starting.map(scene => scene.id), retry_task_id: retryTaskId, continuity })
  }
  const confirmImpact = useStoryboardImpact(draft)
  const saveScenes = async (scenes: DraftRead['scenes']) => {
    const toggled = new Set(scenes.filter((scene, i) => scene.selected !== draft.scenes[i].selected).map(scene => scene.id))
    const changed = scenes.filter((scene, i) => scene.predecessor_id !== draft.scenes[i].predecessor_id ||
      scene.continuity_text !== draft.scenes[i].continuity_text ||
      (scene.predecessor_id && scene.continuity_text && toggled.has(scene.predecessor_id)))
    if (await confirmImpact(changed.map(item => item.id), toggled)) await autosave(scenes, 'configure')
  }
  const stop = (taskId: string | null) => void update(() => StudioChaptersService.stopChapterStoryboard({
    ...location, requestBody: { revision: draft.revision, task_id: taskId },
  }))
  const select = (checked: boolean, sceneId?: string) => {
    saveScenes(draft.scenes.map(scene => !sceneId || scene.id === sceneId ? { ...scene, selected: checked } : scene))
  }
  const deliver = async () => {
    if (busy || !draft.runs) return
    setBusy(true)
    setError('')
    setDiscardOpen(false)
    try {
      await onDeliver({ revision: draft.revision, task_ids: draft.runs.map(run => run.task_id), choices,
        defer: true, canvas_id: draft.canvas_id, discard_edits_version: discardOpen ? temporary.inputs.version : undefined })
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally { setBusy(false) }
  }
  const answer = (run: SceneRun, action: StoryboardAnswer['action']) => {
    const question = run.question
    if (!question) return
    void update(() => StudioChaptersService.answerChapterStoryboard({ ...location, taskId: run.task_id,
      requestBody: { action, question_id: question.id, draft_revision: question.draft_revision,
        opinion: action === 'opinion' ? opinions[run.task_id]?.text : null },
    }))
  }
  const generateLabel = !pending.length && joining.length ? uiText("加入生成队列（{{count}} 场）", { count: joining.length })
    : draft.canvas_id ? uiText("生成剩余分镜（{{count}} 场）", { count: starting.length })
      : uiText("生成分镜（{{count}} 场）", { count: starting.length })
  const blockedReason = (scene: DraftScene) => draft.blocked_scenes![scene.id]
  const group = (label: string, scenes: DraftScene[], reason?: (scene: DraftScene) => string, name = label, primary = false) =>
    <Dropdown trigger={['click']} disabled={!scenes.length} menu={{
      'aria-label': name, items: scenes.map(scene => ({ key: scene.id, label: reason ? scene.title + ' · ' + reason(scene) : scene.title })),
      onClick: ({ key }) => onScene(key),
    }}>
      <Button size={primary ? "middle" : "small"} type={primary ? "primary" : "link"} disabled={!scenes.length} aria-label={name}>{label}</Button>
    </Dropdown>
  if (cross && !progress) return <WorkspaceLayout className="storyboard-generation">
    <CrossSceneObjects projectId={projectId} chapterId={chapterId} draft={draft} onUpdate={onUpdate}
      back={() => showCross(false)} />
  </WorkspaceLayout>
  return <WorkspaceLayout className="storyboard-generation">
    {actions && createPortal(<>
      <StoryboardSecondary actions={!progress
        ? [{ label: uiText("跨场对象"), disabled: busy, onClick: () => showCross(true) }]
        : authorized.length || draft.runs?.some(item => item.status === 'queued')
          ? [{ label: uiText("停止后续生成"), disabled: busy, onClick: () => stop(null) }] : []} />
      {!starting.length && blockedScenes.length
        ? group(uiText("处理受阻（{{count}} 场）", { count: blockedScenes.length }), blockedScenes, blockedReason, undefined, true)
        : (!draft.canvas_id || starting.length > 0 || !selected.length) && <Button aria-label={generateLabel} disabled={busy || !!unknown || !starting.length} type="primary" loading={submitting} onClick={() => generate()}>
        {generateLabel}
      </Button>}
      {progress && !!draft.runs?.length && draft.runs.length === selected.length && draft.runs.every(run => run.status === 'succeeded') && <Space wrap>
        {ready && !retrySave && !draft.delivering && <span role="status">{uiText("待创建画布")}</span>}
        <Button type="primary" aria-label={retrySave ? uiText("重试创建") : uiText("创建画布")}
          loading={submitting || draft.delivering} disabled={busy || !ready}
          onClick={() => unsavedShots.length ? setDiscardOpen(true) : void deliver()}>
          {retrySave ? uiText("重试创建") : uiText("创建画布")}
        </Button>
      </Space>}
    </>, actions)}
    <Modal open={discardOpen} title={uiText("尚未应用的镜头描述")}
      cancelText={uiText("返回处理")} okText={uiText("放弃这些修改并创建画布")}
      okButtonProps={{ disabled: busy || !ready, danger: true }} onOk={() => void deliver()}
      onCancel={() => { setDiscardOpen(false); if (unsavedShots[0]) onScene(unsavedShots[0].scene) }}>
      {unsavedShots.map(item => <p key={item.scene + ':' + item.number}>
        {draft.scenes.find(scene => scene.id === item.scene)?.title} · {uiText("镜头")} {item.number}
      </p>)}
    </Modal>
    {unknown && <Alert type="warning" message={uiText("发起结果未知，请核实原请求")} action={
      <Button disabled={busy} onClick={() => submit(unknown)}>{uiText("核实发起结果")}</Button>} />}
    {batch && <BatchVideoModelDialog draft={draft} chapterId={chapterId} projectId={projectId}
      onSaved={onUpdate} onClose={() => setBatch(false)} />}
    <div className="storyboard-progress">
    <div className="storyboard-sidebar">
      {progress ? <><Space wrap>{summary}</Space>{navigation}</> :
        <StoryboardRange draft={draft} extract={extract} current={configured} busy={busy} choose={onScene} select={select}
          summary={<div className="storyboard-range-summary">
            {group(uiText("已选") + ' ' + selected.length + '/' + draft.scenes.length, selected)}
            {group(uiText("立即") + ' ' + pending.length, pending, undefined, uiText("立即生成") + ' ' + pending.length)}
            {group(uiText("等待") + ' ' + waiting.length, waiting,
              scene => uiText("等待{{scene}}", { scene: selected.find(item => item.id === scene.predecessor_id)!.title })
                + (authorized.includes(scene) ? ' · ' + uiText("已授权") : ''), uiText("等待承接") + ' ' + waiting.length)}
            {group(uiText("受阻") + ' ' + blockedScenes.length, blockedScenes, blockedReason)}
          </div>}>
          <ObjectBatchButton error={error} draft={draft} busy={busy} extract={extract} />
          <Button disabled={busy || !selected.length} onClick={() => setBatch(true)}>{uiText("目标视频模型")}</Button>
        </StoryboardRange>}
    </div>
    <WorkspaceScrollPanel key={progress ? current?.scene.id : configured.id}>
      {!selected.length && <Alert type="info" message={uiText("请选择至少一个场次")} />}
      {!!unstarted.length && draft.scenes.length > 1 && <div className="storyboard-submission">
        <strong>{uiText("本次新增授权 {{count}} 场", { count: starting.length })}
          {!!blockedScenes.length && ' · ' + uiText("受阻 {{count}} 场不授权", { count: blockedScenes.length })}</strong>
        <span>{uiText("立即生成（{{count}} 场）", { count: pending.length })} · {pending.map(scene => scene.title).join('、') || uiText("无")}</span>
        {!!joining.length && <span>{uiText("授权等待（{{count}} 场）", { count: joining.length })} · {joining.map(scene => scene.title).join('、')}</span>}
        {!!authorized.length && <span>{uiText("已授权等待（{{count}} 场）", { count: authorized.length })} · {authorized.map(scene => scene.title).join('、')}</span>}
      </div>}
      {!!blockedScenes.length && <Alert type="warning" message={uiText("暂不生成（{{count}} 场）", { count: blockedScenes.length })}
        description={<>{blockedScenes.map(scene => <div key={scene.id}>{scene.title} · {draft.blocked_scenes?.[scene.id]}</div>)}
          {uiText("补齐后请再次发起")}</>} />}
      {error && !unknown && <Alert type="error" message={error} action={<Button onClick={() => void update(() => StudioChaptersService.storyboardDraft(location))}>{uiText("刷新")}</Button>} />}
      {draft.scenes.map((scene, index) => {
        if (scene !== (progress ? current?.scene : configured)) return null
        const context = draft.contexts?.[scene.id]
        const shared = draft.shooting_notes?.filter(note => intersects(note, scene) &&
          !note.excluded?.includes(scene.id) && (note.choice === 'adopt' || note.choice === 'delegate'))
        const previous = draft.scenes.find(item => item.id === scene.predecessor_id)
        const prior = draft.runs?.find(run => run.scene_id === previous?.id)
        return <section key={scene.id} id={"storyboard-scene-" + scene.id} tabIndex={-1}>
          <strong>{scene.title}</strong>
          {draft.expired_reference_ids?.includes(scene.id) && <Alert type="error" message={uiText("项目参考已失效，请更新对象参考")} />}
          {draft.stale_scene_ids?.includes(scene.id) && <>
            <Alert type="warning" message={draft.blocked_scenes?.[scene.id] || uiText("依据已变化，请重新生成")} />
            {!!draft.comparison_shots?.[scene.id]?.length && <details>
              <summary>{uiText("旧镜头 · 仅供对照")}</summary>
              {draft.comparison_shots[scene.id].map((text, i) => <p key={i}>{i + 1} · {text}</p>)}
            </details>}
          </>}
          {progress && run ? <SceneEvidence key={run.task_id} run={run} previous={previous} /> : <>
          <dl>
            <dt>{uiText("场次原文")}</dt><dd>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</dd>
            <dt>{uiText("拍摄解释")}</dt>
            {shared?.map(note => <dd key={note.id}>{note.choice === 'delegate' ? uiText("交由生成设计") : uiText("采用解释")} · {note.text}</dd>)}
            {(context?.note || !shared?.length) && <dd>{context?.note || uiText("未指定")}</dd>}
            <dt>{uiText("对象参考")}</dt>
            {!context?.objects?.length && <dd>{uiText("未指定")}</dd>}
            {context?.objects?.map(item => <dd key={item.id}>{item.name} · {item.excerpt}</dd>)}
            <dt>{uiText("目标视频模型")}</dt><dd>{context?.model_name || uiText("仅生成分镜设计")}</dd>
            <dd><VideoModelInfo model={context?.model_id} /></dd>
            {context?.individual_model && <dd>{uiText("已单独配置")}</dd>}
          </dl>
          </>}
          <Button disabled={busy} id={'context-' + scene.id} onClick={() => onContext(scene.id)}>{uiText("核对生成依据")}</Button>
          {!progress && index > 0 && <h4>{uiText("场次承接")}</h4>}
          {!progress && index > 0 && <Select disabled={busy} allowClear
            aria-label={uiText("{{scene}}承接场次", { scene: scene.title })} placeholder={uiText("独立生成")}
            value={scene.predecessor_id ?? undefined}
            options={draft.scenes.slice(0, index).map(item => ({ value: item.id, label: item.title }))}
            onChange={value => saveScenes(draft.scenes.map(item => item.id === scene.id
              ? { ...item, predecessor_id: value ?? null, continuity_text: null } : item))} />}
          {previous && scene.selected !== false && !draft.runs?.some(item => item.scene_id === scene.id) &&
            <ContinuityEditor scene={scene} previous={previous} prior={prior} busy={busy || !!unknown || blockedScenes.includes(scene) && previous.selected !== false}
              note={notes[scene.id] ?? ''} onChange={text => setNotes({ ...notes, [scene.id]: text })}
              onInclude={() => select(true, previous.id)} onConfirm={text => {
                if (previous.selected === false) {
                  saveScenes(draft.scenes.map(item => item.id === scene.id ? { ...item, continuity_text: text } : item))
                } else if (prior) {
                  generate(scene.id, undefined, { scene_id: previous.id, task_id: prior.task_id, text })
                }
              }} />}
          {draft.scenes.length > 1 && pending.includes(scene) && <Space>
            <Button disabled={!!unknown || busy} onClick={() => generate(scene.id)}>{uiText("生成本场分镜")}</Button>
          </Space>}
      </section>})}
      {progress && <>
        {run && <section key={run.task_id} id={"storyboard-run-" + run.scene_id} tabIndex={-1}>
          {['running', 'queued'].includes(run.status) &&
            <Button disabled={busy || run.cancel_requested} onClick={() => stop(run.task_id)}>
              {run.cancel_requested ? uiText("取消中") : uiText("取消任务")}
            </Button>}
          {!!run.previous_shots?.length && <Alert type="info" message={uiText("保留原候选")}
            description={<>
              {run.previous_shots.map((text, i) => <p key={i}>{i + 1} · {text}</p>)}
              {['failed', 'cancelled'].includes(run.status) && <Button disabled={busy}
                onClick={() => void update(() => StudioChaptersService.reviseChapterStoryboard({
                  ...location, requestBody: { revision: draft.revision, task_id: run.task_id, action: 'restore' },
                }))}>{uiText("沿用原候选")}</Button>}
            </>} />}
          {run.error && !run.history.failure && <Alert type="error" message={run.error} />}
          {['failed', 'cancelled'].includes(run.status) &&
            <Button disabled={busy || !!unknown} onClick={() => generate(run.scene_id, run.task_id)}>{uiText("重试本场")}</Button>}
          {run.question && <>
            <h4>{run.question.question}</h4>
            <p>{run.question.impact}</p>
            <p>{uiText("影响镜头")} · {run.question.shot_ids.join('、')}</p>
            <p>{run.question.suggestion}</p>
            <Space wrap>
              <Button disabled={busy} onClick={() => answer(run, 'agree')}>{uiText("同意建议")}</Button>
              <Button disabled={busy} onClick={() => answer(run, 'reject')}>{uiText("拒绝建议")}</Button>
              <Input value={opinions[run.task_id]?.text ?? ''} maxLength={16000} aria-label={uiText("其他意见")}
                onChange={event => temporary.change({ opinions: { ...opinions, [run.task_id]: {
                  question_id: run.question!.id, draft_revision: run.question!.draft_revision, text: event.target.value,
                } } })} />
              <Button disabled={busy || !opinions[run.task_id]?.text.trim()} onClick={() => answer(run, 'opinion')}>{uiText("提交意见")}</Button>
            </Space>
          </>}
          {run.status === 'succeeded' && <>
            <h4>{uiText("镜头草案")}</h4>
            <CandidateShots downstream={downstream} edited={edits[run.task_id] ?? {}} setEdited={value => temporary.change({ descriptions: { ...edits, [run.task_id]: value } })}
              inputDisabled={submitting || blocked}
              run={run} busy={busy} title={draft.scenes.find(item => item.id === run.scene_id)!.title}
              onRevise={change => void update(() => StudioChaptersService.reviseChapterStoryboard({
                ...location, requestBody: { ...change, task_id: run.task_id, revision: draft.revision },
              }))} />
            {run.issues?.map((issue, i) => <Alert key={i} type="warning" message={issue.requirements}
              description={<>{issue.suggestion}<p>{uiText("影响镜头")} · {issue.shot_ids.join('、')}</p></>} />)}
            {run.review_status === 'pending' && <Button disabled={busy}
              onClick={() => void update(() => StudioChaptersService.confirmStoryboardReview({
                ...location, taskId: run.task_id, candidate: run.candidate_revision!,
              }))}>{uiText("确认本场警告")}</Button>}
            {run.review_status === 'blocked' && <Alert type="error" message={uiText("请先修正结构错误或重做本场")} />}
            {run.review_status === 'passed' && !!run.issues?.length && <p>{uiText("本场警告已确认")}</p>}
          </>}
        </section>}
        {!!draft.conflicts?.length && <ObjectReview conflicts={draft.conflicts} scenes={draft.scenes}
          choices={choices} setChoices={value => temporary.change({ choices: value })} busy={busy} />}
      </>}
    </WorkspaceScrollPanel>
    </div>
  </WorkspaceLayout>
}


function CandidateShots({ run, title, busy, inputDisabled, onRevise, edited, setEdited, downstream }: {
  downstream: string[]
  inputDisabled: boolean
  edited: Record<number, string>
  setEdited: (value: Record<number, string>) => void
  run: SceneRun
  title: string
  busy: boolean
  onRevise: (change: Omit<CandidateRevision, 'revision' | 'task_id'>) => void
}) {
  const uiText = useUiText()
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
        disabled={inputDisabled} maxLength={4000} autoSize={{ minRows: 1, maxRows: 5 }} value={value}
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
        <p>{uiText("影响镜头")} · {operation.action === 'split' ? i + 1 : [i + 1, i + 2].join('、')}</p>
        <p>{uiText("依赖后场")} · {downstream.join('、') || uiText("无")}</p>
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


/** 多项按当前冲突逐项核对，最终随交付一次提交。 */
function ObjectReview({ conflicts, scenes, choices, setChoices, busy }: {
  conflicts: ObjectConflict[]
  scenes: DraftScene[]
  choices: Record<string, ObjectChoice>
  setChoices: (choices: Record<string, ObjectChoice>) => void
  busy: boolean
}) {
  const uiText = useUiText()
  const [index, setIndex] = useState(conflicts.length === 1 ? 0 : -1)
  const heading = useRef<HTMLHeadingElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const entered = useRef(false)
  useEffect(() => {
    if (entered.current) (index < 0 ? open.current : heading.current)?.focus()
  }, [index])
  const count = conflicts.filter(item => choices[item.current.card_id]).length
  const item = conflicts[index]
  if (!item) return <section>
    <h4>{uiText("待整合确认")}</h4>
    <Space wrap>
      <span>{uiText("已选择 {{count}}/{{total}} 项", { count, total: conflicts.length })}</span>
      <Button ref={open} onClick={() => {
        entered.current = true
        setIndex(Math.max(0, conflicts.findIndex(entry => !choices[entry.current.card_id])))
      }}>{uiText("逐项确认")}</Button>
    </Space>
  </section>
  const { current, previous } = item
  const evidence = (item: typeof current) => {
    const scene = scenes.find(scene => scene.id === item.scene_id)?.title
    const title = scene + ' · ' + item.name
    return <Space align="start">
      {item.file_id && <Image width={72} height={72} style={{ objectFit: 'cover' }}
        alt={uiText("{{title}}参考图", { title })} src={buildFileDownloadUrl(item.file_id)} />}
      <div>
        <strong>{title}</strong>
        {item.description && <div>{uiText("描述")} · {item.description}</div>}
        <div>{uiText("原文")} · {item.excerpt}</div>
        <div>{uiText("引用镜头")} · {item.shot_numbers.join('、') || uiText("无")}</div>
      </div>
    </Space>
  }
  const decide = (action: ObjectChoice['action'], target?: string) =>
    setChoices({ ...choices, [current.card_id]: { action, target } })
  const choice = choices[current.card_id]
  return <section>
    <h4 ref={heading} tabIndex={-1}>{uiText("待整合确认")} · {current.name} · {index + 1}/{conflicts.length}</h4>
    {conflicts.length > 1 && <Space wrap>
      <Button onClick={() => setIndex(-1)}>{uiText("返回总览")}</Button>
      <Button disabled={!index} onClick={() => setIndex(index - 1)}>{uiText("上一项")}</Button>
      <Button disabled={index === conflicts.length - 1} onClick={() => setIndex(index + 1)}>{uiText("下一项")}</Button>
    </Space>}
    {evidence(current)}
    <Button disabled={busy} aria-pressed={choice?.action === 'separate'} onClick={() => decide('separate')}>{uiText("分别保留")}</Button>
    {previous.map(item => <div key={item.card_id}>
      {evidence(item)}
      <Space wrap>
        <Button disabled={busy} type={choice?.target === item.card_id && choice.action === 'merge' ? 'primary' : 'default'}
          onClick={() => decide('merge', item.card_id)}>{uiText("确认合并")}</Button>
        <Button disabled={busy} type={choice?.target === item.card_id && choice.action === 'local' ? 'primary' : 'default'}
          onClick={() => decide('local', item.card_id)}>{uiText("限定本场")}</Button>
      </Space>
    </div>)}
  </section>
}


/** 未勾选前场时允许手填依据，勾选后须等前场结果通过。 */
function ContinuityEditor({ scene, previous, prior, busy, note, onChange, onInclude, onConfirm }: {
  scene: DraftScene
  previous: DraftScene
  prior?: SceneRun
  busy: boolean
  note: string
  onChange: (value: string) => void
  onInclude: () => void
  onConfirm: (value: string) => void
}) {
  const uiText = useUiText()
  const manual = previous.selected === false
  if (!manual && prior?.review_status !== 'passed') {
    return <p>{uiText("等待「{{scene}}」确认承接", { scene: previous.title })}</p>
  }
  return <Space wrap>
    {!!prior?.descriptions?.length && <p>{uiText("前场末镜")} · {prior.descriptions[prior.descriptions.length - 1]}</p>}
    {manual && <Button disabled={busy} onClick={onInclude}>
      {uiText("补选「{{scene}}」", { scene: previous.title })}
    </Button>}
    {manual && scene.continuity_text ? <span>{scene.continuity_text}</span> : <>
      <Input aria-label={uiText("{{scene}}承接说明", { scene: scene.title })} maxLength={2000}
        placeholder={uiText("填写「{{scene}}」的结束状态", { scene: previous.title })}
        value={note} onChange={event => onChange(event.target.value)} />
      <Button disabled={busy || !note.trim()} onClick={() => onConfirm(note.trim())}>
        {manual ? uiText("确认承接说明") : uiText("确认承接并生成")}
      </Button>
    </>}
  </Space>
}
