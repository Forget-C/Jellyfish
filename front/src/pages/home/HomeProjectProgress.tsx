import { uiText, useUiText } from '../../uiText'
import { useEffect, useState } from 'react'
import { ArrowRightOutlined, FolderOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { StudioProjectsService, type ProjectRead } from '../../services/generated'
import { HomeRecentFeedback } from './HomeRecentList'
import { HomePlaceholders } from './HomePlaceholders'

type ProjectRow = Pick<ProjectRead, 'id' | 'name' | 'facts'>
type ProjectActivity =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; rows: ProjectRow[] }

/** 最近三个项目共用服务端全量统计，避免按首页的章节分页推断项目进展。 */
async function readProjectActivity(): Promise<ProjectRow[]> {
  const response = await StudioProjectsService.listProjectsApiV1StudioProjectsGet({
    page: 1, pageSize: 3, order: 'updated_at', isDesc: true,
  })
  if (!response.data?.items) throw new Error(uiText("项目列表不可用"))
  return response.data.items.slice(0, 3)
}

export function HomeProjectProgress() {
  useUiText()
  const [activity, setActivity] = useState<ProjectActivity>({ status: 'loading' })
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    setActivity({ status: 'loading' })
    void readProjectActivity().then(
      rows => { if (active) setActivity({ status: 'ready', rows }) },
      () => { if (active) setActivity({ status: 'error' }) },
    )
    return () => { active = false }
  }, [retry])

  const rows = activity.status === 'ready' ? activity.rows : []
  return <section aria-labelledby="home-project-progress">
    <header className="home-section-heading">
      <h2 id="home-project-progress">{uiText("项目进展")}</h2>
    </header>
    <div className="home-activity-surface">
      <div className="home-activity-scroll">
        <div className="home-slot-frame">
          <ul className="home-activity-list">
            {rows.map(({ id, name, facts }) => <li className="home-project-row" key={id}>
              <span className="home-activity-icon" aria-hidden="true"><FolderOutlined /></span>
              <div className="home-activity-copy">
                <Link className="home-activity-title home-project-link" title={name} to={`/projects/${encodeURIComponent(id)}`}>{name}</Link>
                <div className="home-project-meta">
                  {facts ? <span className="home-project-chapter">
                    {uiText("{{chapters}} 章 · {{canvases}} 张画布 · {{drafts}} 创建中 · {{pending}} 待办", facts)}
                  </span> : <span className="home-feedback-error">{uiText("统计暂不可用")}</span>}
                </div>
              </div>
            </li>)}
            {activity.status === 'loading' && <HomePlaceholders kind="activity" />}
          </ul>
          {!rows.length && <HomeRecentFeedback status={activity.status} label={uiText("项目")} onRetry={() => setRetry(value => value + 1)} />}
        </div>
      </div>
      <div className="home-activity-footer">
        <Link className="home-text-action" to="/projects">{uiText("查看全部项目")}<ArrowRightOutlined aria-hidden="true" /></Link>
      </div>
    </div>
  </section>
}
