import { useDesignFocus } from './designFocus'
import { CueSummary } from './ShootingCues'
import { Button, Checkbox, Input, Space } from 'antd'
import { useState } from 'react'
import { usePlanSuggestion } from './usePlanSuggestion'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const soundLabels = {
  layers: '声音层次与留白', delivery: '语气、方向与清晰度', coverage: '跨段覆盖、打断与重叠',
  audience: '观众能听到', audible: '人物所在位置可听', heard: '人物实际听见',
  understood: '人物理解', believed: '人物相信', implementation: '计划实现',
}
const editingLabels = {
  coverage: '必要画面', transition: '切点与声画衔接', continuity: '连续动作', production: '制作分段', alternate: '备选拍法',
}

/** 声音按条目、剪辑按场次核对。两者均只记录拍法，剧本顺序和内容始终只读。 */
export function ShootingDecision({ editing, scenes, order, plan, busy: saving, adopt, reportRisk, start, changed, draftKey }: {
  editing?: boolean
  draftKey: string | null
  changed: boolean
  start: (target: string, requestId: string, redo: boolean, options: { editing?: boolean; sound?: boolean; suggestion?: string }) =>
    Promise<{ taskId: string; revision: number } | null | undefined>
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  plan?: PlanRead | null
  busy: boolean
  adopt: (direction: PlanDirection, taskId?: string, excludeStoryChange?: boolean) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const kind = editing ? 'editing' : 'sound'
  const labels: Record<string, string> = editing ? editingLabels : soundLabels
  const fields = Object.keys(labels)
  const empty: Record<string, string> = editing ? { coverage: '' } : { layers: '' }
  const [excluded, setExcluded] = useState(false)
  const [target, setTarget] = useState('')
  const [draft, setDraft] = useState<Record<string, string>>(empty)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [candidate, setCandidate] = useState<{ taskId: string; revision: number; value: Record<string, string>; change?: string }>()
  const busy = saving || running
  const stale = candidate && (candidate.revision !== plan?.revision || changed)
  const awaitingDecision = !!candidate?.change && !excluded
  const saved: Record<string, Record<string, string>> = plan?.direction?.[kind] ?? {}
  const rows = editing ? scenes.map((scene, index) => ({
    id: scene.id, active: order.includes(scene.id),
    label: [t('第 {{count}} 场', { count: index + 1 }), scene.heading || scene.location || scene.items[0]?.text].filter(Boolean).join(' · '),
  })) : scenes.flatMap((scene, index) => scene.items.map(item => {
    const speakers = scene.participants?.filter(p => item.participation?.[p.id]?.roles?.includes('speaker'))
      .map(p => p.name).join(' / ') || item.attributes?.speaker
    const label = [t('第 {{count}} 场', { count: index + 1 }), speakers, item.text].filter(Boolean).join(' · ')
    return { id: item.id, label, active: order.includes(scene.id) }
  }))
  const available = rows.filter(row => row.active)
  const dirty = (value: Record<string, string>) => fields.some(key => (value[key] ?? '') !== (saved[target]?.[key] ?? ''))
  const direction = plan?.direction
  const scene = scenes.find(row => editing ? row.id === target : row.items.some(item => item.id === target))
  const relevant = [direction?.statement ?? '', ...(editing ? [target, ...scene?.items.map(item => item.id) ?? []] : [scene?.id ?? '', target]).map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const choose = (key: string) => {
    if (dirty(draft) && !window.confirm(t(editing ? '放弃未采用的剪辑决定？' : '放弃未采用的声音决定？'))) return
    setCandidate(undefined)
    setNotice('')
    setExcluded(false)
    setRequestId(crypto.randomUUID())
    if (!key) advice.reset()
    setTarget(key)
    setDraft(saved[key] ?? empty)
    reportRisk(false)
  }
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, false, { [kind]: true, suggestion: advice.text })
      if (!job) throw new Error(t(editing ? '启动剪辑任务失败' : '启动声音任务失败'))
      advice.remember()
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequestId(crypto.randomUUID())
        if (data.status !== 'succeeded') setNotice(data.error || t(editing ? '剪辑任务未完成' : '声音任务未完成'))
        else if (data.result?.status === 'candidate' && data.result.target === target && data.result[kind]) {
          setDraft(data.result[kind])
          setCandidate({ ...job, value: data.result[kind], change: data.result.story_change })
          reportRisk(true)
          setNotice(t(editing ? '剪辑候选待核对' : '声音候选待核对'))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : t(editing ? '剪辑设计受阻' : '声音设计受阻'), data.result?.text].join(' · '))
        }
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const submit = async () => {
    const value = { ...draft }
    for (const key of fields) value[key] = value[key]?.trim() ?? ''
    const taskId = candidate && fields.every(key => value[key] === candidate.value[key]) ? candidate.taskId : undefined
    if (await adopt({ statement: '', decisions: {}, ...plan?.direction, [kind]: { ...saved, [target]: value } }, taskId, excluded || undefined)) {
      setCandidate(undefined)
      advice.reset()
      setTarget('')
      setDraft(empty)
      reportRisk(false)
    }
  }
  const focus = useDesignFocus(kind, choose, busy, target)
  return <section ref={focus} tabIndex={-1} aria-label={t(editing ? '剪辑覆盖与切换' : '声音与留白')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t(editing ? '剪辑覆盖与切换' : '声音与留白')}</strong>
      {!target && <Button disabled={busy || !available.length} onClick={() => choose(available[0].id)}>{t(editing ? '编辑剪辑覆盖与切换' : '编辑声音与留白')}</Button>}
    </Space>
    <CueSummary plan={plan} />
    {rows.map(({ id, label, active }) => Object.prototype.hasOwnProperty.call(saved, id) && <div key={id}>
      <strong style={{ whiteSpace: 'pre-wrap' }}>{active ? t('已采用') : t('范围外')} · {label}</strong>
      {fields.map(key => saved[id][key] && <div key={key}>{t(labels[key])} · <span style={{ whiteSpace: 'pre-wrap' }}>{saved[id][key]}</span></div>)}
      {!editing && <span>{t('实际效果未知')}</span>}
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{t(editing ? '剪辑场次' : '声音位置')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <strong style={{ whiteSpace: 'pre-wrap' }}>{rows.find(row => row.id === target)?.label}</strong>
      <p>{t(editing ? '必要画面必填。常规衔接可留空。制作分段不代表切点，备选拍法不加入播放顺序。' : '声音层次与留白必填。按人物分别填写听觉与认知，留空表示未知。计划不改变剧本事实。')}</p>
      {editing && scene?.items.map(item => <div key={item.id}>{item.text}</div>)}
      {fields.map(key => <label key={key}>{t(labels[key])}
        <Input.TextArea aria-label={t(labels[key])} value={draft[key] ?? ''} disabled={busy} autoSize={{ minRows: 1, maxRows: 6 }}
          onChange={e => {
            const next = { ...draft, [key]: e.target.value }
            setDraft(next)
            reportRisk(dirty(next))
          }} />
      </label>)}
      {!saved[target] && !dirty(draft) && !candidate && <>
        {plan?.direction?.cues && <p>{t('同时读取所选范围的共用声画时机。')}</p>}
        <p>{t(editing ? '只查本场剧本、导演决定、表演、声音与相关要求。最多两次文本请求，费用未知。首次授权会保存方案，不生成镜头或成片。' : '只查本条剧本、人物位置、本场可听关系、导演决定与相关要求。最多两次文本请求，费用未知。首次授权会保存方案，不生成音频或其他媒体。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !available.some(row => row.id === target)}
          onClick={() => void generate()}>{t(editing ? '授权生成本场剪辑' : '授权生成本条声音')}</Button>
      </>}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      {candidate?.change && <div>
        <strong>{t('涉及剧情变化，请先决定。若要调整剧情，请回剧本处理。')}</strong>
        <p>{candidate.change}</p>
        <Checkbox checked={excluded} disabled={busy || stale} onChange={e => setExcluded(e.target.checked)}>
          {t('保留原剧情，排除这项建议')}
        </Checkbox>
      </div>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || !dirty(draft) || awaitingDecision || !draft[editing ? 'coverage' : 'layers']?.trim() || !available.some(row => row.id === target)}
          onClick={() => void submit()}>{t(editing ? '采用剪辑决定' : '采用声音决定')}</Button>
      </Space>
    </Space>}
  </section>
}
