import { Alert, Button, Empty, Modal, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type ChapterImpact } from '../../../../services/generated'
import { chapterLocation } from '../../directing/chapterNavigation'

export function ChapterImpacts({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [open, setOpen] = useState(false)
  return <>
    <Button onClick={() => setOpen(true)}>{t('旧章影响')}</Button>
    {open && <ImpactList key={projectId} projectId={projectId} close={() => setOpen(false)} />}
  </>
}

function ImpactList({ projectId, close }: { projectId: string; close: () => void }) {
  const t = useUiText()
  const navigate = useNavigate()
  const [items, setItems] = useState<ChapterImpact[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const request = StudioChaptersService.projectChapterImpacts({ projectId })
    request.then(({ data }) => setItems(data ?? [])).catch(reason => {
      if (!request.isCancelled) setError(apiErrorMessage(reason))
    })
    return () => request.cancel()
  }, [projectId])
  function locate(row: ChapterImpact) {
    if (row.start === null) return
    const query = new URLSearchParams({ edit: row.chapter_id, sourceVersion: row.source_version,
      sourceStart: String(row.start), sourceEnd: String(row.start + Array.from(row.excerpt).length) })
    close()
    navigate(chapterLocation(projectId) + '&' + query)
  }
  return <Modal title={t('旧章影响')} open width={720} footer={null} onCancel={close}>
    <p>{t('按正式保存的判断逐项核对。查看不会改稿或启动分析。')}</p>
    {error ? <Alert type="error" message={error} /> : !items ? <Spin /> : !items.length
      ? <Empty description={t('暂无受影响的判断')} /> : [true, false].map(adopted => {
        const rows = items.filter(row => row.adopted === adopted)
        return rows.length > 0 && <section key={String(adopted)}>
          <h3>{t(adopted ? '实际采用 · 局部核对' : '可能相关 · 无需重做')}</h3>
          {rows.map(row => <article key={JSON.stringify([row.chapter_id, row.owner, row.target])}
            className="project-outline-chapter">
            <strong>{row.index}. {row.title}</strong>
            <p>{t('原判断')} · {row.name} · {row.original}</p>
            <p>{t('当前依据')} · {row.current}</p>
            <p>{row.question}</p>
            {row.start === null ? t('原位置待核实') : <>
              <q>{row.excerpt}</q>{' '}
              <Button size="small" onClick={() => locate(row)}>{t('回到原处')}</Button>
            </>}
          </article>)}
        </section>
      })}
  </Modal>
}
