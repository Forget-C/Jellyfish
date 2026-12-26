import { ChapterCanvasDrawer } from './ChapterCanvasDrawer'
import { useUiText } from '../../../../../uiText'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Empty, Input, Space, Table } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { StudioChaptersService, type ChapterRead } from '../../../../../services/generated'
import { useChapters } from '../hooks/useProjectData'
import { ChapterRawTextEditorDrawer } from '../../../chapter/components/ChapterRawTextEditorDrawer'
import { chapterLocation, readChapterBrowse, saveChapterBrowse } from '../../../directing/chapterNavigation'
import { WorkspaceDrafts } from '../../../directing/WorkspaceDrafts'
import { ProjectContentToolbar } from '../ProjectContentToolbar'
import '../project-production.css'
import '../../../directing/workspace.css'

/** 章节表格负责章节管理和正文编辑，创作方案统一从画布抽屉进入。 */
export function ChaptersTab() {
  const { projectId = '' } = useParams()
  return <WorkspaceDrafts><ChaptersContent key={projectId} /></WorkspaceDrafts>
}

function ChaptersContent() {
  const uiText = useUiText()
  const { projectId = '' } = useParams()
  const navigate = useNavigate()
  const { state, key: locationKey } = useLocation()
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(() => readChapterBrowse(projectId).page || 1)
  const [query, setQuery] = useState(() => readChapterBrowse(projectId).query || '')
  const { chapters, loading, total, totalKnown, error, refresh } = useChapters(projectId, { page, pageSize: 10, query })
  const [readDenied, setReadDenied] = useState(false)
  const denyRead = useCallback(() => setReadDenied(true), [])
  const [creating, setCreating] = useState(false)
  const canvasChapterId = params.get('canvases')
  const [unavailable, setUnavailable] = useState<string>()
  const listedChapter = chapters.find(chapter => chapter.id === canvasChapterId)
  const [otherChapter, setOtherChapter] = useState<{ id: string; title: string; rawText?: string }>()
  // 概览与章节表格可能处于不同分页或搜索条件。
  useEffect(() => {
    if (!canvasChapterId || listedChapter || loading) return
    const request = StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId: canvasChapterId })
    void request.then(({ data }) => {
      if (data?.project_id === projectId) setOtherChapter({ id: data.id, title: data.title, rawText: data.raw_text ?? undefined })
      else setUnavailable(canvasChapterId)
    }).catch(() => { if (!request.isCancelled) setUnavailable(canvasChapterId) })
    return () => request.cancel()
  }, [canvasChapterId, listedChapter, loading, projectId])
  const canvasChapter = listedChapter ?? (otherChapter?.id === canvasChapterId ? otherChapter : undefined)
  const sourceTask = params.get('sourceTask') || undefined
  const newDraft = params.get('newDraft') || undefined
  const editingId = params.get('edit') || undefined
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const lastEditing = useRef(editingId)
  useEffect(() => {
    if (lastEditing.current && !editingId) restoreFocus()
    lastEditing.current = editingId
  }, [editingId])
  useEffect(() => {
    if (loading || !root.current) return
    let element = root.current.parentElement
    while (element && !['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) element = element.parentElement
    if (!element) return
    const scroll = element
    scroll.scrollTop = readChapterBrowse(projectId).top || 0
    const save = () => saveChapterBrowse(projectId, '', { top: scroll.scrollTop })
    scroll.addEventListener('scroll', save)
    return () => scroll.removeEventListener('scroll', save)
  }, [projectId, loading, page, query])
  const returnedChapter = typeof state?.chapterReturn === 'string' ? state.chapterReturn : undefined
  const focusedReturn = useRef<string>()
  const [offPageChapter, setOffPageChapter] = useState<{ id: string; title: string; count?: number }>()
  const returnIsListed = chapters.some(chapter => chapter.id === returnedChapter)
  const showOffPageChapter = !loading && !returnIsListed && offPageChapter?.id === returnedChapter && offPageChapter
  useEffect(() => {
    if (loading || !returnedChapter || returnIsListed || focusedReturn.current === locationKey) return
    const request = StudioChaptersService.getChapterApiV1StudioChaptersChapterIdGet({ chapterId: returnedChapter })
    void request.then(({ data }) => {
      if (data?.project_id === projectId) setOffPageChapter({ id: data.id, title: data.title, count: data.canvas_count ?? undefined })
    }).catch(() => { /* The chapter list remains usable if the return target is unavailable. */ })
    return () => request.cancel()
  }, [loading, projectId, returnedChapter, returnIsListed, locationKey])
  useEffect(() => {
    if (loading || !returnedChapter || !root.current || focusedReturn.current === locationKey) return
    const button = Array.from(root.current.querySelectorAll<HTMLButtonElement>('button[data-chapter-canvas]'))
      .find(item => item.dataset.chapterCanvas === returnedChapter)
    if (!button) return
    focusedReturn.current = locationKey
    if (!root.current.contains(document.activeElement) && !document.activeElement?.matches('input, textarea, [contenteditable=true]')) button.focus()
  }, [loading, returnedChapter, returnIsListed, showOffPageChapter, locationKey])
  useEffect(() => {
    if (params.get('create') === '1') {
      setCreating(true)
      setParams(previous => { const next = new URLSearchParams(previous); next.delete('create'); return next }, { replace: true })
    }
  }, [params, setParams])
  const openEditor = (id: string) => {
    trigger.current = document.activeElement as HTMLElement
    navigate(`${chapterLocation(projectId)}&edit=${encodeURIComponent(id)}`)
  }
  const openCanvases = (id: string) => setParams({ tab: 'chapters', canvases: id })
  const closeEditor = () => {
    if (state?.canvasReturn) {
      const { returnPlan, designFocus, scriptReturn } = state
      setParams(state.canvasReturn, { replace: true, state: { returnPlan, designFocus, scriptReturn } })
      return
    }
    const next = new URLSearchParams(params)
    for (const key of ['chapter', 'sequence', 'panel', 'edit', 'mode', 'newDraft', 'sourceTask', 'sourceIssue', 'sourceVersion', 'sourceStart', 'sourceEnd']) next.delete(key)
    setParams(next, { replace: true })
  }
  const restoreFocus = () => {
    if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
    else root.current?.querySelector<HTMLInputElement>('input[data-chapter-search]')?.focus({ preventScroll: true })
  }
  /** 分页列表不能推算最后一章序号；沿现有接口按序号倒序读取一条。 */
  const create = ({ id, raw_text }: ChapterRead, enter: boolean, continued: boolean) => {
    flushSync(() => setCreating(false))
    if (newDraft) closeEditor()
    void refresh()
    if (enter || continued) {
      navigate(!continued && raw_text?.trim()
        ? chapterLocation(projectId) + '&canvases=' + encodeURIComponent(id)
        : `${chapterLocation(projectId)}&edit=${id}`)
    }
  }
  const changePage = (nextPage: number, nextQuery = query) => {
    saveChapterBrowse(projectId, '', { page: nextPage, query: nextQuery, top: 0 })
    setPage(nextPage); setQuery(nextQuery)
  }
  // 章节列表同样含有原文预览。读取权失效时一起撤下，重开时从服务端重新读取。
  if (readDenied) return <Alert type="warning" message={uiText("当前无法读取本章，恢复权限后请重新打开。")}
    action={<Button onClick={() => window.location.reload()}>{uiText("重试")}</Button>} />
  return <div ref={root} className="project-chapter-list">
    <ProjectContentToolbar>
      <div className="project-content-toolbar-leading">
        <h1 className="app-page-title">{uiText("章节")}</h1>
        <span className="project-toolbar-count">{loading || error || !totalKnown ? uiText("数量未确认") : uiText("共 {{total}} 章", { total })}</span>
        <Input.Search data-chapter-search aria-label={uiText("搜索章节")} placeholder={uiText("搜索章节标题或摘要")} allowClear value={query}
          onChange={event => changePage(1, event.target.value)} />
      </div>
      <Button type="primary" icon={<PlusOutlined />} onClick={event => { trigger.current = event.currentTarget; setCreating(true) }}>{uiText("新建章节")}</Button>
    </ProjectContentToolbar>
    <div className="project-production-surface">
      {showOffPageChapter && <Alert type="info" message={uiText("返回章节：{{title}}", { title: showOffPageChapter.title })} action={<Space wrap>
        <Button onClick={() => openEditor(showOffPageChapter.id)}>{uiText("编辑章节")}</Button>
        <span>{showOffPageChapter.count === undefined ? '—' : uiText("{{count}} 张画布", { count: showOffPageChapter.count })}</span>
        <Button aria-label={uiText("画布")} data-chapter-canvas={showOffPageChapter.id} onClick={() => openCanvases(showOffPageChapter.id)}>{uiText("画布")}</Button>
      </Space>} />}
      {error ? <Alert type="error" showIcon message={error} action={<Button onClick={() => void refresh()}>{uiText("重试")}</Button>} />
        : <Table rowKey="id" className="chapter-table" dataSource={chapters} loading={loading}
          pagination={{ current: page, pageSize: 10, total, showSizeChanger: false, onChange: next => changePage(next) }}
          locale={{ emptyText: <Empty description={query ? uiText("没有匹配的章节") : uiText("添加第一章，开始创作")} /> }} columns={[
            { title: uiText("章节名称"), key: 'title', width: '38%', render: (_, chapter) => {
              return <div className="chapter-list-production">
                <Button type="link" className="chapter-title-link" aria-label={uiText("{{index}}. {{title}} · 编辑章节", { index: chapter.index, title: chapter.title })} onClick={() => openEditor(chapter.id)}>{chapter.index}. {chapter.title}</Button>
                {chapter.summary?.trim() && <p className="chapter-list-summary"><strong>{chapter.summaryFromOutline ? uiText("大纲概述") : uiText("历史摘要")}</strong> {chapter.summary}</p>}
              </div>
            } },
            { title: uiText("原文预览"), key: 'preview', responsive: ['lg'], render: (_, chapter) => <p className="chapter-table-preview">{chapter.rawText || uiText("未填写原文")}</p> },
            { title: uiText("原文字数"), key: 'words', width: 100, responsive: ['md'], render: (_, chapter) => chapter.rawText?.length ?? 0 },
            { title: uiText("画布数"), key: 'count', width: 120, render: (_, chapter) => <>
              {chapter.canvasCount === undefined ? '—' : uiText("{{count}} 张画布", { count: chapter.canvasCount })}
              {!!chapter.undeliveredCount && <div>{uiText("{{count}} 套尚未交付", { count: chapter.undeliveredCount })}</div>}
            </> },
            { title: uiText("操作"), key: 'actions', width: 100, render: (_, chapter) => (
              <Button aria-label={uiText("画布")} type="link" data-chapter-canvas={chapter.id}
                onClick={() => openCanvases(chapter.id)}>{uiText("画布")}</Button>
            ) },
          ]} />}
    </div>
    {canvasChapterId && unavailable === canvasChapterId && !canvasChapter && <Alert type="warning"
      message={uiText("章节不存在或不属于当前项目")}
      action={<Button onClick={() => setParams({ tab: 'chapters' }, { replace: true })}>{uiText("返回章节列表")}</Button>} />}
    {canvasChapter && !editingId && <ChapterCanvasDrawer key={canvasChapter.id} projectId={projectId} chapter={canvasChapter}
      onDeleted={() => void refresh()}
      onClose={() => {
        void refresh()
        if (state?.scriptReturn) setParams({ tab: 'chapters', edit: canvasChapter.id, panel: 'script' },
          { replace: true, state: { scriptPosition: state.scriptReturn } })
        else setParams({ tab: 'chapters' }, { replace: true, state: { chapterReturn: canvasChapter.id } })
      }} />}
    {editingId && <ChapterRawTextEditorDrawer key={editingId} sourceTask={sourceTask} open chapterId={editingId} projectId={projectId} onClose={closeEditor}
      onReadDenied={denyRead} onReviewCanvases={position => {
        if (state?.canvasReturn) closeEditor()
        else setParams({ tab: 'chapters', canvases: editingId }, { state: { scriptReturn: position } })
      }}
      onSaved={({ rawText }) => {
        void refresh()
        if (rawText?.trim() && canvasChapter?.id === editingId) {
          setOtherChapter({ ...canvasChapter, rawText })
          setParams({ tab: 'chapters', canvases: editingId }, { replace: true })
        }
      }} />}
    {newDraft && !editingId && <ChapterRawTextEditorDrawer key={newDraft} sourceTask={sourceTask} newDraft={newDraft} open projectId={projectId} onClose={closeEditor} onCreate={create} />}
    {creating && !newDraft && !editingId && <ChapterRawTextEditorDrawer open projectId={projectId} onClose={() => setCreating(false)} onCreate={create} />}
  </div>
}
