import { useUiText } from '../../../../uiText'
import { usePageTitle } from '../../../../layouts/pageTitle'
import { useEffect, useRef, type FC } from 'react'
import { Card, Button, Space, Dropdown, Empty } from 'antd'
import type { MenuProps } from 'antd'
import {
  EllipsisOutlined,
  ArrowLeftOutlined,
} from '@ant-design/icons'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { DEFAULT_TAB, projectTabLabel, projectTabLocation, projectResourceKinds, resolveProjectTab, type TabKey } from './constants'
import { DashboardTab } from './tabs/DashboardTab'
import { ChaptersTab } from './tabs/ChaptersTab'
import { StoryTab } from './tabs/StoryTab'
import { ProjectResourcesTab, type ProjectResourcePageResult } from './tabs/ProjectResourcesTab'
import { FilesTab } from './tabs/FilesTab'
import { SettingsTab } from './tabs/SettingsTab'
import { useProject, useChapters } from './hooks/useProjectData'
import { WorkspaceLayout, WorkspaceScrollPanel } from '../../../../components'
import { ContinueWork } from './ContinueWork'
import { ProjectToolbarProvider } from './ProjectContentToolbar'
import './project-production.css'

const TAB_PARAM = 'tab'
const ProjectWorkbench: FC = () => {
  const uiText = useUiText()
  const { projectId } = useParams<{ projectId: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabFromUrl = searchParams.get(TAB_PARAM)
  const activeTab = resolveProjectTab(tabFromUrl)
  const resourceKind = projectResourceKinds[activeTab as keyof typeof projectResourceKinds]
  const resourceResults = useRef(new Map<string, ProjectResourcePageResult>())

  const { project, loading: projectLoading, saving, saveProject } = useProject(projectId)
  usePageTitle(project?.id === projectId ? project?.name : undefined)
  const chapterData = useChapters(project?.id === projectId ? projectId : undefined)

  // 保留旧的默认分区地址，同时以 URL 为选中状态的唯一来源。
  useEffect(() => {
    if (tabFromUrl !== activeTab) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set(TAB_PARAM, DEFAULT_TAB)
          return next
        },
        { replace: true }
      )
    }
  }, [activeTab, tabFromUrl, setSearchParams])

  const setTabInUrl = (tab: TabKey) => {
    if (projectId) navigate(projectTabLocation(projectId, tab))
  }

  const moreMenuItems: MenuProps['items'] = [
    { key: 'newActor', label: uiText("关联演员"), onClick: () => setTabInUrl('actors') },
    { key: 'newRole', label: uiText("新建制作角色"), onClick: () => setTabInUrl('roles') },
    { key: 'upload', label: uiText("上传素材"), onClick: () => navigate('/assets') },
    { key: 'newScene', label: uiText("新建场景"), onClick: () => setTabInUrl('scenes') },
    { key: 'newProp', label: uiText("新建道具"), onClick: () => setTabInUrl('props') },
    { key: 'newCostume', label: uiText("新建服装"), onClick: () => setTabInUrl('costumes') },
  ]

  if (projectLoading) return <Card loading />
  if (!project || project.id !== projectId) {
    return (
      <Card>
        <Empty description={uiText("项目不存在")} />
        <Link to="/projects">
          <Button type="link" icon={<ArrowLeftOutlined />}>
            {uiText("返回项目列表")}
          </Button>
        </Link>
      </Card>
    )
  }

  return (
    <WorkspaceLayout style={activeTab === 'files' ? { position: 'relative' } : undefined}>
      <ProjectToolbarProvider title={uiText(projectTabLabel(activeTab) ?? '')} resume={
        projectId && !chapterData.loading && <ContinueWork key={projectId} projectId={projectId}
          hasChapters={!!chapterData.error || chapterData.total > 0 || !!chapterData.chapters.length} />
      } actions={
        <Space size="small" wrap className="app-page-actions">
          <Dropdown menu={{ items: moreMenuItems }} placement="bottomRight">
            <Button icon={<EllipsisOutlined />}>{uiText("更多")}</Button>
          </Dropdown>
        </Space>
      }>

        <WorkspaceScrollPanel
          className="app-page-content project-workbench-content animate-fadeIn"
          style={{ animation: 'fadeIn 0.25s ease-out' }}
        >
          {activeTab === 'dashboard' && projectId && <DashboardTab key={projectId} projectId={projectId}
            project={project?.id === projectId ? project : null} projectLoading={projectLoading || project?.id !== projectId}
            chapterData={chapterData} />}

          {activeTab === 'chapters' && <ChaptersTab />}
          {activeTab === 'story' && projectId && <StoryTab key={projectId} projectId={projectId} />}

          {resourceKind && projectId && <ProjectResourcesTab projectName={project?.id === projectId ? project.name : undefined} key={`${projectId}:${resourceKind}`} projectId={projectId}
            kind={resourceKind} resultCache={resourceResults.current} />}
          {activeTab === 'files' && <FilesTab />}
          {activeTab === 'settings' && project && project.id === projectId && (
            <SettingsTab key={project.id} project={project} saving={saving} onSave={saveProject} />
          )}
        </WorkspaceScrollPanel>
      </ProjectToolbarProvider>
    </WorkspaceLayout>
  )
}

export default ProjectWorkbench
