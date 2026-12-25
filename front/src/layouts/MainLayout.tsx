import { useEffect, useRef, useState } from 'react'
import { Alert, Avatar, Button, ConfigProvider, Dropdown } from 'antd'
import { CheckOutlined, UserOutlined } from '@ant-design/icons'
import { Link, Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import brandLogo from '../../logo.svg'
import { useUiText } from '../uiText'
import { PageAccessUnavailable, ProjectReadOnly, usePageAccess } from '../store/usePageAccess'
import { useCurrentUser, useIdentityStore } from '../store/useCurrentUser'
import { appearances, useAppStore } from '../store/useAppStore'
import { TaskCenter } from '../pages/aiStudio/components/TaskCenter'
import { TaskRuntimeProvider } from '../pages/aiStudio/components/TaskRuntimeProvider'
import { ProjectNavigation } from '../pages/aiStudio/project/ProjectWorkbench/ProjectNavigation'
import { useLastManagementPage } from './useLastManagementPage'
import { AppearancePreview } from './AppearancePreview'
import { activeMainNavigation, mainNavigation } from './navigation'
import { useNavigationTitles } from './pageTitle'
import './shell.css'

const ordinaryPageTheme = {
  token: {
    colorPrimary: '#245FC5', colorPrimaryBg: '#E4EDFB', colorBgLayout: '#F7F8FB',
    colorText: '#263244', colorTextSecondary: '#536174',
  },
}

/** 普通路由的导航与主题在独立画布之外应用。 */
function OrdinaryLayout() {
  const identity = useCurrentUser()
  const { t, i18n } = useTranslation('layout')
  const { pathname, search } = useLocation()
  const projectId = useMatches().find(match => match.id === 'project-navigation')?.params.projectId
  const navigate = useNavigate()
  const language = i18n.resolvedLanguage ?? 'zh-CN'
  const appearance = useAppStore(state => state.appearance)
  const setAppearance = useAppStore(state => state.setAppearance)
  const accountButton = useRef<HTMLButtonElement>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  useEffect(() => {
    if (!accountOpen) return
    const restoreOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAccountOpen(false)
      requestAnimationFrame(() => accountButton.current?.focus())
    }
    window.addEventListener('keydown', restoreOnEscape, true)
    return () => window.removeEventListener('keydown', restoreOnEscape, true)
  }, [accountOpen])
  const titles = useNavigationTitles()
  const projectIndex = !!projectId && pathname.split('/').filter(Boolean).length === 2
  const activeNavigation = activeMainNavigation(pathname)
  const lastManagementPage = useLastManagementPage(pathname)
  const [lastProjectQuery, setLastProjectQuery] = useState('')
  const queryKey = identity.user && 'jellyfish_project_list_query:' + JSON.stringify([identity.user.tenant_id, identity.user.user_id])
  useEffect(() => {
    if (!queryKey) return
    try {
      if (pathname === '/projects') {
        setLastProjectQuery(search)
        sessionStorage.setItem(queryKey, search)
      } else setLastProjectQuery(sessionStorage.getItem(queryKey) ?? '')
    } catch {
      // 当前会话仍可使用内存中的查询条件。
    }
  }, [pathname, search, queryKey])
  const projectsLink = projectId ? { pathname: '/projects', search: lastProjectQuery } : '/projects'
  const routeContent = <main className="app-route-viewport" id="main-content">
    <Outlet />
  </main>

  return <ConfigProvider theme={ordinaryPageTheme}>
    <div className="app-shell" data-appearance={appearance}>
      <header className="app-topbar">
        <Link to="/" className="app-brand" aria-label={t('brandHome')}><img src={brandLogo} alt="" /><span>Jellyfish</span></Link>
        <nav aria-label={t('primaryNavigation')} className="app-primary-navigation">
          {mainNavigation.map(item => <Link key={item.key} to={item.key === 'management' ? lastManagementPage : item.key === 'projects' ? projectsLink : item.to} className="app-nav-link" aria-current={activeNavigation === item.key ? 'page' : undefined}>{t(`menu.${item.key}`)}</Link>)}
        </nav>
        <div className="app-global-actions">
          <TaskCenter />
          <Dropdown classNames={{ root: "app-context-menu" }} trigger={['click']} placement="bottomRight" autoFocus open={accountOpen} onOpenChange={setAccountOpen} menu={{ selectable: true, selectedKeys: [language, appearance], onClick: () => setAccountOpen(false), items: [
            { key: 'user', label: identity.failed ? `${identity.label} · ${t('settings:retry')}` : identity.label, disabled: !identity.failed, onClick: identity.retry },
            { key: 'settings', label: t('user.profile'), onClick: () => navigate('/settings') },
            { type: 'divider' },
            { type: 'group', key: 'appearance', label: t('appearance.label'), children: appearances.map(value => ({
              key: value,
              role: 'menuitemradio',
              'aria-checked': value === appearance,
              label: <span className="app-appearance-menu-option">
                <AppearancePreview appearance={value} />
                {appearance === value && <CheckOutlined aria-hidden />}
              </span>,
              onClick: () => {
                setAppearance(value)
                // 等菜单关闭后再交还焦点，避免同一次 Enter 重新打开菜单。
                requestAnimationFrame(() => accountButton.current?.focus())
              },
            })) },
            { type: 'divider' },
            { type: 'group', key: 'language', label: t('languageMenu'), children: [
              { key: 'zh-CN', label: t('lang.zh'), onClick: () => void i18n.changeLanguage('zh-CN') },
              { key: 'en-US', label: t('lang.en'), onClick: () => void i18n.changeLanguage('en-US') },
            ] },
          ] }}><Button ref={accountButton} type="text" className="app-account" aria-label={t('accountMenu')} aria-haspopup="menu" aria-expanded={accountOpen}><Avatar size={28} icon={<UserOutlined />} /></Button></Dropdown>
        </div>
      </header>
      {projectId ? <div className="app-project-frame">
        <ProjectNavigation key={projectId} projectId={projectId} projectName={projectIndex ? titles.page : titles.project} />
        {routeContent}
      </div> : routeContent}
    </div>
  </ConfigProvider>
}

