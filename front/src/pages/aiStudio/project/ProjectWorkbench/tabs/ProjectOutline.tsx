import { Alert, Button, Empty, Input, InputNumber, Space, Modal, Pagination, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { useUiText } from '../../../../../uiText'
import { useNavigate } from 'react-router-dom'
import { chapterLocation } from '../../../directing/chapterNavigation'
import { useWorkspaceDraftStatus } from '../../../directing/WorkspaceDrafts'
import { StoryIdentityPicker } from './StoryIdentityPicker'
import { StudioChaptersService, type PaginatedData_OutlineMatch_ } from '../../../../../services/generated'
import { apiErrorMessage } from '../../../../../services/apiErrorMessage'
import { OutlineChanges, Evidence, type Sources } from './OutlineChanges'
import { useChapters } from '../hooks/useProjectData'

export function ProjectOutline({ projectId }: { projectId: string }) {
  const t = useUiText()
  const { transition } = useWorkspaceDraftStatus()
  const [open, setOpen] = useState(false)
  return <>
    <Button onClick={() => transition(() => setOpen(true))}>{t('项目大纲')}</Button>
    <Modal title={t('项目大纲')} open={open} width={720} footer={null} onCancel={() => setOpen(false)}>
      {open && <OutlineReader projectId={projectId} />}
    </Modal>
  </>
}

function OutlineReader({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [firstIndex, setFirstIndex] = useState<number>()
  const [lastIndex, setLastIndex] = useState<number>()
  const [identityId, setIdentityId] = useState('')
  const pageSize = 10
  const filters = { projectId, firstIndex, lastIndex, query, page, pageSize, setPage }
  return <>
    <Space wrap>
      <InputNumber aria-label={t('起始章')} placeholder={t('起始章')} value={firstIndex ?? null} min={1}
        precision={0} onChange={value => { setPage(1); setFirstIndex(value ?? undefined) }} />
      <InputNumber aria-label={t('结束章')} placeholder={t('结束章')} value={lastIndex ?? null} min={1}
        precision={0} onChange={value => { setPage(1); setLastIndex(value ?? undefined) }} />
      <Button onClick={() => { setPage(1); setIdentityId(''); setQuery(''); setFirstIndex(undefined); setLastIndex(undefined) }}>
        {t('清除筛选')}
      </Button>
    </Space>
    <StoryIdentityPicker current={{ project_id: projectId }} label={t('按项目身份筛选')}
      value={identityId} disabled={false} change={id => { setIdentityId(id); setPage(1) }} />
    <Input allowClear aria-label={t('搜索章节')} placeholder={t('搜索章节标题或摘要')}
      value={query} onChange={event => { setPage(1); setQuery(event.target.value) }} />
    {identityId ? <IdentityPlot key={JSON.stringify([projectId, identityId, firstIndex, lastIndex, query, page])}
      {...filters} identityId={identityId} /> : <ChapterList {...filters} />}
  </>
}

type Filters = {
  projectId: string; firstIndex?: number; lastIndex?: number; query: string
  page: number; pageSize: number; setPage: (page: number) => void
}

function ChapterList({ projectId, page, pageSize, query, firstIndex, lastIndex, setPage }: Filters) {
  const t = useUiText()
  const navigate = useNavigate()
  const { chapters, total, loading, error, refresh } = useChapters(projectId, { page, pageSize, query, firstIndex, lastIndex })
  return <>
    {error ? <Alert type="error" message={error} action={<Button onClick={refresh}>{t('重试')}</Button>} />
      : loading ? <Spin /> : !chapters.length ? <Empty /> : chapters.map(chapter =>
        <article className="project-outline-chapter" key={chapter.id}>
          <h3>{chapter.index}. {chapter.title}</h3>
          <Button size="small" onClick={() => navigate(chapterLocation(projectId) + '&edit=' + encodeURIComponent(chapter.id))}>
            {t('编辑章节')}
          </Button>
          {!chapter.summaryFromOutline && <p>{t(chapter.outlineNeedsReview ? '待更新' : '尚未生成')}</p>}
          {chapter.summary.trim() && <>
            <strong>{t(chapter.summaryFromOutline ? '大纲概述' : '历史摘要')}</strong>
            <p>{chapter.summary}</p>
          </>}
          {(chapter.summaryFromOutline || chapter.outlineNeedsReview) &&
            <OutlineChanges projectId={projectId} chapterId={chapter.id} onUnavailable={refresh} />}
          <small>{t('原文预览')} · {chapter.rawText?.slice(0, 120) || t('未填写原文')}</small>
        </article>)}
    <Pagination hideOnSinglePage showSizeChanger={false} current={page} pageSize={pageSize} total={total} onChange={setPage} />
  </>
}

function IdentityPlot({ projectId, identityId, firstIndex, lastIndex, query, page, pageSize, setPage }: Filters & {
  identityId: string
}) {
  const t = useUiText()
  const navigate = useNavigate()
  const [generation, refresh] = useState(0)
  const [data, setData] = useState<PaginatedData_OutlineMatch_>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.identityOutlineChapters({
      projectId, identityId, firstIndex, lastIndex, q: query || undefined, page, pageSize,
    })
    request.then(response => {
      if (response.data) setData(response.data)
      else setError(t('读取失败'))
    }).catch(reason => { if (!request.isCancelled) setError(apiErrorMessage(reason)) })
    return () => request.cancel()
  }, [projectId, identityId, firstIndex, lastIndex, query, page, pageSize, t, generation])
  if (error) return <Alert type="error" message={error} />
  if (!data) return <Spin />
  return <>
    {!data.items.length && <Empty description={t('没有符合条件的剧情')} />}
    {data.items.map(row => <article className="project-outline-chapter" key={row.id}>
      <h3>{row.index}. {row.title}</h3>
      <Button size="small" onClick={() => navigate(chapterLocation(projectId) + '&edit=' + encodeURIComponent(row.id))}>
        {t('编辑章节')}
      </Button>
      <p>{row.name} · {t('正式记录')} #{row.revision}</p>
      <Evidence {...row.sources as Sources} projectId={projectId} chapterId={row.id} revision={row.revision}
        onUnavailable={() => { setData(undefined); refresh(n => n + 1) }} />
    </article>)}
    <Pagination hideOnSinglePage showSizeChanger={false} current={page} pageSize={pageSize}
      total={data.pagination.total} onChange={setPage} />
  </>
}
