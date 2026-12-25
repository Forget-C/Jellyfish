import { Alert, Button, Empty, Input, Modal, Pagination, Spin } from 'antd'
import { useState } from 'react'
import { useUiText } from '../../../../../uiText'
import { useNavigate } from 'react-router-dom'
import { chapterLocation } from '../../../directing/chapterNavigation'
import { useWorkspaceDraftStatus } from '../../../directing/WorkspaceDrafts'
import { OutlineChanges } from './OutlineChanges'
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
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 10
  const { chapters, total, loading, error, refresh } = useChapters(projectId, { page, pageSize, query })
  return <>
    <Input allowClear aria-label={t('搜索章节')} placeholder={t('搜索章节标题或摘要')}
      value={query} onChange={event => { setPage(1); setQuery(event.target.value) }} />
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
            <OutlineChanges projectId={projectId} chapterId={chapter.id} />}
          <small>{t('原文预览')} · {chapter.rawText?.slice(0, 120) || t('未填写原文')}</small>
        </article>)}
    <Pagination hideOnSinglePage showSizeChanger={false} current={page} pageSize={pageSize} total={total} onChange={setPage} />
  </>
}
