import { usePlanTask } from './usePlanTask'
import { useDesignFocus, type DesignFocus } from './designFocus'
import { Button, Checkbox, Space } from 'antd'
import { useState } from 'react'
import { type DirectionRequest, type PlanRead, type ReviewedProposal } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import type { usePlanName } from './ShootingPlanName'

type Proposal = Omit<ReviewedProposal, 'selected' | 'item_id'>
type Editor = ReturnType<typeof usePlanName>
type Question = NonNullable<DirectionRequest['object_question']>
const questions = { missing: '遗漏对象', group: '群体处理', independent: '独立制作价值', appearance: '形象差异' }

/** 补查只能定位到一个正文条目。保存时仅提交所选下标，原内容由服务端从任务中读取。 */
export function ShootingObjectCheck({ plan, start, save, busy, locate }: {
  locate: (target: DesignFocus) => void
  plan: PlanRead; start: Editor['startDirection']; save: Editor['reviewObjects']; busy: boolean
}) {
  const t = useUiText()
  const waitForTask = usePlanTask()
  const [target, setTarget] = useState('')
  const [question, setQuestion] = useState<Question>('missing')
  const [running, setRunning] = useState(false)
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState<{ taskId: string; revision: number; rows: Proposal[] }>()
  const [selected, setSelected] = useState<number[]>([])
  const [rejected, setRejected] = useState<number[]>([])
  const scene = plan.structured_script.scenes.find(s => s.items.some(item => item.id === target))
  const members = plan.production_objects?.filter(obj => obj.uses.some(use => use.scene_id === scene?.id))
  const affected = (id: string) => plan.shots?.flatMap((shot, index) => shot.item_ids.includes(id)
    ? [<Button key={shot.id} size="small" onClick={() => locate({ part: 'shot', target: shot.id })}>
        {t('返回第 {{count}} 镜', { count: index + 1 })}
      </Button>] : [])
  const items = plan.structured_script.scenes.flatMap((scene, i) => scene.items.map(item => ({
    id: item.id, active: plan.shooting_order.includes(scene.id),
    label: t('第 {{count}} 场', { count: i + 1 }) + ' · ' + item.text,
  })))
  const run = async () => {
    setRunning(true)
    setNotice('')
    setSelected([])
    setRejected([])
    try {
      const task = await start(target, crypto.randomUUID(), false, { objectQuestion: question })
      if (!task) throw new Error(t('补查未启动'))
      const data = await waitForTask(task.taskId)
      if (!data) return
      if (data.status !== 'succeeded') setNotice(data.error || t('补查失败'))
      else if (data.result?.proposals?.length) setJob({ ...task, rows: data.result.proposals })
      else setNotice(t('无需补充'))
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const locked = busy || running || !!job
  const focus = useDesignFocus('objects', id => { setTarget(id); setQuestion('missing'); setNotice('') }, locked, target)
  return <section ref={focus} tabIndex={-1} aria-label={t('制作对象补查')} style={{ overflowWrap: 'anywhere' }}>
    <h4>{t('制作对象补查')}</h4>
    <label>{t('补查位置')} <select style={{ maxWidth: '100%' }} disabled={locked} value={target}
      onChange={e => { setTarget(e.target.value); setNotice('') }}>
      <option value="">{t('请选择剧本条目')}</option>
      {items.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    {target && <>
      <p>{items.find(row => row.id === target)?.label}</p>
      {question === 'missing' && <>
        <p>{t('本场参与者')} · {scene?.participants?.map(p => p.name).join('、') || t('无')}</p>
        <p>{t('本场制作对象')} · {members?.map(obj => obj.name).join('、') || t('无')}</p>
        <p>{t('缺图不阻断文字分镜。请只补查缺少的必要对象，选用不绑图或自动续修。')}</p>
        <Space wrap>{affected(target)}</Space>
      </>}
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
        <Checkbox aria-label={t('选用') + row.name} checked={selected.includes(i)} disabled={busy || rejected.includes(i)}
          onChange={event => setSelected(event.target.checked ? [...selected, i] : selected.filter(n => n !== i))}>
          {t('模型补充')} · {row.name}
        </Checkbox>
        <Checkbox aria-label={t('拒绝') + row.name} checked={rejected.includes(i)} disabled={busy || selected.includes(i)}
          onChange={event => setRejected(event.target.checked ? [...rejected, i] : rejected.filter(n => n !== i))}>
          {t('拒绝')}
        </Checkbox>
        {row.variation || (row.object_id && t('所属对象') + ' · ' + plan.production_objects?.find(o => o.id === row.object_id)?.name)}
        {' · '}{row.reason}
      </p>)}
      {job.revision !== plan.revision && <p>{t('方案已更新，请重新补查')}</p>}
      <Space wrap>
        <Button disabled={busy} onClick={() => setJob(undefined)}>{t('取消核对')}</Button>
        <Button disabled={busy || job.revision !== plan.revision} onClick={async () => {
          if (await save({ task_id: job.taskId, selected, rejected })) setJob(undefined)
        }}>{t(rejected.length ? '保存核对决定' : selected.length ? '选用并暂缓其余建议' : '全部暂缓')}</Button>
      </Space>
    </>}
    {plan.object_reviews?.map((row, i) => <p key={i}>{t('模型补充')} · {t(row.selected ? '已选用' : row.rejected ? '拒绝' : '暂缓')} · {row.name}
      {' · '}{row.reason} · {items.find(item => item.id === row.item_id)?.label}
      {!row.selected && !!affected(row.item_id)?.length && <Space wrap>{t('补漏待核对')}{affected(row.item_id)}</Space>}
    </p>)}
  </section>
}
