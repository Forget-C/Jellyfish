import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { usePlanSuggestion } from './usePlanSuggestion'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, type PlanDirection, type PlanRead, type SoundDecision } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = {
  layers: '声音层次与留白', delivery: '语气、方向与清晰度', coverage: '跨段覆盖、打断与重叠',
  audience: '观众能听到', audible: '人物所在位置可听', heard: '人物实际听见',
  understood: '人物理解', believed: '人物相信', implementation: '计划实现',
}
const fields = Object.keys(labels) as (keyof SoundDecision)[]
const empty = { layers: '' }

/** 声音只补充拍法。对白和说话人始终直接取自方案采用的剧本。 */
export function ShootingSound({ scenes, order, plan, busy: saving, adopt, reportRisk, start, changed, draftKey }: {
  draftKey: string | null
  changed: boolean
  start: (target: string, requestId: string, redo: boolean, options: { sound: boolean; suggestion?: string }) =>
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
  const [draft, setDraft] = useState<SoundDecision>(empty)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [candidate, setCandidate] = useState<{ taskId: string; revision: number; sound: SoundDecision }>()
  const busy = saving || running
  const stale = candidate && (candidate.revision !== plan?.revision || changed)
  const sound = plan?.direction?.sound ?? {}
  const rows = scenes.flatMap((scene, index) => scene.items.map(item => {
    const speakers = scene.participants?.filter(p => item.participation?.[p.id]?.roles?.includes('speaker'))
      .map(p => p.name).join(' / ') || item.attributes?.speaker
    const label = [t('第 {{count}} 场', { count: index + 1 }), speakers, item.text].filter(Boolean).join(' · ')
    return { id: item.id, label, active: order.includes(scene.id) }
  }))
  const available = rows.filter(row => row.active)
  const dirty = (value: SoundDecision) => fields.some(key => (value[key] ?? '') !== (sound[target]?.[key] ?? ''))
  const direction = plan?.direction
  const scene = scenes.find(row => row.items.some(item => item.id === target))
  const relevant = [direction?.statement ?? '', ...[scene?.id ?? '', target].map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const choose = (key: string) => {
    if (dirty(draft) && !window.confirm(t('放弃未采用的声音决定？'))) return
    setCandidate(undefined)
    setNotice('')
    setRequestId(crypto.randomUUID())
    if (!key) advice.reset()
    setTarget(key)
    setDraft(sound[key] ?? empty)
    reportRisk(false)
  }
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, false, { sound: true, suggestion: advice.text })
      if (!job) throw new Error(t('启动声音任务失败'))
      advice.remember()
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequestId(crypto.randomUUID())
        if (data.status !== 'succeeded') setNotice(data.error || t('声音任务未完成'))
        else if (data.result?.status === 'candidate' && data.result.target === target && data.result.sound) {
          setDraft(data.result.sound)
          setCandidate({ ...job, sound: data.result.sound })
          reportRisk(true)
          setNotice(t('声音候选待核对'))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : t('声音设计受阻'), data.result?.text].join(' · '))
        }
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const submit = async () => {
    const value = { ...draft }
    for (const key of fields) value[key] = value[key]?.trim() ?? ''
    const taskId = candidate && fields.every(key => value[key] === candidate.sound[key]) ? candidate.taskId : undefined
    if (await adopt({ statement: '', decisions: {}, ...plan?.direction, sound: { ...sound, [target]: value } }, taskId)) {
      setCandidate(undefined)
      advice.reset()
      setTarget('')
      setDraft(empty)
      reportRisk(false)
    }
  }
  return <section aria-label={t('声音与留白')} style={{ marginBlock: 16, overflowWrap: 'anywhere' }}>
    <Space wrap>
      <strong>{t('声音与留白')}</strong>
      {!target && <Button disabled={busy || !available.length} onClick={() => choose(available[0].id)}>{t('编辑声音与留白')}</Button>}
    </Space>
    {rows.map(({ id, label, active }) => Object.prototype.hasOwnProperty.call(sound, id) && <div key={id}>
      <strong style={{ whiteSpace: 'pre-wrap' }}>{active ? t('已采用') : t('范围外')} · {label}</strong>
      {fields.map(key => sound[id][key] && <div key={key}>{t(labels[key])} · <span style={{ whiteSpace: 'pre-wrap' }}>{sound[id][key]}</span></div>)}
      <span>{t('实际效果未知')}</span>
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{t('声音位置')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <strong style={{ whiteSpace: 'pre-wrap' }}>{rows.find(row => row.id === target)?.label}</strong>
      <p>{t('声音层次与留白必填。按人物分别填写听觉与认知，留空表示未知。计划不改变剧本事实。')}</p>
      {fields.map(key => <label key={key}>{t(labels[key])}
        <Input.TextArea aria-label={t(labels[key])} value={draft[key] ?? ''} disabled={busy} autoSize={{ minRows: 1, maxRows: 6 }}
          onChange={e => {
            const next = { ...draft, [key]: e.target.value }
            setDraft(next)
            reportRisk(dirty(next))
          }} />
      </label>)}
      {!sound[target] && !dirty(draft) && !candidate && <>
        <p>{t('只查本条剧本、人物位置、导演决定与相关要求。最多两次文本请求，费用未知。首次授权会保存方案，不生成音频或其他媒体。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !available.some(row => row.id === target)}
          onClick={() => void generate()}>{t('授权生成本条声音')}</Button>
      </>}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || !dirty(draft) || !draft.layers.trim() || !available.some(row => row.id === target)}
          onClick={() => void submit()}>{t('采用声音决定')}</Button>
      </Space>
    </Space>}
  </section>
}
