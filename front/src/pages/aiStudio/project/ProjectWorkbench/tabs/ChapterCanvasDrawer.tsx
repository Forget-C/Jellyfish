import { StoryboardGeneration } from './StoryboardGeneration'
import { ChapterCanvasRow } from './ChapterCanvasRow'
import { ChapterCanvasList } from './ChapterCanvasList'
import { ChapterCanvasActions } from './ChapterCanvasActions'
import { Alert, Button, Dropdown, Input, Modal } from 'antd'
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
  onDeleted: () => void
}

/** 创建身份先于请求保存，响应未知时只能核实同一次创建。 */
export function ChapterCanvasDrawer({ projectId, chapter, resumeMode, onEdit, onClose, onDeleted }: Props) {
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
  const [dirty, setDirty] = useState(false)
  const restore = useRef<string>()
  const leave = (exit: () => void) => {
    if (!dirty) { exit(); return }
    Modal.confirm({ zIndex: 2000, title: uiText("放弃未保存的修改？"), okText: uiText("放弃修改"),
      cancelText: uiText("继续编辑"), onOk: () => { setDirty(false); exit() } })
  }
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const q = search.trim()
  const [refresh, setRefresh] = useState(0)
  const [drafts, setDrafts] = useState<StoryboardDraftSummary[]>([])
  useEffect(() => {
    if (draftId) return
    const request = StudioChaptersService.listStoryboardDrafts({ projectId, chapterId: chapter.id })
    void request.then(({ data }) => setDrafts(data ?? [])).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapter.id, draftId, refresh])
  useEffect(() => {
    if (draftId || !drafts.length) return
    const timer = setTimeout(() => setRefresh(value => value + 1), 3000)
    return () => clearTimeout(timer)
  }, [draftId, drafts])
  const matches = q ? drafts.filter(item => item.name.toLowerCase().includes(q.toLowerCase())) : drafts
  const visible = q || expanded ? matches : matches.slice(0, 3)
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
  useEffect(() => {
    if (!draftId && restore.current) {
      const target = document.getElementById('resume-' + restore.current)
      if (target) { target.focus(); restore.current = undefined }
    }
  }, [draftId, drafts])
  if (draftId) return <ResourceEditorFrame id="storyboard-config" actions={null} open drawer drawerWidth={720}
    title={uiText("生成分镜")} backLabel={uiText("返回")} onClose={() => leave(() => {
      restore.current = draftId.replace(/-/g, '')
      setDrafts([])
      const next = new URLSearchParams(params)
      next.delete('draft')
      setParams(next, { replace: true })
    })}>
    {error && <Alert type="error" message={error} />}
    {draft && <StoryboardGeneration onDirty={setDirty} leave={leave} key={draft.id} initial={draft} projectId={projectId} chapterId={chapter.id} />}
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
      <Input allowClear aria-label={uiText("搜索画布名称")} placeholder={uiText("搜索画布名称")}
        value={search} onChange={event => setSearch(event.target.value)} />
      {!!matches.length && <section aria-label={uiText("创建中")} className="chapter-canvas-drafts">
        <div className="chapter-canvas-heading">
          <strong>{uiText("创建中")}</strong><span>{matches.length}</span>
          {!q && matches.length > 3 && <Button type="link" size="small" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? uiText("收起") : uiText("查看全部")}</Button>}
        </div>
        <div className="chapter-canvas-draft-items">
          {visible.map(item => <ChapterCanvasRow key={item.id} id={"resume-" + item.id} name={item.name}
            actions={<ChapterCanvasActions projectId={projectId} chapterId={chapter.id} item={item} draft
              onChanged={() => setRefresh(value => value + 1)} />}
            detail={item.progress || (item.analysis_status === 'succeeded' ? uiText("待确认划分")
              : item.analysis_status === 'queued' || item.analysis_status === 'running' ? uiText("正在智能划分")
                : item.stage === 'division' ? uiText("划分场次") : uiText("配置分镜"))}
            onClick={() => {
              if (item.stage === 'division') navigate(divisionLocation(projectId, chapter.id, item.id))
              else {
                const next = new URLSearchParams(params)
                next.set('draft', item.id)
                setParams(next)
              }
            }} />)}
        </div>
      </section>}
      <ChapterCanvasList key={q} q={q} onDeleted={onDeleted} projectId={projectId} chapterId={chapter.id} />
    </div>
  </ResourceEditorFrame>
}
