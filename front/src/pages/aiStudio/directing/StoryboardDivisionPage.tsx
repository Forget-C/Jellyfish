import { xStoryboardWindow } from './storyboardWindow'
import { Alert, Button, Input, Modal, Space } from 'antd'
import { Navigate, useParams } from 'react-router-dom'
import { flushSync } from 'react-dom'
import type { SaveDraftScenes } from '../project/ProjectWorkbench/tabs/useStoryboardAutosave'
import { useWorkspaceDraft } from './WorkspaceDrafts'
import { useEffect, useState } from 'react'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { ApiError, StudioChaptersService, type DraftRead, type DivisionAnalysis, type SourceSpan } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { useUiText } from '../../../uiText'
import { ChapterSourceSelection } from './ChapterSourceSelection'
import { chapterLocation } from './chapterNavigation'
import './workspace.css'
import './workbench-management.css'

/** 新建时暂不持久化，首次保存仍由服务端核对所见版本。 */
export async function openDivision(projectId: string, chapterId: string, draftId: string): Promise<DraftRead> {
  if (draftId !== 'new') {
    const { data } = await StudioChaptersService.storyboardDraft({ projectId, chapterId, draftId })
    if (!data) throw new Error('未找到分镜草稿')
    return data
  }
  const { data } = await StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId })
  if (!data?.raw_text?.trim() || data.project_id !== projectId) throw new Error('请先保存本章原文')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.raw_text))
  const id = crypto.randomUUID().replace(/-/g, '')
  return { id, revision: 0, raw_text: data.raw_text, stage: 'division', scenes: [], name: data.next_canvas_name || data.title,
    source_version: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') }
}

export function StoryboardDivisionPage() {
  const { projectId = '', chapterId = '', draftId = '' } = useParams()
  return <Navigate replace to={chapterLocation(projectId) + '&canvases=' + encodeURIComponent(chapterId) + '&draft=' + encodeURIComponent(draftId)} />
}

type DivisionProps = {
  initial: DraftRead
  initialFocus?: string
  projectId: string
  chapterId: string
  onSaved: (id: string, stage?: DraftRead['stage']) => void
  onEditing: (editing: boolean) => void
  autosave: SaveDraftScenes
  blocked: boolean
}

