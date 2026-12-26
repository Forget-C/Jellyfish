import { usePlanSuggestion } from './usePlanSuggestion'
import { Button, Input, Space } from 'antd'
import { useEffect, useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { FilmService, StudioEntitiesService, type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

type Place = { id: string; name: string; description: string }

/** 美术、摄影和人物表演共用授权与采用操作，仅美术可以额外选择项目场所。 */
export function ShootingArt({ camera = false, acting = false, draftKey, projectId, scenes, order, plan, busy: saving, adopt, reportRisk, start, changed }: {
  camera?: boolean
  acting?: boolean
  draftKey: string | null
  projectId: string
  scenes: PlanRead['structured_script']['scenes']
  order: string[]
  plan?: PlanRead | null
  busy: boolean
  changed: boolean
  start: (target: string, requestId: string, redo: boolean, options: { artPlace?: string; camera?: boolean; performance?: boolean; suggestion?: string }) =>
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
  const [candidate, setCandidate] = useState<{ taskId: string; revision: number; text: string; alternatives?: string[] }>()
  const busy = saving || running
  const stale = candidate && (candidate.revision !== plan?.revision || changed)
  const direction = plan?.direction
  const art = direction?.art ?? {}
  const artOnly = !acting && !camera
  const label = (index: number) => [t('第 {{count}} 场', { count: index + 1 }), scenes[index].location].filter(Boolean).join(' · ')
  const targets = scenes.flatMap((scene, index) => {
    if (!acting) return [{ id: scene.id, scene, label: label(index) }]
    return (scene.participants ?? []).flatMap((person, i) => {
      const items = scene.items.filter(item => item.participant_ids?.includes(person.id) &&
        item.participation?.[person.id]?.modes?.join() !== 'mentioned')
      if (!items.length) return []
      const voice = items.every(item => item.participation?.[person.id]?.modes?.includes('voice'))
      return [{ id: person.id, scene, label: [label(index), i + 1, person.name, person.position,
        voice && t('仅出声')].filter(Boolean).join(' · ') }]
    })
  })
  const available = targets.filter(row => order.includes(row.scene.id))
  const first = available.find(row => row.scene.id === order[0]) ?? available[0]
  const active = available.find(row => row.id === target)
  const rows = acting ? Object.fromEntries(Object.entries(direction?.performance ?? {}).map(([id, text]) => [id, { text }]))
    : camera ? direction?.camera ?? {} : art
  const ratio = plan?.requirements?.video_ratio?.trim() ?? ''
  const review = (id: string) => camera && !!direction?.camera?.[id] && direction.camera[id].video_ratio !== ratio
  const current = Object.prototype.hasOwnProperty.call(rows, target) ? rows[target] : undefined
  const originalPlace = camera || acting ? '' : art[target]?.place_id ?? ''
  const dirty = text !== (current?.text ?? '') || place !== originalPlace
  const scene = active?.scene
  const relevant = [direction?.statement ?? '', ...[scene?.id ?? '', ...scene?.items.map(item => item.id) ?? []].map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const choose = (key: string) => {
    if (dirty && !window.confirm((acting ? t('放弃此人未采用的表演决定？') : camera ? t('放弃本场未采用的摄影方向？') : t('放弃本场未采用的美术决定？')))) return
    setRequestId(crypto.randomUUID())
    setCandidate(undefined)
    if (!key) advice.reset()
    setTarget(key)
    setNotice('')
    setPlace(camera || acting ? '' : art[key]?.place_id ?? '')
    setText(rows[key]?.text ?? '')
    reportRisk(false)
  }
  const needPlaces = artOnly && (!!target || Object.values(art).some(row => row.place_id))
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
      const job = await start(target, requestId, !!current, { ...(acting ? { performance: true } : camera ? { camera: true } : { artPlace: place }), suggestion: advice.text })
      if (!job) throw new Error((acting ? t('启动表演任务失败') : camera ? t('启动摄影任务失败') : t('启动美术任务失败')))
      advice.remember()
      for (;;) {
        const { data } = await FilmService.getTaskResultApiV1FilmTasksTaskIdResultGet({ taskId: job.taskId })
        if (!data) throw new Error(t('读取任务失败'))
        if (data.status === 'queued' || data.status === 'running') {
          await new Promise(resolve => window.setTimeout(resolve, 900))
          continue
        }
        setRequestId(crypto.randomUUID())
        if (data.status !== 'succeeded') setNotice(data.error || (acting ? t('表演任务未完成') : camera ? t('摄影任务未完成') : t('美术任务未完成')))
        else if (data.result?.status === 'candidate' && data.result.target === target) {
          setText(data.result.text)
          setCandidate({ ...job, text: data.result.text, alternatives: data.result.alternatives })
          reportRisk(true)
          setNotice((acting ? t('表演候选待核对') : camera ? t('摄影候选待核对') : t('美术候选待核对')))
        } else {
          setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : (acting ? t('表演设计受阻') : camera ? t('摄影设计受阻') : t('美术设计受阻')), data.result?.text].join(' · '))
        }
        break
      }
    } catch (error) { setNotice(apiErrorMessage(error)) }
    finally { setRunning(false) }
  }
  const submit = async () => {
    const next = acting
      ? { performance: { ...direction?.performance, [target]: text.trim() } }
      : camera
      ? { camera: { ...direction?.camera, [target]: { video_ratio: ratio, text: text.trim() } } }
      : { spaces: direction?.spaces?.map(row => row.targets.includes(target) ? { ...row, conflict: true } : row),
        art: { ...art, [target]: { place_id: place, text: text.trim() } } }
    if (await adopt({ statement: '', decisions: {}, ...direction, ...next }, text === candidate?.text ? candidate.taskId : undefined)) {
      reportRisk(false)
      setCandidate(undefined)
      advice.reset()
      setTarget('')
      setText('')
      setPlace('')
    }
  }
  const heading = acting ? t('人物表演') : camera ? t('摄影方向') : t('美术与环境')
  if (acting && !targets.length) return null
  return <section aria-label={heading} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{heading}</strong>
      {!target && <Button disabled={busy || !first} onClick={() => first && choose(first.id)}>{acting ? t('编辑人物表演') : camera ? t('编辑摄影方向') : t('编辑美术与环境')}</Button>}
    </Space>
    {targets.map(({ id, label, scene }) => Object.prototype.hasOwnProperty.call(rows, id) && <div key={id}>
      <strong>{order.includes(scene.id) ? t('已采用') : t('范围外')} · {label}</strong>
      {artOnly && art[id].place_id && <> · {t('项目场所')} · {places.find(row => row.id === art[id].place_id)?.name ?? art[id].place_id}</>}
      <p>{rows[id].text}</p>
      {review(id) && order.includes(id) && <p role="status">{t('画幅已变，请复查构图、人物位置和画面覆盖')}</p>}
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{acting ? t('表演参与者') : camera ? t('摄影场次') : t('美术场次')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {artOnly && <label>{t('项目场所')}
        <select style={{ width: '100%', minHeight: 36 }} value={place} disabled={busy || !!candidate}
          onChange={e => { setPlace(e.target.value); setRequestId(crypto.randomUUID()); reportRisk(true) }}>
          <option value="">{t('仅用文字设计')}</option>
          {place && !selected && <option value={place}>{place} · {t('待核实')}</option>}
          {places.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>}
      {selected?.description && <span>{selected.description}</span>}
      {camera && <span>{[ratio, plan?.requirements?.cinematography_requirements].filter(Boolean).join(' · ')}</span>}
      <Input.TextArea aria-label={acting ? t('本场表演决定') : camera ? t('本场摄影方向') : t('本场美术决定')} value={text} autoSize={{ minRows: 3, maxRows: 10 }}
        placeholder={acting ? t('写下人物当时所知、目标、阻碍和临场反应') : camera ? t('写下构图、机位、运动、焦点、光影和限制') : t('写下陈设、材质、光源位置、本场变化和待核实项')} disabled={busy}
        onChange={e => { setText(e.target.value); reportRisk(e.target.value !== (current?.text ?? '') || place !== originalPlace) }} />
      {(camera || acting ? !dirty : !current && !text) && !candidate && <>
        <p>{acting ? t('只查本场剧本、导演决定、表演要求、节奏和已采用的美术与共享空间文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成媒体。') : camera ? t('只查本场剧本、导演决定、画幅与摄影要求、风格、对象及已采用的美术、走位与共享空间文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成图片或视频。') : t('只查本场剧本、导演决定、方案风格、制作对象和选定场所文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成图片或视频。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !active || (!!place && !selected)}
          onClick={() => void generate()}>{acting ? current ? t('授权重做人物表演') : t('授权生成人物表演') : camera ? current ? t('授权重做本场摄影') : t('授权生成本场摄影') : t('授权生成本场美术')}</Button>
      </>}
      {acting && candidate?.alternatives?.map(option => <p key={option}>{t('可选演绎（不随决定采用）')} · {option}</p>)}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || ((camera || acting) && changed) || (!dirty && !review(target)) || !text.trim() || !active || (!!place && !selected)}
          onClick={() => void submit()}>{acting ? t('采用表演决定') : camera ? t('采用摄影方向') : t('采用美术决定')}</Button>
      </Space>
    </Space>}
  </section>
}
