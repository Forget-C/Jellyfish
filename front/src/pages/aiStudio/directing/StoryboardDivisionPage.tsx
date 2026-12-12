import { Alert, Button, Input, Modal, Space } from 'antd'
import { useSearchParams, useBeforeUnload, useBlocker, useNavigate, useParams } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { ApiError, StudioChaptersService, type DraftRead, type DivisionAnalysis, type SourceSpan } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { StoryboardContextEditor } from './StoryboardContextEditor'
import { ChapterSourceSelection } from './ChapterSourceSelection'
import { chapterLocation } from './chapterNavigation'
import './workspace.css'
import './workbench-management.css'

export function divisionLocation(projectId: string, chapterId: string, draftId = 'new') {
  return `/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapterId)}/storyboards/${draftId}`
}

/** 新建时暂不持久化，首次保存仍由服务端核对所见版本。 */
async function openDivision(projectId: string, chapterId: string, draftId: string): Promise<DraftRead> {
  if (draftId !== 'new') {
    const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
    if (!data) throw new Error('未找到分镜草稿')
    return data
  }
  const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
  if (!data?.raw_text?.trim() || data.project_id !== projectId) throw new Error('请先保存本章原文')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.raw_text))
  const id = crypto.randomUUID()
  return { id, revision: 0, raw_text: data.raw_text, stage: 'division', scenes: [], name: data.next_canvas_name || data.title,
    source_version: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') }
}

export function StoryboardDivisionPage() {
  const { projectId = '', chapterId = '', draftId = '' } = useParams()
  const [params] = useSearchParams()
  const [refresh, setRefresh] = useState(0)
  const [draft, setDraft] = useState<DraftRead>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setDraft(undefined)
    setError('')
    void openDivision(projectId, chapterId, draftId).then(value => {
      if (active) setDraft(value)
    }).catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [projectId, chapterId, draftId, refresh])
  if (error) return <Alert type="error" message={error} />
  const scene = draft?.scenes.find(item => item.id === params.get('context'))
  if (draft && scene) return <StoryboardContextEditor key={scene.id} projectId={projectId} chapterId={chapterId} draft={draft} scene={scene} />
  return draft ? <DivisionEditor key={draft.id} initial={draft} reload={() => setRefresh(value => value + 1)} projectId={projectId} chapterId={chapterId} /> : null
}

