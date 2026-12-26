import { useEffect, useState } from 'react'
import { Alert, Button, Space, Spin } from 'antd'
import { currentLanguage } from '../../../../i18n'
import { FilmService, type TaskPageRead, type TaskStatus } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels: Record<TaskStatus, string> = {
  queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败', cancelled: '已取消',
}

/** 仅在主动找回时分页查询当前范围的候选，选中任务后由创建抽屉读取获准的提交依据。 */
export function CandidateHistory({ projectId, onOpen }: { projectId?: string; onOpen: (id: string) => void }) {
  const t = useUiText()
  const [cursors, setCursors] = useState<string[]>([])
  const [page, setPage] = useState<TaskPageRead>()
  const [failed, setFailed] = useState(false)
  const cursor = cursors[cursors.length - 1]
  const next = page?.next_cursor
  useEffect(() => {
    if (cursor === undefined) return
    const request = FilmService.listTasksApiV1FilmTasksGet({
      projectId, targetType: projectId ? 'appearance_candidate' : 'library_appearance_candidate', cursor: cursor || undefined, limit: 10,
    })
    request.then(({ data }) => {
      if (request.isCancelled) return
      if (data) setPage(data)
      else setFailed(true)
    }).catch(() => { if (!request.isCancelled) setFailed(true) })
    return () => request.cancel()
  }, [projectId, cursor])

  function navigate(next: string[]) {
    setPage(undefined)
    setFailed(false)
    setCursors(next)
  }

  return <>
    <Button onClick={() => navigate(cursors.length ? [] : [''])} aria-expanded={!!cursors.length}>
      {t('找回已提交的候选')}
    </Button>
    {failed && <Alert type="error" message={t('历史加载失败，请重试')} />}
    {cursors.length > 0 && !failed && !page && <Spin size="small" />}
    {page && <>
      {!page.items.length && <p>{projectId ? t('当前项目暂无候选任务') : t('资产库暂无候选任务')}</p>}
      {page.items.map(item => <Button key={item.task_id} className="h-auto whitespace-normal break-all"
        onClick={() => onOpen(item.task_id)}>
        {new Date(item.created_at_ts * 1000).toLocaleString(currentLanguage())} · {t(labels[item.status])} · {item.task_id}
      </Button>)}
      <Space>
        {cursors.length > 1 && <Button onClick={() => navigate(cursors.slice(0, -1))}>{t('上一页')}</Button>}
        {next && <Button onClick={() => navigate([...cursors, next])}>{t('下一页')}</Button>}
      </Space>
    </>}
  </>
}
