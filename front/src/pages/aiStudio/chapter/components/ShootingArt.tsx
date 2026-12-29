import { PlanAssistant } from './PlanAssistant'
import { confirmPlanDiscard } from './confirmPlanDiscard'
import { usePlanTask } from './usePlanTask'
import { ProjectPlaceSelect } from './ProjectPlaceSelect'
import { useProjectPlaces } from './useProjectPlaces'
import { useDesignFocus } from './designFocus'
import { CueSummary } from './ShootingCues'
import { TextComparison } from '../../../../components/TextComparison'
import { usePlanSuggestion } from './usePlanSuggestion'
import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { apiErrorMessage } from '../../../../services/apiErrorMessage'
import { type PlanDirection, type PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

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
  start: (target: string, requestId: string, redo: boolean, options: { revealCheck?: boolean; coordinateFrom?: string; artPlace?: string; camera?: boolean; performance?: boolean; suggestion?: string }) =>
    Promise<{ taskId: string; revision: number } | null | undefined>
  adopt: (direction: PlanDirection, taskId?: string) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [progress, setProgress] = useState<'queued' | 'running'>()
  const waitForTask = usePlanTask(setProgress)
  const [target, setTarget] = useState('')
  const [place, setPlace] = useState('')
  const [text, setText] = useState('')
  const [assistantTask, setAssistantTask] = useState('')
  const [notice, setNotice] = useState('')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [running, setRunning] = useState(false)
  const [blocked, setBlocked] = useState<{ taskId: string; suggestion: string; problem: string }>()
  const [reveal, setReveal] = useState<{ conflict: string; risk: string; hint: string; reference: string; impact: string }>()
  const [review, setReview] = useState<{ staging: string; director: string; impact: string; alternative: string; recommendation: string; excerpt: string; problem: string }>()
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
  const ratioChanged = (id: string) => camera && !!direction?.camera?.[id] && direction.camera[id].video_ratio !== ratio
  const current = Object.prototype.hasOwnProperty.call(rows, target) ? rows[target] : undefined
  const originalPlace = camera || acting ? '' : art[target]?.place_id ?? ''
  const dirty = text !== (current?.text ?? '') || place !== originalPlace
  const scene = active?.scene
  const relevant = [direction?.statement ?? '', ...[scene?.id ?? '', ...scene?.items.map(item => item.id) ?? []].map(id =>
    direction?.decisions?.[id] || direction?.shared?.find(group => group.targets.includes(id))?.text || '')].filter(Boolean)
  const advice = usePlanSuggestion(draftKey, target, relevant, busy, () => setRequestId(crypto.randomUUID()))
  const choose = async (key: string) => {
    if (dirty && !await confirmPlanDiscard((acting ? t('放弃此人未采用的表演决定？') : camera ? t('放弃本场未采用的摄影方向？') : t('放弃本场未采用的美术决定？')))) return
    setRequestId(crypto.randomUUID())
    setCandidate(undefined)
    setReveal(undefined)
    setReview(undefined)
    setBlocked(undefined)
    if (!key) advice.reset()
    setAssistantTask('')
    setTarget(key)
    setNotice('')
    setPlace(camera || acting ? '' : art[key]?.place_id ?? '')
    setText(rows[key]?.text ?? '')
    reportRisk(false)
  }
  const needPlaces = artOnly && (!!target || Object.values(art).some(row => row.place_id))
  const places = useProjectPlaces(projectId, needPlaces, setNotice)
  const selected = places.find(row => row.id === place)
  const generate = async (coordinateFrom?: string, revealCheck = false) => {
    setAssistantTask('')
    setProgress(undefined)
    setRunning(true)
    setReveal(undefined)
    if (!coordinateFrom) {
      setBlocked(undefined)
      setNotice('')
    }
    try {
      const job = await start(target, requestId, !!current, { ...(acting ? { performance: true } : camera ? { camera: true, coordinateFrom, revealCheck } : { artPlace: place }), suggestion: advice.text })
      if (!job) throw new Error((acting ? t('启动表演任务失败') : camera ? t('启动摄影任务失败') : t('启动美术任务失败')))
      if (!acting) setAssistantTask(job.taskId)
      advice.remember()
      const data = await waitForTask(job.taskId)
      if (!data) return
      setRequestId(crypto.randomUUID())
      if (data.status === 'succeeded') {
        setReveal(data.result?.reveal)
        setBlocked(camera && !revealCheck && !coordinateFrom && data.result?.status === 'blocked' &&
          scene?.items.some(item => direction?.blocking?.[item.id]) ? { taskId: job.taskId, suggestion: advice.text, problem: data.result.text } : undefined)
        setReview(data.result?.review ? { ...data.result.review, excerpt: data.result.excerpt, problem: blocked?.problem } : undefined)
      }
      if (data.status !== 'succeeded') setNotice(data.error || (acting ? t('表演任务未完成') : camera ? t('摄影任务未完成') : t('美术任务未完成')))
      else if (data.result?.status === 'candidate' && data.result.target === target) {
        if (!coordinateFrom && !revealCheck) setText(data.result.text)
        setCandidate({ ...job, text: data.result.text, alternatives: data.result.alternatives })
        reportRisk(true)
        setNotice((acting ? t('表演候选待核对') : camera ? t('摄影候选待核对') : t('美术候选待核对')))
      } else {
        setNotice([data.result?.status === 'unnecessary' ? t('无需设计') : (acting ? t('表演设计受阻') : camera ? t('摄影设计受阻') : t('美术设计受阻')), data.result?.text].join(' · '))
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
      setReveal(undefined)
      setReview(undefined)
      setBlocked(undefined)
      advice.reset()
      setAssistantTask('')
      setTarget('')
      setText('')
      setPlace('')
    }
  }
  const heading = acting ? t('人物表演') : camera ? t('摄影方向') : t('美术与环境')
  const focus = useDesignFocus(acting ? 'performance' : camera ? 'camera' : 'art', choose, busy, target)
  if (acting && !targets.length) return null
  return <section ref={focus} tabIndex={-1} aria-label={heading} style={{ marginBlock: 16 }}>
    <Space wrap>
      <strong>{heading}</strong>
      {!target && <Button disabled={busy || !first} onClick={() => first && choose(first.id)}>{acting ? t('编辑人物表演') : camera ? t('编辑摄影方向') : t('编辑美术与环境')}</Button>}
    </Space>
    {!acting && plan && <PlanAssistant projectId={projectId} key={plan.id} plan={plan}
      designAction={canPrepare => active && (canPrepare || assistantTask) && <section aria-label={camera ? t('助手单场摄影') : t('助手单场美术')}>
        {assistantTask && <p>{camera ? t('已受理本场摄影') : t('已受理本场美术')} · {assistantTask}</p>}
        {assistantTask && <p role="status" data-design-receipt={assistantTask}>{active.label} · {!current && <>{t('缺项')} · </>}
          {running ? progress && t(progress === 'queued' ? '已排队' : '正在执行') : stale ? t('依据已变化，仅可比较') : notice}
        </p>}
        {canPrepare && !current && !dirty && !candidate && !review && !reveal && <>
          <p>{active.label} · {camera
            ? t('复用本场已采用剧本、导演决定、画幅与摄影要求、风格、对象、美术、走位与共享空间文字。最多两次文本请求，费用未知。停在候选核对，不生成媒体、不继续其他场次。')
            : t('复用本场已采用剧本、导演决定、方案风格与制作对象文字，不引用项目场所。最多两次文本请求，费用未知。停在候选核对，不生成媒体、不继续其他场次。')}</p>
          {advice.text && <p>{t('本次生成建议')} · {advice.text}</p>}
          <Button disabled={busy || changed} onClick={() => void generate()}>
            {camera ? t('授权助手补本场摄影') : t('授权助手补本场美术')}
          </Button>
        </>}
      </section>}
      department={camera ? 'camera' : 'art'} target={target} choose={choose} order={order} />}
    {acting && <CueSummary plan={plan} />}
    {targets.map(({ id, label, scene }) => Object.prototype.hasOwnProperty.call(rows, id) && <div key={id}>
      <strong>{order.includes(scene.id) ? t('已采用') : t('范围外')} · {label}</strong>
      {artOnly && art[id].place_id && <> · {t('项目场所')} · {places.find(row => row.id === art[id].place_id)?.name ?? art[id].place_id}</>}
      <p>{rows[id].text}</p>
      {ratioChanged(id) && order.includes(id) && <p role="status">{t('画幅已变，请复查构图、人物位置和画面覆盖')}</p>}
    </div>)}
    {target && <Space direction="vertical" style={{ width: '100%', marginBlock: 8 }}>
      <label>{acting ? t('表演参与者') : camera ? t('摄影场次') : t('美术场次')}
        <select style={{ width: '100%', minHeight: 36 }} value={target} disabled={busy} onChange={e => choose(e.target.value)}>
          {available.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {artOnly && <ProjectPlaceSelect places={places} place={place} disabled={busy || !!candidate}
        onChange={id => { setPlace(id); setRequestId(crypto.randomUUID()); reportRisk(true) }} />}
      {camera && <span>{[ratio, plan?.requirements?.cinematography_requirements].filter(Boolean).join(' · ')}</span>}
      <Input.TextArea aria-label={acting ? t('本场表演决定') : camera ? t('本场摄影方向') : t('本场美术决定')} value={text} autoSize={{ minRows: 3, maxRows: 10 }}
        readOnly={!!review || !!reveal} placeholder={acting ? t('写下人物当时所知、目标、阻碍和临场反应') : camera ? t('写下构图、机位、运动、焦点、光影和限制') : t('写下陈设、材质、光源位置、本场变化和待核实项')} disabled={busy}
        onChange={e => { setText(e.target.value); reportRisk(e.target.value !== (current?.text ?? '') || place !== originalPlace) }} />
      {(camera || acting ? !dirty : !current && !text) && !candidate && !review && !reveal && <>
        {acting && plan?.direction?.cues && <p>{t('同时读取所选范围的共用声画时机。')}</p>}
        <p>{acting ? t('只查本场剧本、导演决定、表演要求、节奏和已采用的美术与共享空间文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成媒体。') : camera ? t('只查本场剧本、导演决定、画幅与摄影要求、风格、对象及已采用的美术、走位与共享空间文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成图片或视频。') : t('只查本场剧本、导演决定、方案风格、制作对象和选定场所文字。最多两次文本请求，费用未知。首次授权会保存方案，不生成图片或视频。')}</p>
        {advice.field}
        <Button loading={running} disabled={busy || changed || !active || (!!place && !selected)}
          onClick={() => void generate()}>{acting ? current ? t('授权重做人物表演') : t('授权生成人物表演') : camera ? current ? t('授权重做本场摄影') : t('授权生成本场摄影') : t('授权生成本场美术')}</Button>
        {camera && <>
          <p>{t('核对揭示时另读本场声音、剪辑和参考用途文字，不发送图片。只可采用摄影调整。')}</p>
          <Button disabled={busy || changed || !active} loading={running}
            onClick={() => void generate(undefined, true)}>{t('授权跨专业揭示核对')}</Button>
        </>}
      </>}
      {reveal && <div style={{ overflowWrap: 'anywhere' }}>
        <strong>{t('仅核对计划，实际效果未知')}</strong>
        <p>{t('明确冲突')} · {reveal.conflict}</p>
        <p>{t('潜在风险')} · {reveal.risk}</p>
        <p>{t('有意暗示')} · {reveal.hint}</p>
        <p>{t('参考用途')} · {reveal.reference}</p>
        <p>{t('影响')} · {reveal.impact}</p>
      </div>}
      {blocked && !dirty && blocked.suggestion === advice.text && <>
        <p>{t('仅核对本场冲突、已试办法和有效依据。追加最多两次文本请求，费用未知。')}</p>
        <Button disabled={busy || changed || !active} loading={running}
          onClick={() => void generate(blocked.taskId)}>{t('授权调度与导演协调')}</Button>
      </>}
      {review && <div style={{ overflowWrap: 'anywhere' }}>
        <strong>{review.excerpt}</strong>
        <p>{review.problem}</p>
        <p>{t('调度建议')} · {review.staging}</p>
        <p>{t('导演取舍')} · {review.director}</p>
        <p>{t('影响')} · {review.impact}</p>
        <p>{t('其他办法')} · {review.alternative}</p>
        <p>{t('推荐')} · {review.recommendation}</p>
        <p>{t('仅可采用本场摄影。剧情、揭示、演员、人工决定与额外费用需另行确认。')}</p>
      </div>}
      {(review || reveal) && <div style={{ overflowWrap: 'anywhere' }}>
        {candidate && <TextComparison compact title={t('摄影取舍')} beforeLabel={t('当前')} afterLabel={t('候选')}
          state={{ before: current?.text ?? '', after: candidate.text }} />}
        <Space wrap>
          <Button disabled={busy || dirty} onClick={() => choose('')}>{t('保留现有决定')}</Button>
          {candidate && <Button disabled={busy || stale || dirty} onClick={() => setText(candidate.text)}>{t('选择协调后的摄影方向')}</Button>}
        </Space>
      </div>}
      {acting && candidate?.alternatives?.map(option => <p key={option}>{t('可选演绎（不随决定采用）')} · {option}</p>)}
      {notice && <span role="status">{stale ? t('依据已变化，仅可比较') : notice}</span>}
      <Space wrap>
        <Button disabled={busy} onClick={() => choose('')}>{t('取消编辑')}</Button>
        <Button type="primary" disabled={busy || stale || ((!!review || !!reveal) && !dirty) || ((camera || acting) && changed) || (!dirty && !ratioChanged(target)) || !text.trim() || !active || (!!place && !selected)}
          onClick={() => void submit()}>{acting ? t('采用表演决定') : camera ? t('采用摄影方向') : t('采用美术决定')}</Button>
      </Space>
    </Space>}
  </section>
}
