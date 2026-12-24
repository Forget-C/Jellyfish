import { useUiText } from '../../../uiText'
import { buildFileDownloadUrl } from '../assets/utils'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Button, Checkbox, Dropdown, Empty, Input,
  Modal, Popconfirm, Select, Spin, Tag, message,
} from 'antd'
import type { MenuProps } from 'antd'
import {
  ArrowRightOutlined, BookOutlined, DeleteOutlined, FileTextOutlined, MoreOutlined,
  PlusOutlined, SearchOutlined, VideoCameraOutlined,
} from '@ant-design/icons'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PageToolbar, WorkspaceLayout, WorkspaceScrollPanel } from '../../../components/layout/PageLayout'
import { StudioProjectsService } from '../../../services/generated'
import { useIdentityStore } from '../../../store/useCurrentUser'
import { removeWorkDraft, workDraftKeys, workDraftPrefix } from '../../../store/workDraft'
import type { CurrentUser, ProjectRead } from '../../../services/generated'
import { apiErrorMessage } from '../../../services/apiErrorMessage'
import { projectStyleLabel } from './ProjectVisualStyleAndStyleFields'
import { ProjectCover } from './ProjectCover'
import { ProjectCreateDrawer } from './ProjectCreateDrawer'
import { useCardPageSize } from '../../../components/layout/useCardPageSize'
import { CardListPagination } from '../../../components/layout/CardListPagination'
import { useProjectStyleOptions } from './useProjectStyleOptions'

import './project-lobby.css'

const filters = { all: '全部项目', edit_raw: '待补原文', canvas: '已有画布', draft: '有创建中方案', pending: '有待处理任务' }
type FilterTab = keyof typeof filters
type SortKey = 'updatedAt' | 'name' | 'chapters'
const projectOrder = { updatedAt: 'updated_at', name: 'name', chapters: 'chapter_count' } as const
const desktopToolbar = '(min-width: 1024px)'
type ProjectView = Pick<ProjectRead, 'id' | 'name' | 'cover_file_id' | 'facts' | 'draft_instance_id'> & {
  style?: string
  updatedAt: string
}
const sortOptions: { key: SortKey; label: string }[] = [
  { key: 'updatedAt', label: '最近更新' },
  { key: 'name', label: '名称' },
  { key: 'chapters', label: '章节数量' },
]
const toUIProject = (p: ProjectRead): ProjectView => {
  const stats = (p.stats ?? {}) as Record<string, unknown>
  const updatedAt =
    (typeof stats.updated_at === 'string' && stats.updated_at) ||
    (typeof stats.updatedAt === 'string' && stats.updatedAt) ||
    ''

  return {
    id: p.id,
    draft_instance_id: p.draft_instance_id,
    name: p.name,
    facts: p.facts,
    cover_file_id: p.cover_file_id,
    style: p.style?.trim() || undefined,
    updatedAt,
  }
}

// 仅在本人明确删除成功后清理关闭标记。独立手写输入不随项目列表变化清除。
function clearClosedMarkers(project: ProjectView, owner: CurrentUser | null) {
  if (!owner || owner !== useIdentityStore.getState().user) return
  try {
    const prefix = workDraftPrefix('chapter', owner, project.id, project.draft_instance_id)
    for (const key of workDraftKeys(prefix + 'closed:')) removeWorkDraft(key)
  } catch { /* 存储不可用不改变服务器已确认的删除结果。 */ }
}

