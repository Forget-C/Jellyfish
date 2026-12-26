import { useDesignFocus } from './designFocus'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { usePlanSuggestion } from './usePlanSuggestion'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, type PlanDirection, type PlanRead, type BlockingDecision, type BlockingMove } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = {
  start: '起点', facing: '朝向与参照', focus: '注意对象', path: '路径与动作',
  speed: '速度与延迟', contact: '接触职责', reaction: '反应', end: '结束状态',
}
const outcomes = { none: '无交接', pending: '交接未定', missed: '未接住', caught: '已接住' }
const fields = Object.keys(labels) as (keyof typeof labels)[]
const empty: BlockingDecision = { trigger: '', continuity: '', outcome: 'none', moves: [] }

/** 剧本条目只持有一份互动，动作顺序独立于剧本参与者的排列。 */
export function ShootingBlocking({ scenes, order, plan, busy: saving, adopt, reportRisk, start, changed, draftKey }: {
  draftKey: string | null
  changed: boolean
  start: (target: string, requestId: string, redo: boolean, options: { blocking: boolean; suggestion?: string }) =>
    Promise<{ taskId: string; revision: number } | null | undefined>
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  plan?: PlanRead | null
  busy: boolean
  adopt: (direction: PlanDirection, taskId?: string) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [draft, setDraft] = useState<BlockingDecision>(empty)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [candidate, setCandidate] = useState<{ taskId: string; revision: number; blocking: BlockingDecision }>()
  const busy = saving || running
  const stale = candidate && (candidate.revision !== plan?.revision || changed)
  const blocking = plan?.direction?.blocking ?? {}
  const rows = scenes.flatMap((scene, index) => scene.items.map(item => {
    const people = (scene.participants ?? []).filter(p => {
      const modes = item.participation?.[p.id]?.modes
      return item.participant_ids?.includes(p.id) && (!modes?.length || modes.includes('present') || modes.includes('hidden'))
    })
    const space = plan?.direction?.spaces?.find(row => !row.conflict && row.targets.includes(scene.id))
    return { id: item.id, label: [t('第 {{count}} 场', { count: index + 1 }), item.text].join(' · '),
      people, space, active: order.includes(scene.id) && !!people.length }
  }))
  const available = rows.filter(row => row.active)
  const selected = available.find(row => row.id === target)
  const dirty = (value: BlockingDecision) => JSON.stringify(value) !== JSON.stringify(blocking[target] ?? empty)
  const update = (next: BlockingDecision) => {
    setDraft(next)
    reportRisk(dirty(next))
  }
  const moveAt = (i: number, patch: Partial<BlockingMove>) =>
    update({ ...draft, moves: draft.moves.map((move, index) => index === i ? { ...move, ...patch } : move) })
  const direction = plan?.direction
  const scene = scenes.find(row => row.items.some(item => item.id === target))
  const relevant = [direction?.statement ?? '', ...[scene?.id ?? '', target].map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const choose = (key: string) => {
    if (dirty(draft) && !window.confirm(t('放弃未采用的走位决定？'))) return
    setCandidate(undefined)
    setNotice('')
    setRequestId(crypto.randomUUID())
    if (!key) advice.reset()
    setTarget(key)
    setDraft(blocking[key] ?? empty)
    reportRisk(false)
  }
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, false, { blocking: true, suggestion: advice.text })
      if (!job) throw new Error(t('启动走位任务失败'))
      advice.remember()
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequestId(crypto.randomUUID())
        if (data.status !== 'succeeded') setNotice(data.error || t('走位任务未完成'))
        else if (data.result?.status === 'candidate' && data.result.target === target && data.result.blocking) {
          setDraft(data.result.blocking)
          setCandidate({ ...job, blocking: data.result.blocking })
          reportRisk(true)
          setNotice(t('走位候选待核对'))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : t('走位设计受阻'), data.result?.text].join(' · '))
        }
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const submit = async () => {
    const value = { ...draft, trigger: draft.trigger.trim(), continuity: draft.continuity?.trim(),
      moves: draft.moves.map(move => {
        const clean = { ...move }
        for (const key of fields) clean[key] = move[key]?.trim() ?? ''
        return clean
      }) }
    const taskId = candidate && JSON.stringify(value) === JSON.stringify(candidate.blocking) ? candidate.taskId : undefined
    if (await adopt({ statement: '', decisions: {}, ...plan?.direction, blocking: { ...blocking, [target]: value } }, taskId)) {
      setCandidate(undefined)
      advice.reset()
      setTarget('')
      setDraft(empty)
      reportRisk(false)
    }
  }
  const passageMissing = draft.moves.some(m => m.needs_passage && !selected?.space?.passage)
  const valid = draft.trigger.trim() && draft.moves.length && draft.moves.every(m => m.start.trim() && m.path.trim() && m.end.trim())
    && !(draft.outcome === 'caught' && passageMissing)
    && (draft.outcome === 'none' || draft.moves.filter(m => m.contact?.trim()).length >= 2)
  const waiting = t('通道待核实，暂停此段移动')
  const focus = useDesignFocus('blocking', choose, busy, target)
  return <section ref={focus} tabIndex={-1} aria-label={t('走位与交接')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('走位与交接')}</strong>
      {!target && <Button disabled={busy || !available.length} onClick={() => choose(available[0].id)}>{t('编辑走位与交接')}</Button>}
    </Space>
    {rows.map(({ id, label, active, people, space }) => {
      const row = blocking[id]
      if (!row?.moves) return null
      const paused = row.moves.some(m => m.needs_passage && !space?.passage)
      return <div key={id}>
        <strong>{active ? t('已采用') : t('范围外')} · {label}</strong>
        <p>{row.trigger} · <span>{t(outcomes[paused && row.outcome === 'caught' ? 'pending' : row.outcome])}</span> · {row.continuity}</p>
        {row.moves.map((move, i) => <div key={move.participant}>
          <strong>{i + 1} · {people.find(p => p.id === move.participant)?.name} · {move.start}</strong>
          {move.needs_passage && !space?.passage && <div>{waiting}</div>}
          {fields.slice(1).map(key => move[key] && <div key={key}>{t(labels[key])} · <span>{move[key]}</span></div>)}
        </div>)}
      </div>
    })}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{t('走位条目')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {[selected?.space?.layout, selected?.space?.passage, selected?.space?.visibility, selected?.space?.unverified].filter(Boolean).join(' · ')}
      <label>{t('共同触发')}<Input disabled={busy} value={draft.trigger} onChange={e => update({ ...draft, trigger: e.target.value })} /></label>
      <label>{t('跨镜路径与必要状态')}<Input disabled={busy} value={draft.continuity} onChange={e => update({ ...draft, continuity: e.target.value })} /></label>
      <label>{t('交接结果')}
        <select disabled={busy} value={draft.outcome}
          onChange={e => update({ ...draft, outcome: e.target.value as BlockingDecision['outcome'] })}>
          {Object.entries(outcomes).map(([key, label]) => <option key={key} value={key} disabled={key === 'caught' && passageMissing}>{t(label)}</option>)}
        </select>
      </label>
      <small>{t('按动作先后添加人物，填写触发、起点、路径和结束状态。交接需填写双方接触职责。')}</small>
      <Space wrap>
        {selected?.people.map((person, i) => <Button key={person.id} disabled={busy || draft.moves.some(m => m.participant === person.id)}
          onClick={() => update({ ...draft, moves: [...draft.moves, {
            participant: person.id, start: person.position?.trim() ?? '', facing: '', focus: '', path: '', speed: '',
            contact: '', reaction: '', end: '', needs_passage: false,
          }] })}>+ {i + 1} · {person.name} · {person.position}</Button>)}
      </Space>
      {draft.moves.map((move, i) => {
        const person = selected?.people.find(p => p.id === move.participant)
        return <fieldset key={move.participant} disabled={busy} style={{ minWidth: 0 }}>
          <legend>{i + 1} · {person?.name} · {person?.position}</legend>
          {fields.map(key => <label key={key}>{t(labels[key])}
            <Input value={move[key]} readOnly={key === 'start' && !!person?.position?.trim()}
              onChange={e => moveAt(i, { [key]: e.target.value })} />
          </label>)}
          <label><input type="checkbox" checked={move.needs_passage} onChange={e => moveAt(i, { needs_passage: e.target.checked })} />
            {t('依赖通道')}</label>
          {move.needs_passage && !selected?.space?.passage && <div>{waiting}</div>}
          <Space wrap>
            <Button disabled={busy || !i} onClick={() => {
              const moves = [...draft.moves]
              moves.splice(i - 1, 0, ...moves.splice(i, 1))
              update({ ...draft, moves })
            }}>{t('提前一步')}</Button>
            <Button disabled={busy} onClick={() => update({ ...draft, moves: draft.moves.filter(m => m !== move) })}>{t('移除动作')}</Button>
          </Space>
        </fieldset>
      })}
      {!blocking[target] && !dirty(draft) && !candidate && <>
        <p>{t('查本条剧本、导演要求、表演和已采用空间。最多两次文本请求，费用未知。首次授权会保存方案，不生成媒体。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !available.some(row => row.id === target)}
          onClick={() => void generate()}>{t('授权生成本条走位')}</Button>
      </>}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || !dirty(draft) || !valid || !available.some(row => row.id === target)}
          onClick={() => void submit()}>{t('采用走位决定')}</Button>
      </Space>
    </Space>}
  </section>
}
