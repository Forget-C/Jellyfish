import { usePlanSuggestion } from './usePlanSuggestion'
import { Button, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, StudioEntitiesService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Place = { id: string; name: string; description: string }

/** 直接引用项目场所，临时布置只随所选场次保存。 */
export function ShootingArt({ draftKey, projectId, scenes, order, plan, busy: saving, adopt, reportRisk, start, changed }: {
  draftKey: string | null
  projectId: string
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  plan?: PlanRead | null
  busy: boolean
  changed: boolean
  start: (target: string, requestId: string, redo: boolean, options: { artPlace: string; suggestion?: string }) =>
    Promise<{ taskId: string; revision: number } | null | undefined>
  adopt: (direction: PlanDirection, taskId?: string) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [target, setTarget] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [place, setPlace] = useState('')
  const [text, setText] = useState('')
  const [notice, setNotice] = useState('')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [running, setRunning] = useState(false)
  const [candidate, setCandidate] = useState<{ taskId: string; revision: number; text: string }>()
  const busy = saving || running
  const stale = candidate && (candidate.revision !== plan?.revision || changed)
  const direction = plan?.direction
  const art = direction?.art ?? {}
  const current = Object.prototype.hasOwnProperty.call(art, target) ? art[target] : undefined
  const scene = scenes.find(row => row.id === target)
  const relevant = [direction?.statement ?? '', ...[target, ...scene?.items.map(item => item.id) ?? []].map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const dirty = text !== (current?.text ?? '') || place !== (current?.place_id ?? '')
  const choose = (key: string) => {
    if (dirty && !window.confirm(t('放弃本场未采用的美术决定？'))) return
    setRequestId(crypto.randomUUID())
    setCandidate(undefined)
    if (!key) advice.reset()
    setTarget(key)
    setNotice('')
    setPlace(art[key]?.place_id ?? '')
    setText(art[key]?.text ?? '')
    reportRisk(false)
  }
  const needPlaces = !!target || Object.values(art).some(row => row.place_id)
  useEffect(() => {
    if (!needPlaces) return
    let active = true
    const load = async () => {
      const rows: Place[] = []
      for (let page = 1; active; page++) {
        const { data } = await StudioEntitiesService.listEntitiesApiV1StudioEntitiesEntityTypeGet({
          projectId, entityType: 'scene', page, pageSize: 50,
        })
        if (!data) throw new Error(t('读取场所失败'))
        rows.push(...data.items.map(({ id, name, description }) => ({ id, name, description })))
        if (page >= data.pagination.max_page) break
      }
      if (active) setPlaces(rows)
    }
    void load().catch(error => { if (active) setNotice(apiErrorMessage(error)) })
    return () => { active = false }
  }, [needPlaces, projectId, t])
  const selected = places.find(row => row.id === place)
  const generate = async () => {
    setRunning(true)
    setNotice('')
    try {
      const job = await start(target, requestId, false, { artPlace: place, suggestion: advice.text })
      if (!job) throw new Error(t('启动美术任务失败'))
      advice.remember()
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequestId(crypto.randomUUID())
        if (data.status !== 'succeeded') setNotice(data.error || t('美术任务未完成'))
        else if (data.result?.status === 'candidate' && data.result.target === target) {
          setText(data.result.text)
          setCandidate({ ...job, text: data.result.text })
          reportRisk(true)
          setNotice(t('美术候选待核对'))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : t('美术设计受阻'), data.result?.text].join(' · '))
        }
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const submit = async () => {
    const next = { ...art, [target]: { place_id: place, text: text.trim() } }
    if (await adopt({ statement: '', decisions: {}, ...direction, art: next }, text === candidate?.text ? candidate.taskId : undefined)) {
      reportRisk(false)
      setCandidate(undefined)
      advice.reset()
      setTarget('')
      setText('')
      setPlace('')
    }
  }
  const label = (index: number) => [t('第 {{count}} 场', { count: index + 1 }), scenes[index].location].filter(Boolean).join(' · ')
  return <section aria-label={t('美术与环境')} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{t('美术与环境')}</strong>
      {!target && <Button disabled={busy || !order.length} onClick={() => choose(order[0])}>{t('编辑美术与环境')}</Button>}
    </Space>
    {scenes.map(({ id }, index) => Object.prototype.hasOwnProperty.call(art, id) && <div key={id}>
      <strong>{order.includes(id) ? t('已采用') : t('范围外')} · {label(index)}</strong>
      {art[id].place_id && <> · {t('项目场所')} · {places.find(row => row.id === art[id].place_id)?.name ?? art[id].place_id}</>}
      <p>{art[id].text}</p>
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{t('美术场次')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {scenes.map(({ id }, index) => order.includes(id) && <option key={id} value={id}>{label(index)}</option>)}
        </select>
      </label>
      <label>{t('项目场所')}
        <select style={{ width: '100%', minHeight: 36 }} value={place} disabled={busy || !!candidate}
          onChange={e => { setPlace(e.target.value); setRequestId(crypto.randomUUID()); reportRisk(true) }}>
          <option value="">{t('仅用文字设计')}</option>
          {place && !selected && <option value={place}>{place} · {t('待核实')}</option>}
          {places.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      {selected?.description && <span>{selected.description}</span>}
      <Input.TextArea aria-label={t('本场美术决定')} value={text} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={t('写下陈设、材质、光源位置、本场变化和待核实项')} disabled={busy}
        onChange={e => { setText(e.target.value); reportRisk(e.target.value !== (current?.text ?? '') || place !== (current?.place_id ?? '')) }} />
      {!current && !text && !candidate && <>
        <p>{t('只查本场剧本、导演决定、方案风格、制作对象和选定场所文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成图片或视频。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !order.includes(target) || (!!place && !selected)}
          onClick={() => void generate()}>{t('授权生成本场美术')}</Button>
      </>}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || !dirty || !text.trim() || !order.includes(target) || (!!place && !selected)}
          onClick={() => void submit()}>{t('采用美术决定')}</Button>
      </Space>
    </Space>}
  </section>
}
