import { Button, Space } from 'antd'
import { useDesignFocus } from './designFocus'
import { useRef, useState } from 'react'
import type { PlanRead, StructureRequest, TaskResultRead, VideoPosition } from '../../../../services/generated'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { useUiText } from '../../../../uiText'
import { useToolAdmission } from '../../directing/StoryboardToolAdmission'
import type { usePlanName } from './ShootingPlanName'

const actions = { cue: '分配待定声画时机', split: '拆镜', merge: '合并相邻镜头', move: '调序', add: '补镜', delete: '删除未改动的补镜', handoff: '规划自然接点' }

export function ShotStructure({ plan, disabled, start, submitted }: {
  plan: PlanRead
  disabled: boolean
  start: ReturnType<typeof usePlanName>['startDirection']
  submitted: (id: string) => void
}) {
  const t = useUiText()
  const { reason, retry } = useToolAdmission()
  const [action, setAction] = useState<StructureRequest['action']>('cue')
  const [guidance, setGuidance] = useState('')
  const handoff = action === 'handoff'
  const [first, setFirst] = useState('')
  const [cuts, setCuts] = useState<string[]>([])
  const candidates = (plan.video_positions ?? []).filter(row => row.shot_id === first).slice(0, -1)
  const [last, setLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [request, setRequest] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const shots = plan.shots ?? []
  const details = useRef<HTMLDetailsElement>(null)
  const prepare = (kind: 'add' | 'split' | 'merge', id: string) => {
    const shot = shots.find(row => row.id === id)
    if (!shot || (kind === 'add' && shot.item_ids.length !== 1)) return
    const end = kind === 'merge' ? shots[shots.indexOf(shot) + 1] : shot
    if (!end || end.technique !== shot.technique) return
    setAction(kind)
    setFirst(id)
    setLast(end.id)
    setCuts([])
    setError('')
    setRequest(crypto.randomUUID())
    if (details.current) {
      details.current.open = true
      details.current.focus()
      details.current.scrollIntoView({ block: 'center' })
    }
  }
  useDesignFocus('add-shot', id => prepare('add', id), disabled || busy, '')
  useDesignFocus('split-shot', id => prepare('split', id), disabled || busy, '')
  useDesignFocus('merge-shots', id => prepare('merge', id), disabled || busy, '')
  const left = shots.findIndex(row => row.id === first)
  const right = handoff ? left : shots.findIndex(row => row.id === last)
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
      const result = await start(scene.id, request, false, { storyboard: true, structure: {
        action, cut_ids: handoff && cuts.length ? cuts : undefined,
        guidance: handoff ? guidance.trim() || undefined : undefined, ids: selected.map(row => row.id) } })
      if (result) submitted(result.taskId)
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return <details ref={details} tabIndex={-1}>
    <summary>{t('请求结构建议')}</summary>
    <p>{t('发送本场剧本、相关设计、要求与所选连续镜头，最多请求两次。仅提出一条建议，采用时不再调用模型。')}</p>
    <fieldset disabled={disabled || busy} onChange={() => { setRequest(crypto.randomUUID()); setError('') }}>
      <Space wrap>
        <label>{t('建议类型')}<select value={action} onChange={e => setAction(e.target.value as StructureRequest['action'])}>
          {Object.entries(actions).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        <label>{t('建议起镜')}<select value={first} onChange={e => { setFirst(e.target.value); setCuts([]) }}><option value="" />{options}</select></label>
        {handoff ? <>
          <label>{t('本次接点建议')}<input maxLength={500} value={guidance} onChange={e => setGuidance(e.target.value)} /></label>
          {t('请在直配视频中先标注至少两个候选接点。发送本镜的声画安排、本次建议和可行组合，由模型判断保留哪些接点。')}
          {!!candidates.length && <>
            <p>{t('不勾选时判断整镜。局部重排请只勾选允许撤去的连续接点，其他接点及两端状态保持不变。')}</p>
            {candidates.map(({ position, end_seconds: end }) => <label key={position.position_id}>
              <input type="checkbox" checked={cuts.includes(position.position_id)}
                onChange={e => setCuts(candidates.map(part => part.position.position_id)
                  .filter(id => id === position.position_id ? e.target.checked : cuts.includes(id)))} />
              {t('允许调整 {{end}} 秒接点', { end })} · {position.end}
            </label>)}
          </>}
        </> : <label>{t('建议止镜')}<select value={last} onChange={e => setLast(e.target.value)}><option value="" />{options}</select></label>}
        {first && (handoff || last) && !scene && t('请选择本场按现有顺序相邻的镜头')}
        <Button disabled={!scene || !!reason || disabled} loading={busy} onClick={() => void submit()}>{t(handoff ? '授权一次接点判断' : '授权一次结构建议')}</Button>
        {reason && <span>{t(reason)} <Button onClick={retry}>{t('重试')}</Button></span>}
      </Space>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>
}

function GenerationChange({ original, proposed }: { original: VideoPosition[]; proposed: VideoPosition[] }) {
  const t = useUiText()
  const total = (parts: VideoPosition[]) => parts.reduce((sum, part) => sum + part.seconds, 0)
  const used = original[original.length - 1]?.end_seconds ?? 0
  return <p>{t('整镜生成次数')} {original.length} → {proposed.length} · {t('计划生成')} {total(original)} → {total(proposed)} {t('秒')}
    {' · '}{t('制作余量')} {total(original) - used} → {total(proposed) - used} {t('秒')}</p>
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
  const range: string[] = task.metadata?.structure.ids ?? []
  const next = [...range]
  if (row && current && shot) {
    const index = next.indexOf(shot.id)
    if (action === 'move') next.splice(next.indexOf(row.destination), 0, ...next.splice(index, 1))
    if (action === 'merge') next.splice(index, 2, label(shot.id) + ' + ' + label(row.second))
    if (action === 'split') next.splice(index, 1, label(shot.id) + ' A', label(shot.id) + ' B')
    if (action === 'add') next.splice(index + 1, 0, t('补镜'))
    if (action === 'delete') next.splice(index, 1)
  }
  if (hidden) return <Button onClick={() => setHidden(false)}>{t('重新查看建议')}</Button>
  return <article>
    <b>{t(actions[action])}</b> · {task.task_id.slice(0, 8)}
    {task.error && <p role="alert">{task.error}</p>}
    {row && current && shot ? <>
      {action === 'handoff' && <>
        <GenerationChange original={(plan.video_positions ?? []).filter(part => part.shot_id === shot.id)} proposed={row.positions} />
        {(row.positions as VideoPosition[]).map(part => <p key={part.position.position_id}>
          {part.start_seconds}–{part.end_seconds} {t('秒')} · {t('生成')} {part.seconds} {t('秒')}
          {' · '}{part.position.start} → {part.position.end} · {part.position.handoff}
          {' · '}{t('承担次数')} {part.segment?.count ?? t('未知')}
          {' · '}{[part.segment?.action, part.segment?.dialogue, part.segment?.pause, part.segment?.sound].filter(Boolean).join(' · ')}
        </p>)}
        {t('余量仅保持状态，请核对额外费用与后期裁剪，素材实际时长和费用未知。')}
      </>}
      {action !== 'cue' && action !== 'handoff' && <p>{t('原顺序')} · {range.map(label).join(' / ')}<br />
        {t('采用后')} · {next.map(key => range.includes(key) ? label(key) : key).join(' / ') || t('移除所选补镜')}</p>}
      <p>{[label(row.shot_id), shot.picture || shot.sound, shot.technique, cue?.content.position,
        row.destination && t('移动到') + label(row.destination), row.second && label(row.second), row.picture,
        typeof row.seconds === 'number' && t('{{count}} 秒', { count: row.seconds }), row.reason].filter(Boolean).join(' · ')}</p>
      <Button disabled={disabled} onClick={adopt}>{t(action === 'handoff' ? '采用这条接点建议' : '采用这条结构建议')}</Button>
      <Button onClick={() => setHidden(true)}>{t('暂不采用')}</Button>
    </> : row ? <p>{t('依据已变化')} · {row.reason}</p> : !task.error && t('正在执行')}
  </article>
}
