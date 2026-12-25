import { Alert } from 'antd'
import { useEffect, useState } from 'react'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type BatchChapter } from '../../../../services/generated'

const states = { queued: '等待执行', running: '核对中', succeeded: '已完成', failed: '失败', cancelled: '已停止' }

export function ChapterBatchProgress({ projectId }: { projectId: string }) {
  const t = useUiText()
  const [rows, setRows] = useState<BatchChapter[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let timer: number
    async function read() {
      try {
        const { data } = await StudioChaptersService.readChapterBatches({ projectId })
        if (!active) return
        setRows(data ?? [])
        if (data?.some(row => row.status === 'queued' || row.status === 'running'))
          timer = window.setTimeout(read, 1500)
      } catch (reason) {
        if (active) {
          setRows([])
          setError(apiErrorMessage(reason))
        }
      }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [projectId])
  if (error) return <Alert type="error" message={error} />
  return [...new Set(rows.map(row => row.batch_id))].map(id => <section key={id}>
    <h3>{t('核对批次')} · {id.slice(0, 8)}</h3>
    <p>{t('以下为本次核对成果，未保存章节或更新项目。')}</p>
    {rows.filter(row => row.batch_id === id).map(row => <article key={row.task_id} className="project-outline-chapter">
      <strong>{row.questions[0].title} · {t(states[row.status])} · {t('正式版本')} #{row.questions[0].history_id}</strong>
      {row.status === 'running' && row.progress !== null && <span> {row.progress}%</span>}
      {row.questions.map(q => <p key={JSON.stringify([q.owner, q.target, q.question])}>
        {q.name} · {q.question} · {t('项目依据')} · {q.current}
      </p>)}
      {row.findings.map((value, i) => <p key={i}>{t('章内结果')} · {value}</p>)}
      {!!row.unresolved.length && <p>{t('待核实')} · {row.unresolved.join('、')}</p>}
    </article>)}
  </section>)
}
