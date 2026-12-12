import { Alert, Button, Checkbox, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { StudioChaptersService, type DraftRead, type SceneRun, type StoryboardAnswer } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'
import { divisionLocation } from '../../../directing/StoryboardDivisionPage'

type Props = { projectId: string; chapterId: string; initial: DraftRead }

export function StoryboardGeneration({ projectId, chapterId, initial }: Props) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [opinion, setOpinion] = useState('')
  const [accepted, setAccepted] = useState(false)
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
      if (data) setDraft(data)
      setOpinion('')
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setBusy(false) }
  }
  const location = { projectId, chapterId, draftId }
  const deliver = async () => {
    if (busy || !draft.runs) return
    setBusy(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.deliverChapterStoryboard({
        ...location, requestBody: { revision: draft.revision, task_ids: draft.runs.map(run => run.task_id), accept_issues: accepted },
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
        opinion: action === 'opinion' ? opinion : null },
    }))
  }
  return <>
    <h3>{draft.name}</h3>
    {error && <Alert type="error" message={error} action={<Button onClick={() => void update(() => StudioChaptersService.storyboardDraft(location))}>{uiText("刷新")}</Button>} />}
    <Button disabled={busy || !!draft.canvas_id} onClick={() => navigate(divisionLocation(projectId, chapterId, draft.id))}>{uiText("调整划分")}</Button>
    {draft.scenes.map(scene => <section key={scene.id}>
      <strong>{scene.title}</strong>
      <p>{draft.contexts?.[scene.id]?.note}</p>
      <p>{draft.contexts?.[scene.id]?.model_name}</p>
      {draft.contexts?.[scene.id]?.objects?.map(item => <p key={item.id}>{item.name} · {item.excerpt}</p>)}
      {!draft.canvas_id && <Button disabled={busy} onClick={() => navigate(divisionLocation(projectId, chapterId, draft.id)
        + '?context=' + encodeURIComponent(scene.id))}>{uiText("核对生成依据")}</Button>}
      <p>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</p>
    </section>)}
    {!draft.canvas_id && draft.scenes.length === 1 && <Button type="primary" loading={busy} onClick={() => void update(() =>
      StudioChaptersService.generateChapterStoryboard({ ...location, requestBody: { revision: draft.revision } }))}>{uiText("开始生成")}</Button>}
    {running && <p role="status">{uiText("生成中")}</p>}
    {draft.runs?.map(run => <section key={run.task_id}>
      {run.error && <Alert type="error" message={run.error} />}
      {run.question && <>
        <h4>{run.question.question}</h4>
        <p>{run.question.impact}</p>
        <p>{run.question.suggestion}</p>
        <Space wrap>
          <Button disabled={busy} onClick={() => answer(run, 'agree')}>{uiText("同意建议")}</Button>
          <Button disabled={busy} onClick={() => answer(run, 'reject')}>{uiText("拒绝建议")}</Button>
          <Input value={opinion} aria-label={uiText("其他意见")} onChange={event => setOpinion(event.target.value)} />
          <Button disabled={busy || !opinion.trim()} onClick={() => answer(run, 'opinion')}>{uiText("提交意见")}</Button>
        </Space>
      </>}
      {run.status === 'succeeded' && <>
        <h4>{uiText("待核对")}</h4>
        {run.shots?.map((shot, i) => <p key={i}>{uiText("镜头")} {i + 1} · {shot}</p>)}
        {run.issues?.map((issue, i) => <Alert key={i} type="warning" message={issue.requirements} description={issue.suggestion} />)}
      </>}
    </section>)}
    {!!draft.runs?.length && draft.runs.every(run => run.status === 'succeeded') && <Space wrap>
      {draft.runs.some(run => run.issues?.length) && <Checkbox checked={accepted} onChange={event => setAccepted(event.target.checked)}>
        {uiText("已核对以上问题，仍采用本次分镜")}
      </Checkbox>}
      <Button type="primary" loading={busy} disabled={!accepted && draft.runs.some(run => run.issues?.length)}
        onClick={() => void deliver()}>{retrySave ? uiText("重试保存") : uiText("确认并生成画布")}</Button>
    </Space>}
  </>
}