function ProjectLobby() {
  const uiText = useUiText()
  const navigate = useNavigate()
  const [wideToolbar, setWideToolbar] = useState(() => window.matchMedia(desktopToolbar).matches)
  useEffect(() => {
    const media = window.matchMedia(desktopToolbar)
    const update = () => setWideToolbar(media.matches)
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [])
  const [projects, setProjects] = useState<ProjectView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const loadRevision = useRef(0)
  const [query, setQuery] = useSearchParams()
  const queryRef = useRef(query)
  queryRef.current = query
  const { pathname } = useLocation()
  const [total, setTotal] = useState(0)
  const [reload, setReload] = useState(0)
  const { panel, measureGrid, measureCard, pageSize } = useCardPageSize()
  const search = query.get('q') ?? ''
  const keyword = search.trim()
  const requested = query.get('stage') as FilterTab
  const filterTab = Object.prototype.hasOwnProperty.call(filters, requested) ? requested : 'all'
  const order = query.get('sort')
  const sortKey: SortKey = order === 'name' || order === 'chapters' ? order : 'updatedAt'
  const sortOrder = query.get('direction') === 'asc' ? 'asc' : 'desc'
  const offset = Number(query.get('offset'))
  const page = pageSize && Number.isSafeInteger(offset) && offset > 0
    ? Math.floor(offset / pageSize) + 1 : 1
  const [deleteTarget, setDeleteTarget] = useState<ProjectView | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const deletePending = useRef(false)
  const deleteTrigger = useRef<HTMLElement | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const [multiSelectMode, setMultiSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false)
  const styleOptions = useProjectStyleOptions()

  const useMock = import.meta.env.VITE_USE_MOCK === 'true'

  const changeQuery = (key: string, value: string) => {
    setSelectedIds([])
    setQuery(previous => {
      const next = new URLSearchParams(previous)
      if (value) next.set(key, value)
      else next.delete(key)
      next.delete('offset')
      return next
    }, { replace: true })
  }

  const setPage = useCallback((nextPage: number) => {
    const next = new URLSearchParams(queryRef.current)
    if (nextPage > 1) next.set('offset', String((nextPage - 1) * pageSize))
    else next.delete('offset')
    navigate({ pathname, search: next.toString() }, { replace: true })
  }, [navigate, pageSize, pathname])

  const load = useCallback(async () => {
    if (!pageSize) return
    const revision = ++loadRevision.current
    setLoading(true)
    setLoadError(false)
    try {
      const res = await StudioProjectsService.listProjectsApiV1StudioProjectsGet({
        q: keyword || undefined,
        stage: filterTab === 'all' ? undefined : filterTab,
        page,
        pageSize,
        order: projectOrder[sortKey],
        isDesc: sortOrder === 'desc',
      })
      if (revision !== loadRevision.current) return
      if (!res.data?.items) throw new Error(uiText("项目列表不可用"))
      const count = res.data.pagination.total
      const lastPage = Math.max(1, Math.ceil(count / pageSize))
      if (page > lastPage) {
        setPage(lastPage)
        return
      }
      const visible = new Set(res.data.items.map(project => project.id))
      setProjects(res.data.items.map(toUIProject))
      setSelectedIds(previous => previous.filter(id => visible.has(id)))
      setTotal(count)
      setLoading(false)
    } catch {
      if (revision === loadRevision.current) {
        setLoadError(true)
        setLoading(false)
      }
    }
  }, [uiText, filterTab, keyword, page, pageSize, setPage, sortKey, sortOrder])

  useEffect(() => {
    void load()
    return () => { loadRevision.current += 1 }
  }, [load, reload])

  // Store the new page's first position so a later resize starts from this page.
  useEffect(() => {
    if (!pageSize || !Number.isSafeInteger(offset) || offset < 0) return
    const first = (page - 1) * pageSize
    if (first !== offset) setPage(page)
  }, [offset, page, pageSize, setPage])

  const changePage = (nextPage: number) => {
    setSelectedIds([])
    panel.current?.scrollTo(0, 0)
    setPage(nextPage)
  }

  const handleToggleSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id)
    )
  }

  const handleBatchDelete = async () => {
    if (!selectedIds.length || batchDeleting || loading || loadError) return
    const owner = useIdentityStore.getState().user
    setBatchDeleting(true)
    try {
      const results = await Promise.allSettled(selectedIds.map(projectId =>
        StudioProjectsService.deleteProjectApiV1StudioProjectsProjectIdDelete({ projectId }),
      ))
      const deleted = new Set(selectedIds.filter((_, index) => results[index].status === 'fulfilled'))
      for (const project of projects) if (deleted.has(project.id)) clearClosedMarkers(project, owner)
      if (deleted.size) setReload(previous => previous + 1)
      setSelectedIds(previous => previous.filter(id => !deleted.has(id)))
      if (deleted.size === selectedIds.length) message.success(uiText("已批量删除选中项目"))
      else message.error(deleted.size ? uiText("已删除 {{size}} 个项目，其余项目删除失败", { size: deleted.size }) : uiText("批量删除失败"))
    } finally {
      setBatchDeleting(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget || deletePending.current) return
    const owner = useIdentityStore.getState().user
    deletePending.current = true
    setDeleting(true)
    setDeleteError('')
    try {
      await StudioProjectsService.deleteProjectApiV1StudioProjectsProjectIdDelete({ projectId: deleteTarget.id })
      setReload(previous => previous + 1)
      clearClosedMarkers(deleteTarget, owner)
      setDeleteTarget(null)
      message.success(uiText("已删除"))
    } catch (cause) {
      setDeleteError(apiErrorMessage(cause))
    } finally {
      deletePending.current = false
      setDeleting(false)
    }
  }

  const optionsMenu: MenuProps = {
    selectable: true,
    multiple: true,
    selectedKeys: [sortKey, sortOrder],
    items: [
      { key: 'sorting', type: 'group', label: uiText("排序"), children: sortOptions.map(option => ({
        ...option, label: uiText(option.label), onClick: () => changeQuery('sort', option.key),
      })) },
      { key: 'direction', type: 'group', label: uiText("排序方向"), children: [
        { key: 'asc', label: uiText("升序"), onClick: () => changeQuery('direction', 'asc') },
        { key: 'desc', label: uiText("降序"), onClick: () => changeQuery('direction', 'desc') },
      ] },
      { type: 'divider' },
      { key: 'batch', label: uiText("批量管理"), disabled: multiSelectMode, onClick: () => setMultiSelectMode(true) },
    ],
  }

  const controls = (
    <div key="controls" className="project-lobby-controls">
      <Input
        aria-label={uiText("搜索项目")}
        placeholder={uiText("搜索项目名称或描述")}
        prefix={<SearchOutlined />}
        allowClear
        value={search}
        onChange={event => changeQuery('q', event.target.value)}
      />
      <Select
        aria-label={uiText("项目筛选")}
        classNames={{ popup: { root: "project-lobby-options" } }}
        virtual={false}
        value={filterTab}
        options={Object.entries(filters).map(([value, label]) => ({ value, label: uiText(label) }))}
        onChange={value => changeQuery('stage', value === 'all' ? '' : value)}
      />
      <Dropdown menu={optionsMenu} classNames={{ root: "project-lobby-options" }} trigger={['click']} autoFocus>
        <Button icon={<MoreOutlined />}>{uiText("排序与批量")}</Button>
      </Dropdown>
    </div>
  )
  const createProject = (
    <Button key="create" ref={createButton} className="project-lobby-create" type="primary" icon={<PlusOutlined />} onClick={() => setCreateDrawerOpen(true)}>{uiText("新建项目")}</Button>
  )

  return (
    <WorkspaceLayout className="project-lobby">
      <PageToolbar>
        <div className="project-lobby-heading">
          <h1 className="app-page-title">{uiText("项目")}</h1>
          <span className="project-lobby-count" role="status">
            {!loading && !loadError && (keyword || filterTab !== 'all' ? uiText("匹配 {{total}} 个项目", { total }) : uiText("共 {{total}} 个项目", { total }))}
          </span>
          {useMock && <span className="project-lobby-count">{uiText("模拟环境")}</span>}
        </div>
        {wideToolbar ? [controls, createProject] : [createProject, controls]}
      </PageToolbar>
      {multiSelectMode && (
        <div className="project-lobby-batch">
          <span aria-live="polite">{uiText("已选 {{count}} 个项目", { count: selectedIds.length })}</span>
          <Popconfirm
            title={uiText("批量删除项目")}
            description={uiText("确定删除选中的所有项目？该操作不可恢复。")}
            onConfirm={handleBatchDelete}
            okText={uiText("删除")}
            cancelText={uiText("取消")}
            okButtonProps={{ danger: true }}
            disabled={loading || loadError || !selectedIds.length || batchDeleting}
          >
            <Button danger disabled={loading || loadError || !selectedIds.length} loading={batchDeleting}>{uiText("删除选中")}</Button>
          </Popconfirm>
          <Button disabled={batchDeleting} onClick={() => { setMultiSelectMode(false); setSelectedIds([]) }}>{uiText("退出批量管理")}</Button>
        </div>
      )}
      <div className="app-card-list-content">
        <div ref={measureGrid} className="app-card-list-grid app-card-list-measure" aria-hidden="true">
          <div ref={measureCard}>
            <div className="project-lobby-cover" />
            <div className="project-lobby-card-body" />
          </div>
        </div>
        <WorkspaceScrollPanel ref={panel} className="project-lobby-scroll">
          {loadError && <Alert showIcon type="error" message={uiText("无法读取项目列表")} action={<Button onClick={() => void load()}>{uiText("重试")}</Button>} />}
          {loading ? <Spin /> : !loadError && (
            <>
              {!projects.length && (
                <Empty description={keyword || filterTab !== 'all' ? uiText("没有匹配的项目") : uiText("暂无项目，点击「新建项目」开始")} />
              )}
              <div className="app-card-list-grid project-lobby-grid">
                {projects.map(project => {
                  const { facts } = project
                  const styleLabel = project.style && projectStyleLabel(project.style)
                  return (
                    <article className="project-lobby-card" key={project.id}>
                      <ProjectCover projectId={project.id} demo={useMock} source={buildFileDownloadUrl(project.cover_file_id)} />
                      <div className="project-lobby-card-body">
                        <h2 className="project-lobby-card-title" title={project.name}>
                          {multiSelectMode ? <span className="project-lobby-truncate">{project.name}</span> : (
                            <Link className="project-lobby-identity" to={`/projects/${encodeURIComponent(project.id)}`}>
                              <span>{project.name}</span><ArrowRightOutlined aria-hidden />
                            </Link>
                          )}
                        </h2>
                        <div className="project-lobby-card-row">
                          <span className="project-lobby-style" title={styleLabel}>{styleLabel ?? uiText("未设置类型")}</span>
                          {project.updatedAt && (
                            <span className="project-lobby-meta project-lobby-truncate" title={uiText("更新于 {{updatedAt}}", { updatedAt: project.updatedAt })}>
                              {uiText("更新于")} {project.updatedAt}
                            </span>
                          )}
                        </div>
                        <div className="project-lobby-card-row">
                          <FileTextOutlined aria-hidden />
                          <span className="project-lobby-truncate">{facts
                            ? uiText("{{drafts}} 创建中 · {{pending}} 待办", facts) : uiText("统计暂不可用")}</span>
                          {facts?.missing_source && <Tag bordered={false} className="project-lobby-status">{uiText("待补原文")}</Tag>}
                        </div>
                        <div className="project-lobby-card-row project-lobby-counts">
                          {facts && <>
                            <span className="project-lobby-count-item">
                              <VideoCameraOutlined aria-hidden />
                              <span className="project-lobby-truncate">{uiText("{{count}} 张画布", { count: facts.canvases })}</span>
                            </span>
                            <span className="project-lobby-count-item">
                              <BookOutlined aria-hidden />
                              <span className="project-lobby-truncate">{uiText("共 {{count}} 章", { count: facts.chapters })}</span>
                            </span>
                          </>}
                        </div>
                      </div>
                      <div className="project-lobby-card-control">
                        {multiSelectMode ? (
                          <Checkbox
                            aria-label={uiText("选择 {{name}}", { name: project.name })}
                            checked={selectedIds.includes(project.id)}
                            disabled={batchDeleting}
                            onChange={event => handleToggleSelect(project.id, event.target.checked)}
                          />
                        ) : (
                          <Button
                            type="text"
                            aria-label={uiText("删除 {{name}}", { name: project.name })}
                            icon={<DeleteOutlined />}
                            onClick={event => {
                              deleteTrigger.current = event.currentTarget
                              setDeleteError('')
                              setDeleteTarget(project)
                            }}
                          />
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </>
          )}
        </WorkspaceScrollPanel>
      </div>
      <CardListPagination label={uiText("项目列表分页")} page={page} pageSize={pageSize} total={loadError ? 0 : total}
        compact={!wideToolbar} disabled={loading || batchDeleting || deleting} onChange={changePage} />
      <Modal
        title={uiText("删除项目")}
        open={Boolean(deleteTarget)}
        onOk={() => void handleDelete()}
        onCancel={() => { if (!deletePending.current) setDeleteTarget(null) }}
        afterClose={() => {
          const target = deleteTrigger.current
          const focusTarget = target?.isConnected ? target : createButton.current
          focusTarget?.focus()
        }}
        focusTriggerAfterClose={false}
        confirmLoading={deleting}
        cancelButtonProps={{ disabled: deleting, autoFocus: true }}
        okButtonProps={{ danger: true }}
        okText={uiText("删除")}
        cancelText={uiText("取消")}
        keyboard={!deleting}
        maskClosable={false}
        closable={!deleting}
        destroyOnHidden
      >
        <p>{uiText("确定删除「{{name}}」？此操作不可恢复。", { name: deleteTarget?.name })}</p>
        {deleteError && <Alert type="error" showIcon message={deleteError} />}
      </Modal>

      {createDrawerOpen && <ProjectCreateDrawer styleOptions={styleOptions} onClose={() => setCreateDrawerOpen(false)} />}
    </WorkspaceLayout>
  )
}

export default ProjectLobby
