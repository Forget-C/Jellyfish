import { Button, Space } from 'antd'
import { useState } from 'react'
import type { PlanRead, StructureRequest, TaskResultRead } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { useToolAdmission } from '../../directing/StoryboardToolAdmission'
import type { usePlanName } from './ShootingPlanName'

const actions = { cue: '分配待定声画时机', split: '拆镜', merge: '合并相邻镜头', move: '调序', add: '补镜', delete: '删除未改动的补镜' }

export function ShotStructure({ plan, disabled, start, submitted }: {
  plan: PlanRead
  disabled: boolean
  start: ReturnType<typeof usePlanName>['startDirection']
  submitted: (id: string) => void
}) {
  const t = useUiText()
  const { reason, retry } = useToolAdmission()
  const [action, setAction] = useState<StructureRequest['action']>('cue')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const shots = plan.shots ?? []
  const left = shots.findIndex(row => row.id === first)
  const right = shots.findIndex(row => row.id === last)
  const selected = left >= 0 && right >= left ? shots.slice(left, right + 1) : []
  const scene = selected.length && plan.structured_script.scenes.find(row =>
    selected.every(shot => shot.item_ids.every(key => row.items.some(item => item.id === key))))
  const options = shots.map((shot, index) => <option key={shot.id} value={shot.id}>
    {t('第 {{count}} 镜', { count: index + 1 })} · {shot.picture || shot.sound}</option>)
  const submit = async () => {
    if (!scene) return
    setBusy(true)
    setError('')
    try {
      const result = await start(scene.id, request, false, { storyboard: true, structure: { action, ids: selected.map(row => row.id) } })
      if (result) submitted(result.taskId)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return <details>
    <summary>{t('请求结构建议')}</summary>
    <p>{t('发送本场剧本、相关设计、要求与所选连续镜头，最多请求两次。仅提出一条建议，采用时不再调用模型。')}</p>
    <fieldset disabled={disabled || busy} onChange={() => { setRequest(crypto.randomUUID()); setError('') }}>
      <Space wrap>
        <label>{t('建议类型')}<select value={action} onChange={e => setAction(e.target.value as StructureRequest['action'])}>
          {Object.entries(actions).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        <label>{t('建议起镜')}<select value={first} onChange={e => setFirst(e.target.value)}><option value="" />{options}</select></label>
        <label>{t('建议止镜')}<select value={last} onChange={e => setLast(e.target.value)}><option value="" />{options}</select></label>
        {first && last && !scene && t('请选择本场按现有顺序相邻的镜头')}
        <Button disabled={!scene || !!reason || disabled} loading={busy} onClick={() => void submit()}>{t('授权一次结构建议')}</Button>
        {reason && <span>{t(reason)} <Button onClick={retry}>{t('重试')}</Button></span>}
      </Space>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>
}

export function StructureReview({ plan, task, disabled, adopt }: {
  plan: PlanRead
  task: TaskResultRead
  disabled: boolean
  adopt: () => void
}) {
  const t = useUiText()
  const [hidden, setHidden] = useState(false)
  const row = task.result?.structure
  const action: StructureRequest['action'] = task.metadata?.structure.action
  const current = task.metadata?.review_revision === plan.revision && task.metadata?.applicable_parts?.includes('single')
  const label = (key: string) => t('第 {{count}} 镜', { count: (plan.shots ?? []).findIndex(shot => shot.id === key) + 1 })
  const shot = plan.shots?.find(item => item.id === row?.shot_id)
  const cue = plan.shot_designs?.[row?.shot_id]?.find(item => item.source === row?.source)
  if (hidden) return <Button onClick={() => setHidden(false)}>{t('重新查看建议')}</Button>
  return <article>
    <b>{t(actions[action])}</b> · {task.task_id.slice(0, 8)}
    {task.error && <p role="alert">{task.error}</p>}
    {row && current && shot ? <>
      <p>{[label(row.shot_id), shot.picture || shot.sound, shot.technique, cue?.content.position,
        row.destination && t('移动到') + label(row.destination), row.second && label(row.second), row.picture,
        typeof row.seconds === 'number' && t('{{count}} 秒', { count: row.seconds }), row.reason].filter(Boolean).join(' · ')}</p>
      <Button disabled={disabled} onClick={adopt}>{t('采用这条结构建议')}</Button>
      <Button onClick={() => setHidden(true)}>{t('暂不采用')}</Button>
    </> : row ? <p>{t('依据已变化')} · {row.reason}</p> : !task.error && t('正在执行')}
  </article>
}