/** 独立画布没有账户菜单，身份异常时单独提供重试。 */
function StandaloneCanvas() {
  const { t } = useTranslation('settings')
  const { label, failed, retry } = useCurrentUser()
  return <>
    <Outlet />
    {failed && <Alert className="app-identity-warning" type="warning" title={label}
      action={<Button size="small" onClick={retry}>{t('retry')}</Button>} />}
  </>
}

/** 路由切换时保留同一个任务运行时，包括进出独立画布。 */
export default function MainLayout() {
  const { pathname } = useLocation()
  const uiText = useUiText()
  const matches = useMatches()
  const standaloneCanvas = /^(?:\/projects\/[^/]+\/chapters\/[^/]+)?\/canvases\/[^/]+\/?$/.test(pathname) || /^\/projects\/[^/]+\/chapters\/[^/]+\/sequences\/[^/]+(?:\/canvas-workbench)?\/?$/.test(pathname)
  const page = usePageAccess(matches[matches.length - 1]?.params.projectId, standaloneCanvas)
  const status = useIdentityStore(state => state.status)
  if (status === 'changed' || status === 'invalid') return <Alert type="warning"
    message={status === 'changed' ? uiText("当前身份已改变，请重新进入工作区。") : uiText("当前身份已失效。")}
    action={<Button onClick={() => window.location.replace('/')}>{uiText("重新进入工作区")}</Button>} />
  if (page.hidden) return <Alert type="warning" message={uiText("当前项目不可访问，已保留本机稿。")}
    action={<><Button onClick={page.retry}>{uiText("重试")}</Button> <Link to="/projects">{uiText("返回项目列表")}</Link></>} />
  return <ProjectReadOnly.Provider value={page.readOnly}>
    {page.unavailable && <Alert className="app-identity-warning" type="warning"
      message={uiText("暂时无法核实资格，本机输入已保留。")}
      action={<Button onClick={page.retry}>{uiText("重试")}</Button>} />}
    <PageAccessUnavailable.Provider value={page.unavailable}>
      <TaskRuntimeProvider>{standaloneCanvas ? <StandaloneCanvas /> : <OrdinaryLayout />}</TaskRuntimeProvider>
    </PageAccessUnavailable.Provider>
  </ProjectReadOnly.Provider>
}
