import { chapterCanvasLocation } from '../../../directing/chapterNavigation'
import { ChapterCanvasActions } from './ChapterCanvasActions'
import { CopyPlan } from './ShootingPlanList'
import { Alert, Button, Empty, Grid, Pagination, Space, Spin } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { ChapterCanvasRow } from './ChapterCanvasRow'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { StudioChaptersService, type PlanSummary, type PaginatedData_ChapterCanvasSummary_ } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { useUiText } from '../../../../../uiText'

/** 首次返回按画布身份定位，主动翻页后只按页码读取。 */
export function ChapterCanvasList({ discard, projectId, chapterId, q, onDeleted, draftIds, initialPage, onPage, plans, open, refresh, onRenamed }: {
  discard: (id: string, canvasId: string) => void
  plans: PlanSummary[]; open: (id: string) => void; refresh: number; onRenamed: () => void
  draftIds: string; initialPage?: number; onPage: (page: number) => void
  q: string; projectId: string; chapterId: string; onDeleted: () => void }) {
  const uiText = useUiText()
  const [params] = useSearchParams()
  const { state } = useLocation()
  const origin = { canvasListSearch: q, dashboard: params.get('tab') === 'dashboard', scriptReturn: state?.scriptReturn }
  const [query, setQuery] = useState<{ page: number; focus?: string }>({ page: initialPage ?? 1, focus: !initialPage && q === (params.get('canvasSearch') || '') ? params.get('focusCanvas') ?? undefined : undefined })
  const [loaded, setLoaded] = useState<{ query: typeof query; data: PaginatedData_ChapterCanvasSummary_ }>()
  const data = loaded?.query === query ? loaded.data : undefined
  const [error, setError] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const target = useRef<HTMLAnchorElement>(null)
  const wide = Grid.useBreakpoint().md
  const positioned = useRef<typeof query>()
  useEffect(() => {
    setError('')
    const request = StudioChaptersService.chapterCanvasList({ projectId, chapterId, q: q || undefined, ...query })
    void request.then(response => {
      if (!response.data) throw new Error(uiText("画布列表读取失败"))
      onPage(response.data.pagination.page)
      setLoaded({ query, data: response.data })
    }).catch(cause => { if (!request.isCancelled) setError(apiErrorMessage(cause)) })
    return () => request.cancel()
  }, [projectId, chapterId, q, query, uiText, draftIds, onPage, refresh])
  useEffect(() => {
    if (!data || positioned.current === query) return
    positioned.current = query
    if (target.current) target.current.focus()
    else list.current?.scrollTo(0, 0)
  }, [data, query])
  const { page, max_page: pages, total } = data?.pagination ?? { page: 1, max_page: 0, total: 0 }
  const paired = new Map(plans.flatMap(plan => plan.first_delivery ? [[plan.first_delivery.canvas_id, plan] as const] : []))
  const go = (next: number) => setQuery({ page: next })
  return <section className="chapter-existing-canvases" aria-label={uiText("已有画布")}>
    {data && <div className="chapter-canvas-heading"><strong>{uiText("已有画布")}</strong><span>{total}</span></div>}
    {error ? <Alert type="error" message={error} action={<Button onClick={() => setQuery({ ...query })}>{uiText("重试")}</Button>} />
      : !data ? <Spin /> : !total ? <Empty description={uiText("暂无画布")} />
        : <ul className="chapter-canvas-list" ref={list}>
          {data.items.map(item => {
            const plan = paired.get(item.id)
            const to = chapterCanvasLocation(projectId, chapterId, item.id)
            return <li key={item.id}>
              <ChapterCanvasRow name={item.name} origin={origin} cover={item.cover_file_id} linkRef={query.focus === item.id ? target : undefined}
                to={to}
                actions={<>
                  {plan && <Space direction="vertical" size={0} align="center">
                    <Link to={to} state={origin}>{uiText('打开画布')}</Link>
                    <Button type="link" size="small" onClick={() => open(plan.id)}>{uiText('拍摄设计')}</Button>
                    <CopyPlan key={plan.revision} chapterId={chapterId} plan={plan} open={open} />
                  </Space>}
                  <ChapterCanvasActions paired={plan ? () => discard(plan.id, item.id) : undefined} projectId={projectId} chapterId={chapterId} item={item}
                  onChanged={deleted => {
                    if (deleted) onDeleted()
                    else if (plan) onRenamed()
                    setQuery({ page, focus: deleted ? undefined : item.id })
                  }} /></>}
                detail={<><time dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleString()}</time>
                  {plan ? <span className="chapter-canvas-progress">{uiText('共 {{total}} 场 · 已完成分镜 {{done}} 场 · 已加入画布 {{added}} 场', {
                    total: plan.scene_count, done: plan.storyboard_scene_count ?? '—', added: plan.delivered_scene_count ?? '—',
                  })}</span> : typeof item.scene_count === 'number' && typeof item.storyboard_scene_count === 'number'
                    ? <span className="chapter-canvas-progress">{uiText('共 {{total}} 场 · 已完成分镜 {{done}} 场 · 已加入画布 {{done}} 场 · 依据原文', {
                      total: item.scene_count, done: item.storyboard_scene_count,
                    })}</span>
                  : item.scene_summary && ' · ' + item.scene_summary}</>} />
          </li>
          })}
        </ul>}
    <footer className="chapter-canvas-pages">
      {pages > 1 && (wide
        ? <Pagination size="small" current={page} total={total} pageSize={10} showSizeChanger={false} onChange={go} />
        : <><Button disabled={page === 1} onClick={() => go(page - 1)}>{uiText("上一页")}</Button>
          <span>{page} / {pages}</span>
          <Button disabled={page === pages} onClick={() => go(page + 1)}>{uiText("下一页")}</Button></>)}
    </footer>
  </section>
}
