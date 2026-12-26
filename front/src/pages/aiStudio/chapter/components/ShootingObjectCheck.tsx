import { useDesignFocus } from './designFocus'
import { Button, Checkbox, Space } from 'antd'
import { useState } from 'react'
import { FilmService, type DirectionRequest, type PlanRead, type ReviewedProposal } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { usePlanName } from './ShootingPlanName'

type Proposal = Omit<ReviewedProposal, 'selected' | 'item_id'>
type Editor = ReturnType<typeof usePlanName>
type Question = NonNullable<DirectionRequest['object_question']>
const questions = { missing: '遗漏对象', group: '群体处理', independent: '独立制作价值', appearance: '形象差异' }

/** 补查只能定位到一个正文条目。保存时仅提交所选下标，原内容由服务端从任务中读取。 */
export function ShootingObjectCheck({ plan, start, save, busy }: {
  plan: PlanRead; start: Editor['startDirection']; save: Editor['reviewObjects']; busy: boolean
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [question, setQuestion] = useState<Question>('missing')
  const [running, setRunning] = useState(false)
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState<{ taskId: string; revision: number; rows: Proposal[] }>()
  const [selected, setSelected] = useState<number[]>([])
  const items = plan.structured_script.scenes.flatMap((scene, i) => scene.items.map(item => ({
    id: item.id, active: plan.shooting_order.includes(scene.id),
    label: t('第 {{count}} 场', { count: i + 1 }) + ' · ' + item.text,
  })))
  const run = async () => {
    setRunning(true)
    setNotice('')
    setSelected([])
    try {
      const task = await start(target, crypto.randomUUID(), false, { objectQuestion: question })
      if (!task) throw new Error(t('补查未启动'))
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: task.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'running' || data.status === 'queued') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        if (data.status !== 'succeeded') setNotice(data.error || t('补查失败'))
        else if (data.result?.proposals?.length) setJob({ ...task, rows: data.result.proposals })
        else setNotice(t('无需补充'))
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const locked = busy || running || !!job
  const focus = useDesignFocus('objects', setTarget, locked, target)
  return <section ref={focus} tabIndex={-1} aria-label={t('制作对象补查')} style={{ overflowWrap: 'anywhere' }}>
    <h4>{t('制作对象补查')}</h4>
    <label>{t('补查位置')} <select style={{ maxWidth: '100%' }} disabled={locked} value={target}
      onChange={e => { setTarget(e.target.value); setNotice('') }}>
      <option value="">{t('请选择剧本条目')}</option>
      {items.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    {target && <>
      <p>{items.find(row => row.id === target)?.label}</p>
      <Space wrap>
        <label>{t('制作疑点')} <select disabled={locked} value={question}
          onChange={e => { setQuestion(e.target.value as Question); setNotice('') }}>
          {Object.entries(questions).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        <Button disabled={locked} loading={running} onClick={() => void run()}>{t('授权补查制作对象')}</Button>
      </Space>
      <p>{t('仅发送本条正文和相关制作选择，最多两次模型请求，可能计费。核对后才写入方案。')}</p>
    </>}
    <div role="status">{notice}</div>
    {job && <>
      {job.rows.map((row, i) => <p key={i}>
        <Checkbox aria-label={t('选用') + row.name} checked={selected.includes(i)} disabled={busy}
          onChange={event => setSelected(event.target.checked ? [...selected, i] : selected.filter(n => n !== i))}>
          {t('模型补充')} · {row.name}
        </Checkbox>
        {row.variation || (row.object_id && t('所属对象') + ' · ' + plan.production_objects?.find(o => o.id === row.object_id)?.name)}
        {' · '}{row.reason}
      </p>)}
      {job.revision !== plan.revision && <p>{t('方案已更新，请重新补查')}</p>}
      <Space wrap>
        <Button disabled={busy} onClick={() => setJob(undefined)}>{t('取消核对')}</Button>
        <Button disabled={busy || job.revision !== plan.revision} onClick={async () => {
          if (await save({ task_id: job.taskId, selected })) setJob(undefined)
        }}>{t(selected.length ? '选用并暂缓其余建议' : '全部暂缓')}</Button>
      </Space>
    </>}
    {plan.object_reviews?.map((row, i) => <p key={i}>{t('模型补充')} · {t(row.selected ? '已选用' : '暂缓')} · {row.name}
      {' · '}{row.reason} · {items.find(item => item.id === row.item_id)?.label}</p>)}
  </section>
}
