import { Alert, Button, Space } from 'antd'
import { useEffect, useState } from 'react'
import { useUiText } from '../../../../uiText'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { StudioChaptersService, type BatchChapter, type BatchUsage } from '../../../../services/generated'

import { ChapterBatchReview } from './ChapterBatchReview'

const states = { queued: '等待执行', running: '核对中', succeeded: '已完成', failed: '失败', cancelled: '已停止' }

const stops: Record<string, string> = {
  paused: '已按要求停止，保留核对进度',
  stopping: '停止中，等待在途请求结算',
  outage: '服务异常，暂停整批新请求',
  unknown: '已发请求回执未知，先核实后继续',
  batch: '整批额度不足，已停止新增请求',
  chapter: '本章额度不足，不影响其他章',
}

function Meter({ usage, title }: { usage: BatchUsage; title: string }) {
  const t = useUiText()
  const format = (values: Record<string, number>) => t(
    '{{requests}} 次请求、{{tools}} 次工具、{{corrections}} 次修正、{{seconds}} 秒，输入 {{input}}、输出 {{output}} Token', values)
  return <details>
    <summary>{title} · {t('已用')} {format(usage.used)}</summary>
    <p>{t('在途及预留')} · {format(usage.pending)}</p>
    <p>{t('剩余')} · {format(usage.remaining)}</p>
    <p>{t('已用中估算的 Token · 输入 {{input}}、输出 {{output}}。预计费用未知，实际费用未知。', usage.estimated)}</p>
  </details>
}

export function ChapterBatchProgress({ projectId, readOnly = false }: { projectId: string; readOnly?: boolean }) {
  const t = useUiText()
  const [rows, setRows] = useState<BatchChapter[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  async function publish(row: BatchChapter) {
    if (readOnly || busy || !row.draft_id || !row.basis_version) return
    const question = row.questions[0]
    setBusy(true)
    setActionError('')
    try {
      await StudioChaptersService.updateChapterApiV1StudioChaptersChapterIdPatch({
        chapterId: question.chapter_id,
        requestBody: { expected_basis_version: row.basis_version, request_id: row.task_id,
          draft_analysis: { task_id: row.task_id, draft_id: row.draft_id } },
      })
    } catch (reason) {
      setActionError(question.title + ' · ' + apiErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  async function retry(taskId: string) {
    setBusy(true)
    setActionError('')
    try {
      const { data } = await StudioChaptersService.retryChapterBatch({ projectId, requestBody: { task_id: taskId } })
      setRows(data ?? [])
    } catch (reason) {
      setActionError(apiErrorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  function controls(group: BatchChapter[], single = false) {
    if (readOnly) return null
    const pause = group.filter(row => !row.stop && ['queued', 'running'].includes(row.status))
    const resume = group.filter(row => row.stop === 'paused')
    async function act(selected: BatchChapter[], stop: boolean) {
      setBusy(true)
      setActionError('')
      try {
        const { data } = await StudioChaptersService.controlChapterBatch({ projectId, requestBody: {
          batch_id: selected[0].batch_id, pause: stop,
          revisions: Object.fromEntries(selected.map(row => [row.task_id, row.revision])),
        } })
        setRows(data ?? [])
      } catch (reason) {
        setActionError(apiErrorMessage(reason))
      } finally {
        setBusy(false)
      }
    }
    return <Space>
      {!!pause.length && <Button size="small" disabled={busy} onClick={() => void act(pause, true)}>
        {single ? t('停止本章') : t('停止整批')}
      </Button>}
      {!!resume.length && <Button size="small" disabled={busy} onClick={() => void act(resume, false)}>
        {single ? t('继续本章') : t('继续整批')}
      </Button>}
    </Space>
  }

  useEffect(() => {
    if (busy) return
    let active = true
    let timer: number
    async function read() {
      try {
        const { data } = await StudioChaptersService.readChapterBatches({ projectId })
        if (!active) return
        setRows(data ?? [])
        if (data?.some(row => (row.status === 'queued' && !row.stop) || row.status === 'running'))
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
  }, [projectId, busy])
  if (error) return <Alert type="error" message={error} />
  return [...new Set(rows.map(row => row.batch_id))].map(id => <section key={id}>
    <h3>{t('核对批次')} · {id.slice(0, 8)}</h3>
    <p>{t('分析完成不会自动保存章节或更新项目。')}</p>
    <ChapterBatchReview rows={rows.filter(row => row.batch_id === id)} readOnly={readOnly} />
    {actionError && <Alert type="warning" message={actionError} />}
    {controls(rows.filter(row => row.batch_id === id))}
    <Meter title={t('整批用量')} usage={rows.find(row => row.batch_id === id)!.batch_usage} />
    {rows.filter(row => row.batch_id === id).map(row => <article key={row.task_id} className="project-outline-chapter">
      <strong>{row.questions[0].title} · {row.stop === 'paused' ? t('已暂停') : t(states[row.status])} · {t('正式版本')} #{row.questions[0].history_id}</strong>
      {row.status === 'running' && row.progress !== null && <span> {row.progress}%</span>}
      {row.failure && <p>{t('失败原因')} · {row.failure}</p>}
      {!readOnly && row.retryable && <Button size="small" disabled={busy} onClick={() => void retry(row.task_id)}>
        {t('只重试失败部分')}
      </Button>}
      {controls([row], true)}
      <Meter title={t('本章用量')} usage={row.chapter_usage} />
      {row.stop && <p>{t(stops[row.stop])} · {row.chapter_usage.used.requests || row.chapter_usage.pending.requests
        ? t('已进入执行') : t('尚未发出请求')}</p>}
      {row.questions.map(q => <p key={JSON.stringify([q.owner, q.target, q.question])}>
        {q.name} · {q.question} · {t('原判断')} · {q.original} · <q>{q.excerpt}</q> · {t('项目依据')} · {q.current}
      </p>)}
      {row.findings.map((value, i) => <p key={i}>{t('章内结果')} · {value}</p>)}
      {!!row.unresolved.length && <p>{t('待核实')} · {row.unresolved.join('、')}</p>}
      {row.saved ? <strong>{row.questions[0].title}{t('已正式保存')}</strong>
        : row.draft_id && <Button disabled={readOnly || busy} onClick={() => void publish(row)}>
          {t('正式保存')}{row.questions[0].title}
        </Button>}
    </article>)}
  </section>)
}