/** 所有位置统一使用 Unicode 字符索引，原文只读。 */
function DivisionEditor({ initial, projectId, chapterId, reload }: { initial: DraftRead; reload: () => void; projectId: string; chapterId: string }) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const [latestVersion, setLatestVersion] = useState<string>()
  const [switching, setSwitching] = useState(false)
  useEffect(() => {
    if (!initial.revision) return
    let active = true
    void openDivision(projectId, chapterId, 'new').then(latest => {
      if (active && latest.source_version !== initial.source_version) setLatestVersion(latest.source_version)
    }).catch(cause => { if (active) setError(apiErrorMessage(cause)) })
    return () => { active = false }
  }, [initial, projectId, chapterId])
  const [name, setName] = useState(initial.name)
  const submittedName = !initial.revision && name === initial.name ? undefined : name
  const [scenes, setScenes] = useState(initial.scenes)
  const [span, setSpan] = useState<SourceSpan>()
  const [focus, setFocus] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmStage, setConfirmStage] = useState<DraftRead['stage']>()
  const leaving = useRef(false)
  const [analysis, setAnalysis] = useState<DivisionAnalysis>()
  const [checking, setChecking] = useState(initial.stage === 'division' && initial.revision > 0)
  const running = checking || analysis?.status === 'queued' || analysis?.status === 'running'
  useEffect(() => {
    if (!checking) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const { data } = await StudioChaptersService.storyboardDivisionAnalysis({ projectId, chapterId, draftId: initial.id })
        if (!active) return
        setAnalysis(data ?? undefined)
        if (data?.status === 'queued' || data?.status === 'running') {
          timer = setTimeout(poll, 1000)
          return
        }
        if (data?.status === 'succeeded') setScenes(data.candidates)
      } catch (cause) {
        if (active) { setError(apiErrorMessage(cause)); setAnalysis(undefined) }
      }
      if (active) setChecking(false)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [checking, projectId, chapterId, initial.id])
  const analyze = async () => {
    setSaving(true)
    setError('')
    const request = { projectId, chapterId, draftId: initial.id,
      requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes, stage: 'division' as const } }
    try {
      try {
        await StudioChaptersService.submitStoryboardDivisionAnalysis(request)
      } catch (cause) {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        // 提交结果未知时只重放同一草稿、同一修订的请求。
        await StudioChaptersService.submitStoryboardDivisionAnalysis(request)
      }
      leaving.current = true
      if (!initial.revision) navigate(divisionLocation(projectId, chapterId, initial.id), { replace: true })
      else reload()
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const chars = Array.from(initial.raw_text)
  const gaps = [...scenes.map((scene, i) => [scenes[i - 1]?.span.end || 0, scene.span.start]),
    [scenes[scenes.length - 1]?.span.end || 0, chars.length]].map(([start, end]) => ({
    start, end, text: chars.slice(start, end).join('').trim(),
  })).filter(gap => gap.text)
  const dirty = name !== initial.name || (scenes !== initial.scenes && scenes !== analysis?.candidates)
  const blocker = useBlocker(() => !leaving.current && (saving || dirty || gaps.length > 0))
  useBeforeUnload(event => {
    if (!leaving.current && (dirty || gaps.length)) { event.preventDefault(); event.returnValue = '' }
  })
  const back = chapterLocation(projectId) + '&canvases=' + encodeURIComponent(chapterId)
  const save = async (stage: DraftRead['stage']) => {
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.saveStoryboardDivision({ projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes, stage } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      leaving.current = true
      navigate(back + (stage === 'configure' ? '&draft=' + data.id : ''), { replace: true })
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const switchSource = async () => {
    if (!latestVersion) return
    setSaving(true)
    try {
      await StudioChaptersService.saveStoryboardDivision({ projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: latestVersion, name, scenes: [], stage: 'division' } })
      reload()
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false); setSwitching(false) }
  }
  const submit = (stage: DraftRead['stage']) => gaps.length ? setConfirmStage(stage) : void save(stage)
  const overlap = span && scenes.some(scene => scene.span.start < span.end && scene.span.end > span.start)
  const valid = name.trim() && scenes.every(scene => scene.title.trim())
  return <WorkspaceLayout className="management-workspace">
    <PageToolbar className="management-division-heading">
      <Space wrap>
        <Button disabled={saving} onClick={() => navigate(back, { replace: true })}>{uiText("返回画布")}</Button>
        <strong>{uiText("划分场次")}</strong>
        <Input maxLength={255} disabled={saving} aria-label={uiText("画布名称")} value={name} onChange={event => setName(event.target.value)} />
        <Button disabled={!valid || saving || running} onClick={() => void analyze()}>{uiText("智能划分")}</Button>
        <Button disabled={!valid || saving || running} onClick={() => submit('division')}>{uiText("保存进度")}</Button>
        <Button type="primary" disabled={!valid || !scenes.length || saving || running} onClick={() => submit('configure')}>{uiText("确认本次划分")}</Button>
      </Space>
    </PageToolbar>
    <WorkspaceScrollPanel className="management-division">
      {error && <Alert type="error" message={error} />}
      {latestVersion && <Alert type="info" message={uiText("章节原文已更新，当前仍沿用原版本")}
        action={<Button disabled={saving} onClick={() => setSwitching(true)}>{uiText("改用最新原文")}</Button>} />}
      <Modal open={switching} title={uiText("改用最新原文")} onCancel={() => setSwitching(false)}
        confirmLoading={saving} okText={uiText("确认切换并重新划分")} onOk={() => void switchSource()}>
        {uiText("切换后将清空本次划分、参考选择和生成结果。原任务仍保留。")}
      </Modal>
      {analysis && <Alert type={running || analysis.status === 'succeeded' ? 'info' : 'warning'}
        message={running ? uiText("正在智能划分") : analysis.status === 'succeeded' ? uiText("待确认划分") : uiText("智能划分失败，请重新划分")}
        description={analysis.task_id} />}
      <ChapterSourceSelection projectId={projectId} chapterId={chapterId} raw={initial.raw_text}
        marks={scenes.map(scene => ({ ...scene, label: scene.title }))} span={span} focusId={focus}
        onSelect={setSpan} onScene={setFocus} actions={<Button disabled={saving || running || !span || overlap || !chars.slice(span.start, span.end).join('').trim()}
          onClick={() => {
            if (!span) return
            const scene = { id: crypto.randomUUID(), title: uiText("场次 {{n}}", { n: scenes.length + 1 }), span }
            setScenes([...scenes, scene].sort((a, b) => a.span.start - b.span.start))
            setSpan(undefined)
            setFocus(scene.id)
          }}>{uiText("添加场次")}</Button>} />
      {overlap && <Alert type="warning" message={uiText("选区与已有场次重叠")} />}
      {!scenes.length && <p>{uiText("还没有场次")}</p>}
      {scenes.map((scene, i) => <div key={scene.id}>
        <Space wrap>
          <Input disabled={saving || running} aria-label={uiText("场次名称")} maxLength={255} value={scene.title} onFocus={() => setFocus(scene.id)}
            onChange={event => setScenes(scenes.map((item, index) => index === i ? { ...item, title: event.target.value } : item))} />
          <Button disabled={saving || running} onClick={() => setScenes(scenes.filter(item => item.id !== scene.id)
            .map(item => item.predecessor_id === scene.id ? { ...item, predecessor_id: null, continuity_text: null } : item))}>{uiText("移除场次")}</Button>
        </Space>
        <p>{chars.slice(scene.span.start, scene.span.end).join('')}</p>
      </div>)}
    </WorkspaceScrollPanel>
    <Modal open={!!confirmStage || blocker.state === 'blocked'} title={uiText("离开划分")} okText={uiText("确认离开")}
      cancelText={uiText("继续划分")} okButtonProps={{ disabled: saving }}
      onCancel={() => { setConfirmStage(undefined); blocker.reset?.() }}
      onOk={() => {
        setConfirmStage(undefined)
        if (confirmStage) void save(confirmStage)
        else blocker.proceed?.()
      }}>
      {!!gaps.length && <p>{uiText("未覆盖原文")} {gaps.map(gap => `${gap.start + 1}–${gap.end} ${gap.text.slice(0, 24)}`).join('、')}</p>}
      {!confirmStage && dirty && <p>{uiText("离开将放弃未保存的修改")}</p>}
    </Modal>
  </WorkspaceLayout>
}