/** 所有位置统一使用 Unicode 字符索引，原文只读。 */
export function DivisionEditor({ initial, initialFocus, projectId, chapterId, onSaved, onEditing, autosave, blocked }: DivisionProps) {
  const uiText = useUiText()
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
  const name = initial.name
  const submittedName = !initial.revision && name === initial.name ? undefined : name
  const [scenes, setScenes] = useState(initial.scenes)
  useEffect(() => setScenes(initial.scenes), [initial.scenes])
  const [span, setSpan] = useState<SourceSpan>()
  const [focus, setFocus] = useState<string | undefined>(initialFocus)
  const [submitting, setSaving] = useState(false)
  const saving = submitting || blocked
  const [error, setError] = useState('')
  const [confirmStage, setConfirmStage] = useState<DraftRead['stage']>()
  const [leaving, setLeaving] = useState(false)
  // 已完成保存的内部导航先解除退出保护，避免同一修改被重复确认。
  const saved = (id: string, stage?: DraftRead['stage']) => {
    flushSync(() => setLeaving(true))
    onSaved(id, stage)
  }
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
    const request = { xStoryboardWindow, projectId, chapterId, draftId: initial.id,
      requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes, stage: 'division' as const } }
    try {
      try {
        await StudioChaptersService.submitStoryboardDivisionAnalysis(request)
      } catch (cause) {
        if (cause instanceof ApiError && cause.status < 500) throw cause
        // 提交结果未知时只重放同一草稿、同一修订的请求。
        await StudioChaptersService.submitStoryboardDivisionAnalysis(request)
      }
      saved(initial.id)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const chars = Array.from(initial.raw_text)
  const gaps = [...scenes.map((scene, i) => [scenes[i - 1]?.span.end || 0, scene.span.start]),
    [scenes[scenes.length - 1]?.span.end || 0, chars.length]].map(([start, end]) => ({
    start, end, text: chars.slice(start, end).join('').trim(),
  })).filter(gap => gap.text)
  const persist = (values: DraftRead['scenes']) => {
    setScenes(values)
    if (values.every(item => item.title.trim())) {
      setAnalysis(undefined)
      void autosave(values, 'division')
    }
  }
  const dirty = scenes !== initial.scenes && scenes !== analysis?.candidates
  useEffect(() => {
    onEditing(saving || dirty || !!span)
    return () => onEditing(false)
  }, [saving, dirty, span, onEditing])
  const warn = dirty || (scenes.length > 0 && gaps.length > 0 && initial.stage === 'division')
  const uncovered = gaps.map(gap => `${gap.start + 1}–${gap.end} ${gap.text.slice(0, 24)}`).join('、')
  useWorkspaceDraft({
    name: uiText("场次划分"), dirty: !leaving && warn && !blocked, busy: !leaving && submitting,
    saveWarning: scenes.length && uncovered ? uiText("未覆盖原文") + ' ' + uncovered : undefined,
    discard: () => setLeaving(true),
  })
  const save = async (stage: DraftRead['stage']) => {
    setSaving(true)
    setError('')
    try {
      const { data } = await StudioChaptersService.saveStoryboardDivision({ xStoryboardWindow, projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: initial.source_version, name: submittedName, scenes, stage } })
      if (!data) throw new Error(uiText("草稿保存失败"))
      saved(data.id, stage)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false) }
  }
  const switchSource = async () => {
    if (!latestVersion) return
    setSaving(true)
    try {
      await StudioChaptersService.saveStoryboardDivision({ xStoryboardWindow, projectId, chapterId, draftId: initial.id,
        requestBody: { revision: initial.revision, source_version: latestVersion, name, scenes: [], stage: 'division' } })
      saved(initial.id)
    } catch (cause) { setError(apiErrorMessage(cause)) }
    finally { setSaving(false); setSwitching(false) }
  }
  const submit = (stage: DraftRead['stage']) => gaps.length ? setConfirmStage(stage) : void save(stage)
  const overlap = span && scenes.some(scene => scene.span.start < span.end && scene.span.end > span.start)
  const valid = name.trim() && scenes.every(scene => scene.title.trim())
  return <WorkspaceLayout className="management-workspace">
    <PageToolbar className="management-division-heading">
      <Space wrap>
        <Button disabled={!valid || saving || running} onClick={() => void analyze()}>{uiText("智能划分")}</Button>
        <Button id="confirm-storyboard-division" type="primary" disabled={!valid || !scenes.length || saving || running || !!span} onClick={() => submit('configure')}>{uiText("确认本次划分")}</Button>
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
      <div className="storyboard-division-columns">
        <ChapterSourceSelection projectId={projectId} chapterId={chapterId} browseKey={JSON.stringify([chapterId, initial.id.replace(/-/g, '')])} raw={initial.raw_text}
          marks={scenes.map(scene => ({ ...scene, label: scene.title }))} span={span} focusId={focus}
          onSelect={setSpan} onScene={setFocus} actions={<Button disabled={saving || running || !span || overlap || !chars.slice(span.start, span.end).join('').trim()}
            onClick={() => {
              if (!span) return
              const scene = { id: crypto.randomUUID(), title: uiText("场次 {{n}}", { n: scenes.length + 1 }), span }
              persist([...scenes, scene].sort((a, b) => a.span.start - b.span.start))
              setSpan(undefined)
              setFocus(scene.id)
            }}>{uiText("添加场次")}</Button>} />
        <div className="storyboard-division-scenes">
        {overlap && <Alert type="warning" message={uiText("选区与已有场次重叠")} />}
        {!scenes.length && <p>{uiText("还没有场次")}</p>}
        {scenes.map((scene, i) => <div key={scene.id}>
          <Space wrap>
            <Input disabled={saving || running} aria-label={uiText("场次名称")} maxLength={255} value={scene.title} onFocus={() => setFocus(scene.id)}
              onBlur={event => {
                if (dirty && event.relatedTarget?.id !== 'confirm-storyboard-division') persist(scenes)
              }}
              onPressEnter={event => { if (!event.nativeEvent.isComposing) event.currentTarget.blur() }}
              onChange={event => setScenes(scenes.map((item, index) => index === i ? { ...item, title: event.target.value } : item))} />
            <Button disabled={saving || running} onClick={() => persist(scenes.filter(item => item.id !== scene.id)
              .map(item => item.predecessor_id === scene.id ? { ...item, predecessor_id: null, continuity_text: null } : item))}>{uiText("移除场次")}</Button>
          </Space>
          <p>{chars.slice(scene.span.start, scene.span.end).join('')}</p>
        </div>)}
        </div>
      </div>
    </WorkspaceScrollPanel>
    <Modal open={!!confirmStage} title={uiText("离开划分")} okText={uiText("确认离开")}
      cancelText={uiText("继续划分")} okButtonProps={{ disabled: saving }}
      onCancel={() => setConfirmStage(undefined)}
      onOk={() => {
        setConfirmStage(undefined)
        if (confirmStage) void save(confirmStage)
      }}>
      {!!gaps.length && <p>{uiText("未覆盖原文")} {uncovered}</p>}
    </Modal>
  </WorkspaceLayout>
}
