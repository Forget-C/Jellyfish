import { ChapterCanvasList } from './ChapterCanvasList'
import { Alert, Button, Dropdown } from 'antd'
import { useRef, useState, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ResourceEditorFrame } from '../../../assets/components/ResourceEditorFrame'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { ApiError, StudioChaptersService, type DraftRead, type StoryboardDraftSummary } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

import { divisionLocation } from '../../../directing/StoryboardDivisionPage'

type Props = {
  projectId: string
  chapter: { id: string; title: string; rawText?: string }
  resumeMode: string | null
  onEdit: (mode: string) => void
  onClose: () => void
}

/** 创建身份先于请求保存，响应未知时只能核实同一次创建。 */
export function ChapterCanvasDrawer({ projectId, chapter, resumeMode, onEdit, onClose }: Props) {
  const uiText = useUiText()
  const navigate = useNavigate()
  const storageKey = 'chapter-canvas-create:' + JSON.stringify([projectId, chapter.id])
  const [pending, setPending] = useState(() => {
    try { return sessionStorage.getItem(storageKey) } catch { return null }
  })
  const [sourceRejected, setSourceRejected] = useState(false)
  const needsSource = sourceRejected || !chapter.rawText?.trim()
  const [mode, setMode] = useState(resumeMode)
  const [params, setParams] = useSearchParams()
  const draftId = params.get('draft')
  const [drafts, setDrafts] = useState<StoryboardDraftSummary[]>([])
  useEffect(() => {
    if (draftId) return
    const request = StudioChaptersService.listStoryboardDrafts({ projectId, chapterId: chapter.id })
    void request.then(({ data }) => setDrafts(data ?? [])).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapter.id, draftId])
  const [draft, setDraft] = useState<DraftRead>()
  const storyboard = () => {
    setMode('storyboard')
    if (!needsSource) navigate(divisionLocation(projectId, chapter.id))
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const frame = useRef<HTMLDivElement>(null)
  const create = async () => {
    if (saving) return
    setMode('direct')
    if (!pending && needsSource) return
    setSaving(true)
    setError('')
    try {
      const requestId = sessionStorage.getItem(storageKey) || crypto.randomUUID()
      sessionStorage.setItem(storageKey, requestId)
      setPending(requestId)
      const { data } = await StudioChaptersService.chapterCanvasCreate({ projectId, chapterId: chapter.id, requestId })
      if (!data) throw new Error(uiText("创建结果未知"))
      sessionStorage.removeItem(storageKey)
      if (frame.current) navigate(`/projects/${encodeURIComponent(projectId)}/chapters/${encodeURIComponent(chapter.id)}/canvases/${data.id}`)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 422) {
        sessionStorage.removeItem(storageKey)
        setPending(null)
        setSourceRejected(true)
      }
      setError(apiErrorMessage(cause))
    } finally { setSaving(false) }
  }
  useEffect(() => {
    if (!draftId) { setDraft(undefined); return }
    const request = StudioChaptersService.storyboardDraft({ projectId, chapterId: chapter.id, draftId })
    void request.then(({ data }) => setDraft(data ?? undefined)).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapter.id, draftId])
  if (draftId) return <ResourceEditorFrame id="storyboard-config" actions={null} open drawer drawerWidth={720}
    title={uiText("生成分镜")} backLabel={uiText("返回")} onClose={() => {
      const next = new URLSearchParams(params)
      next.delete('draft')
      setParams(next, { replace: true })
    }}>
    {error && <Alert type="error" message={error} />}
    {draft && <>
      <h3>{draft.name}</h3>
      <Button onClick={() => navigate(divisionLocation(projectId, chapter.id, draft.id))}>{uiText("调整划分")}</Button>
      {draft.scenes.map(scene => <section key={scene.id}>
        <strong>{scene.title}</strong>
        <p>{Array.from(draft.raw_text).slice(scene.span.start, scene.span.end).join('')}</p>
      </section>)}
    </>}
  </ResourceEditorFrame>
  return <ResourceEditorFrame id="chapter-canvases" open drawer drawerWidth={720}
    title={uiText("画布 · {{title}}", { title: chapter.title })} backLabel={uiText("返回")} onClose={onClose}
    actions={<Dropdown trigger={['click']} disabled={saving || !!pending} menu={{
      items: [{ key: 'direct', label: uiText("直接创建") },
        { key: 'storyboard', label: uiText("生成分镜") }], onClick: ({ key }) => key === 'storyboard' ? storyboard() : void create(),
    }}><Button type="primary">{uiText("新建画布")}</Button></Dropdown>}>
    <div ref={frame}>
      {error && <Alert type="error" message={error} />}
      {pending ? <Button loading={saving} onClick={() => void create()}>{uiText("核实创建结果")}</Button>
        : mode && <Alert type="info" showIcon message={!needsSource ? uiText("章节原文已保存") : uiText("请先保存章节原文")}
          action={!needsSource ? <Button onClick={mode === 'storyboard' ? storyboard : () => void create()}>{mode === 'storyboard' ? uiText("生成分镜") : uiText("直接创建")}</Button>
            : <Button onClick={() => onEdit(mode)}>{uiText("编辑原文")}</Button>} />}
      {!!drafts.length && <section style={{ maxHeight: '30vh', overflowY: 'auto' }}>
        <strong>{uiText("创建中")}</strong>
        {drafts.map(item => <Button block type="text" key={item.id} onClick={() => {
          if (item.stage === 'division') navigate(divisionLocation(projectId, chapter.id, item.id))
          else {
            const next = new URLSearchParams(params)
            next.set('draft', item.id)
            setParams(next)
          }
        }}>{item.name} · {item.analysis_status === 'succeeded' ? uiText("待确认划分")
          : item.analysis_status === 'queued' || item.analysis_status === 'running' ? uiText("正在智能划分")
            : item.stage === 'division' ? uiText("划分场次") : uiText("配置分镜")}</Button>)}
      </section>}
      <ChapterCanvasList projectId={projectId} chapterId={chapter.id} />
    </div>
  </ResourceEditorFrame>
}
