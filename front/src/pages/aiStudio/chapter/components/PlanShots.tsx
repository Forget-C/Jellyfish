import { DeliveryScopeImpact } from './DeliveryScopeImpact'
import { ScriptLink, ShotLink } from './PlanLocation'
import { usePlanDraft } from './planDraft'
import { ProductionImpact } from './ProductionImpact'
import { PromptImpact } from './PromptImpact'
import { ShotStill } from './ShotStill'
import { ShotVideo } from './ShotVideo'
import { ShotMerge } from './ShotMerge'
import { ShotSplit, SplitOrigin } from './ShotSplit'
import { ShotBeats } from './ShotBeats'
import { ShotStagingFields, stagingForSave } from './ShotStagingFields'
import { OriginalShots, originalItems } from './OriginalShots'
import { Button, Input, Popconfirm, Space } from 'antd'
import { ShotDesigns, type ShotDesignProps } from './ShotDesigns'
import type { ShotChange } from './ShootingPlanName'
import { useDesignFocus } from './designFocus'
import { useLayoutEffect, useRef, useState } from 'react'
import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = { intent: '创作意图', picture: '画面', sound: '声音', technique: '拍法' } as const
const fields = Object.keys(labels) as Array<keyof typeof labels>

/** 正式镜头只取自保存回执。重复提交同一稿沿用镜头编号。 */
export function PlanShots({ draftKey, writable, projectId, plan, busy: blocked, save, reportRisk, apply, locate, navigatingDisabled }: ShotDesignProps & {
  plan: PlanRead
  draftKey: string | null
  writable: boolean
  projectId: string
  busy: boolean
  save: (change: ShotChange) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [applying, setApplying] = useState<string>()
  const [draft, setDraft] = useState<PlanShot>()
  const [saving, setSaving] = useState(false)
  const generation = useRef(0)
  const [position, setPosition] = useState<number>()
  // 方案一次只打开一个镜头表单，保留稳定编号和插入位置，不能按重排后的镜号恢复。
  const { restored, failed, persist } = usePlanDraft<{
    shot: PlanShot; position?: number; revision: number; editing: boolean
  }>(draftKey && draftKey + 'manual-shot', value =>
    Number.isInteger(value?.revision) && typeof value.editing === 'boolean' &&
    typeof value.shot?.id === 'string' && Array.isArray(value.shot.item_ids) &&
    typeof value.shot.intent === 'string' && typeof value.shot.technique === 'string')
  const [pending, setPending] = useState(restored)
  const busy = blocked || !!pending
  const [operation, setOperation] = useState<{ kind: 'split' | 'merge'; id: string }>()
  const [checked, setChecked] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const [filter, setFilter] = useState('')
  const [destination, setDestination] = useState<string>()
  const [excerpt, setExcerpt] = useState<{ id: string; origin: HTMLElement }>()
  const excerptRef = useRef<HTMLElement>(null)
  useDesignFocus('script-item', id => {
    setVisit(undefined)
    if (document.activeElement instanceof HTMLElement) setExcerpt({ id, origin: document.activeElement })
  }, false, '')
  useLayoutEffect(() => {
    if (excerpt) {
      excerptRef.current?.focus()
      excerptRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [excerpt])
  const [visit, setVisit] = useState<{ id: string; origin: HTMLElement; filter: string }>()
  const [promptId, setPromptId] = useState<string>()
  useDesignFocus('shot', (id, prompt) => {
    setExcerpt(undefined)
    setPromptId(prompt)
    const origin = document.activeElement
    if (origin instanceof HTMLElement) setVisit({ id, origin, filter })
    setFilter('')
    setDestination(id)
  }, false, '')
  useLayoutEffect(() => {
    if (!destination) return
    const article = document.getElementById('plan-shot-' + destination)
    const prompt = promptId && document.getElementById(promptId)
    const target = prompt && article?.contains(prompt) ? prompt : article
    target?.focus()
    target?.scrollIntoView({ block: 'center' })
    setDestination(undefined)
  }, [destination, promptId])
  const neighbor = (id: string) => {
    if (!visit) return
    setPromptId(undefined)
    setVisit({ ...visit, id })
    setDestination(id)
  }
  const shots = plan.shots ?? []
  const total = Number(shots.reduce((sum, shot) => sum + shot.duration, 0).toFixed(9))
  const exact = plan.requirements?.timings?.['']?.exact
  const editing = draft && shots.some(row => row.id === draft.id)
  const mapped = draft && originalItems(plan, draft)
  const move = (shot: PlanShot, index: number, offset: number) => {
    const label = t(offset < 0 ? '上移' : '下移')
    const next = shots[index + offset]
    const disabled = busy || !!filter || !next
    const confirm = shots.some(row => originalItems(plan, row).length)
    const perform = () => save({ move_shot: shot.id, shot_position: index + offset + 1, confirm_original: confirm })
    return confirm && next ? <Popconfirm title={t('确认调整原稿顺序')}
      description={t('第 {{count}} 镜', { count: index + 1 }) + ' ↔ ' + t('第 {{count}} 镜', { count: index + offset + 1 })}
      onConfirm={perform} disabled={disabled}><Button aria-label={label} disabled={disabled}>{label}</Button></Popconfirm>
      : <Button aria-label={label} disabled={disabled} onClick={() => void perform()}>{label}</Button>
  }
  const start = (at?: number) => {
    setFilter('')
    setPosition(at)
    setDraft({ id: crypto.randomUUID(), item_ids: [], intent: '', technique: '', duration: 0,
      original_number: null, limit_seconds: null })
  }
  const timing = (shot: PlanShot) => typeof shot.limit_seconds === 'number' && <>
    {' · '}{t('时限秒数')} {shot.limit_seconds}
    {shot.duration > shot.limit_seconds && <strong role="alert">{t('超出时限')}</strong>}
  </>
  const positions = plan.structured_script.scenes.flatMap((scene, n) => scene.items.map((item, i) => ({
    id: item.id, content: item.text, story: scene.story_time, order: plan.shooting_order.indexOf(scene.id) + 1, scene: scene.id, text: t('第 {{count}} 场', { count: n + 1 }) + ' · ' + (i + 1) + ' · ' + item.text,
  })))
  const anchor = positions.findIndex(row => row.id === excerpt?.id)
  const options = positions.filter(row => plan.shooting_order.includes(row.scene))
  const source = (id: string, shot: PlanShot) => {
    const position = positions.find(row => row.id === id)
    if (!position) return null
    const camera = plan.direction?.camera?.[position.scene]
    const changed = plan.design_reviews?.camera?.[position.scene]?.length ||
      camera?.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
    const range = shot.source_ranges?.[id]
    return <p key={id}>{position.text}
      {position.story && <> · {t('剧情时间')} · {position.story}</>}
      {position.order > 0 && <> · {t('计划拍摄顺序')} · {position.order}</>}
      {range && <><br />{t('声画范围')} · {range.scope}
        {range.handoff && <> · {t('交接位置')} · {range.handoff}</>}</>}
      {camera && <><br />{t('摄影方向')} · {camera.text} {changed && t('待核对')}</>}
      <Button size="small" disabled={busy || navigatingDisabled || !!draft || !!applying || !!operation || !!deleting}
        onClick={() => locate({ part: 'objects', target: id })}>{t('核对本镜制作对象')}</Button>
    </p>
  }
  const update = (change: Partial<PlanShot>) => {
    generation.current++
    if (!draft) return
    const shot = { ...draft, ...change }
    setDraft(shot)
    persist({ shot, position, revision: plan.revision, editing: !!editing })
    reportRisk(true)
  }
  const rangeChange = (id: string, change: { scope?: string; handoff?: string }) => {
    const ranges = draft?.source_ranges
    update({ source_ranges: { ...ranges, [id]: { scope: '', ...ranges?.[id], ...change } } })
  }
  const submit = async () => {
    if (!draft) return
    const shot = { ...draft }
    shot.source_ranges = Object.fromEntries(draft.item_ids.flatMap((id, index) => {
      const range = draft.source_ranges?.[id]
      return range?.scope?.trim() ? [[id, { scope: range.scope.trim(), handoff: index < draft.item_ids.length - 1 ? range.handoff?.trim() ?? '' : '' }]] : []
    }))
    if (draft.staging) shot.staging = stagingForSave(draft.staging)
    for (const field of fields) shot[field] = draft[field]?.trim() ?? ''
    if (!Object.keys(shot.source_ranges).length) delete shot.source_ranges
    shot.original_number = shot.original_number?.trim() || null
    if (mapped?.length && !editing) shot.original_number = mapped[0].attributes?.shot_number ?? null
    const submitted = generation.current
    setSaving(true)
    const ok = await save({ confirm_original: !!mapped?.length, ...(editing ? { edit_shot: shot } : { add_shot: shot, shot_position: position }) })
    setSaving(false)
    if (ok && submitted === generation.current) {
      persist()
      reportRisk(false)
      setDraft(undefined)
    }
  }
  return <section aria-label={t('文字分镜')}>
    <h4>{t('文字分镜')} · {plan.shots?.length ?? 0}</h4>
    {failed && writable && <p role="alert">{t('镜头暂存失败，请先保存或复制输入')}</p>}
    {pending && writable && <div>
      <p>{t('镜头输入待核对')} · {t('方案修订')} {pending.revision} · {pending.shot.id}</p>
      {fields.map(field => <p key={field}>{t(labels[field])} · {pending.shot[field]}</p>)}
      {pending.revision !== plan.revision && <p>{t('方案已更新，请重新核对')}</p>}
      <Button disabled={blocked || (pending.editing && !shots.some(row => row.id === pending.shot.id))}
        onClick={() => {
          setDraft(pending.shot)
          setPosition(pending.position)
          setPending(undefined)
          reportRisk(true)
        }}>{t('恢复镜头输入')}</Button>
      <Button disabled={blocked} onClick={() => { persist(); setPending(undefined) }}>{t('放弃镜头暂存')}</Button>
    </div>}
    <ProductionImpact plan={plan} />
    <PromptImpact plan={plan} />
    <OriginalShots plan={plan} disabled={busy || !!draft || !!operation || !!deleting || !!applying}
      start={(shot, at) => { setFilter(''); setDraft(shot); setPosition(at); reportRisk(true) }} />
    {!!plan.shot_issues?.length && <section aria-label={t('分镜规则核对')}>
      <details>
        <summary>{t('分镜规则核对')} · {plan.shot_issues.length}</summary>
        {plan.shot_issues.map((item, i) => <p key={i} style={{ overflowWrap: 'anywhere' }}>
          <strong>{item.review ? t('待核对') : t('存在冲突')} · {t(item.reason)}</strong>
          {' · '}{positions.find(row => row.id === item.target)?.text ?? (item.target || t('明确总时长'))}
          <ScriptLink id={item.target} plan={plan} locate={locate} />
          {item.shot_ids.map(id => <ShotLink key={id} id={id} plan={plan} locate={locate} />)}
          <br />{item.impact} · {t(item.next_step)}
        </p>)}
      </details>
    </section>}
    {!!shots.length && <p>
      {t('分镜预计合计')} · {total} {t('秒')}
      {typeof exact === 'number' && <> · {t('明确总时长')} · {exact} {t('秒')}
        {total !== exact && <strong role="alert">{t('待核对')}</strong>}</>}
    </p>}
    {excerpt && <section ref={excerptRef} tabIndex={-1} aria-label={t('剧本位置')}>
      {anchor < 0 ? t('原设计位置已变化，请在当前方案中重新选择。') :
        positions.slice(Math.max(0, anchor - 1), anchor + 2).map(row =>
          <p key={row.id}>{row.id === excerpt.id ? <mark>{row.content}</mark> : row.text}</p>)}
      <Button size="small" onClick={() => {
        setExcerpt(undefined)
        excerpt.origin.focus()
        excerpt.origin.scrollIntoView({ block: 'center' })
      }}>{t('返回定位处')}</Button>
    </section>}
    {!!shots.length && <label>{t('按剧本位置查镜头')}
      <select disabled={!!draft || !!operation || !!deleting || !!applying || busy} style={{ width: '100%', minHeight: 36 }} value={filter}
        onChange={e => setFilter(e.target.value)}>
        <option value="">{t('全部位置')}</option>
        {positions.map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
      </select>
    </label>}
    {plan.shots?.map((shot, index) => (!filter || shot.item_ids.includes(filter)) && <article key={shot.id} id={'plan-shot-' + shot.id} tabIndex={-1}>
      <strong>{t('第 {{count}} 镜', { count: index + 1 })} · {shot.duration} {t('秒')}</strong>
      {visit?.id === shot.id && <Space wrap>
        {index > 0 && <Button size="small" onClick={() => neighbor(shots[index - 1].id)}>{t('查看上一镜')}</Button>}
        {index + 1 < shots.length && <Button size="small" onClick={() => neighbor(shots[index + 1].id)}>{t('查看下一镜')}</Button>}
        <Button size="small" onClick={() => {
          setFilter(visit.filter)
          setVisit(undefined)
          if (visit.origin.isConnected) {
            visit.origin.focus()
            visit.origin.scrollIntoView({ block: 'center' })
          }
        }}>{t('返回定位处')}</Button>
      </Space>}
      {shot.original_number && <> · {t('原稿镜号')} {shot.original_number}</>}
      {timing(shot)}
      {plan.shot_merges?.find(row => row.child === shot.id)?.originals.map(stage =>
        <p key={stage.id}>{t('合镜前')} · {stage.original_number} {stage.picture} {stage.sound} · {stage.technique}
          {' · '}{stage.duration} {t('秒')}{timing(stage)}</p>)}
      <SplitOrigin plan={plan} shot={shot} />
      <ShotBeats plan={plan} shot={shot} />
      {shot.item_ids.map(id => source(id, shot))}
      <ShotStagingFields plan={plan} shot={shot} />
      {fields.map(field => shot[field] && <p key={field}>{t(labels[field])} · {shot[field]}</p>)}
      <ShotStill projectId={projectId} plan={plan} shot={shot} save={save} busy={busy || !!draft || !!operation || !!deleting}
        active={applying === 'still-' + shot.id} blocked={!!applying}
        toggle={open => { setApplying(open ? 'still-' + shot.id : undefined); reportRisk(open) }} />
      <ShotVideo plan={plan} shot={shot} save={save} busy={busy || !!draft || !!operation || !!deleting}
        active={applying === 'video-' + shot.id} blocked={!!applying}
        toggle={open => { setApplying(open ? 'video-' + shot.id : undefined); reportRisk(open) }} />
      <ShotDesigns plan={plan} shot={shot} busy={busy || !!draft || !!operation || !!deleting || (!!applying && applying !== shot.id)}
        apply={apply} locate={locate} navigatingDisabled={navigatingDisabled}
        reportRisk={active => { setApplying(active ? shot.id : undefined); reportRisk(active) }} />
      {!draft && !operation && !deleting && !applying && <Space wrap>
        {!!originalItems(plan, shot).length && <Button disabled={busy} onClick={() => {
          setDraft({ ...shot, redesigned: true }); reportRisk(true)
        }}>{t('重做本镜')}</Button>}
        <Button disabled={busy} onClick={() => setDraft(shot)}>{t('编辑镜头')}</Button>
        <Button disabled={busy || !options.length} onClick={() => start(index + 1)}>{t('在此前插入')}</Button>
        {move(shot, index, -1)}
        {move(shot, index, 1)}
        <Button aria-label={t('拆镜')} disabled={busy} onClick={() => { setOperation({ kind: 'split', id: shot.id }); reportRisk(true) }}>{t('拆镜')}</Button>
        {shots[index + 1] && <Button disabled={busy || !!filter} onClick={() => {
          setOperation({ kind: 'merge', id: shot.id }); reportRisk(true)
        }}>{t('与下一镜合并')}</Button>}
        <Button danger disabled={busy} onClick={() => { setChecked(false); setDeleting(shot.id) }}>{t('删除镜头')}</Button>
      </Space>}
      {operation?.kind === 'split' && operation.id === shot.id && <ShotSplit projectId={projectId} plan={plan} shot={shot} busy={busy} save={save}
        close={() => { setOperation(undefined); reportRisk(false) }} />}
      {operation?.kind === 'merge' && operation.id === shot.id && shots[index + 1] &&
        <ShotMerge plan={plan} first={shot} second={shots[index + 1]} busy={busy} save={save}
          close={() => { setOperation(undefined); reportRisk(false) }} />}
      {deleting === shot.id && <>
        <DeliveryScopeImpact plan={plan} removing={[shot]} />
        <ProductionImpact plan={plan} stages={[shot]} checked={setChecked}
          exit={t('本镜的制作安排和正文将移出方案，仅解除本镜引用。保留共享文件和独立画布，不撤下已交付项。')} />
        {shots.map((other, i) => plan.shot_designs?.[other.id]?.some(row => row.other_id === shot.id) &&
          <p key={other.id}>{t('第 {{count}} 镜', { count: i + 1 })} · {t('他镜承担')} · {t('待核对')}</p>)}
        <p>{t('删除本镜及上述剧本关联，保留剧本和摄影方向')} · {t('此后 {{count}} 镜将重新编号', { count: shots.length - index - 1 })}</p>
        <Space wrap>
          <Button danger disabled={busy || !checked} onClick={async () => {
            if (await save({ delete_shot: shot.id, confirm_original: !!originalItems(plan, shot).length })) setDeleting(undefined)
          }}>{t('确认删除镜头')}</Button>
          <Button aria-label={t('取消')} disabled={busy} onClick={() => setDeleting(undefined)}>{t('取消')}</Button>
        </Space>
      </>}
    </article>)}
    {!draft ? <Button disabled={busy || !!applying || !!operation || !!deleting || !options.length} onClick={() => start()}>
      {t('手写一镜')}</Button> : <fieldset disabled={busy && !saving} style={{ minWidth: 0, display: 'grid', gap: 8 }}>
      <legend>{editing ? t('编辑镜头') : t('新镜头，尚未保存')}</legend>
      {!!mapped?.length && <p>{t('核对原稿要求后保存本镜')} · {mapped.map(item =>
        [item.text, item.attributes?.duration, item.attributes?.camera, item.attributes?.movement, item.attributes?.requirement].filter(Boolean).join(' · ')).join(' / ')}</p>}
      <label>{t('原稿镜号')}<Input readOnly={editing || !!mapped?.length} maxLength={64} value={draft.original_number ?? mapped?.[0]?.attributes?.shot_number ?? ''}
        onChange={e => update({ original_number: e.target.value })} /></label>
      <label>{t('镜头剧本位置')}
        <select disabled={editing || draft.item_ids.length > 1} style={{ width: '100%', minHeight: 36 }} value={draft.item_ids[0] ?? ''}
          onChange={e => update({ item_ids: [e.target.value] })}>
          <option disabled value="">{t('请选择剧本条目')}</option>
          {options.map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
        </select>
      </label>
      {!!draft.item_ids.length && options.length > draft.item_ids.length && <label>{t('追加剧本位置')}
        <select style={{ width: '100%', minHeight: 36 }} value=""
          onChange={e => update({ item_ids: [...draft.item_ids, e.target.value] })}>
          <option disabled value="">{t('请选择剧本条目')}</option>
          {options.filter(row => !draft.item_ids.includes(row.id)).map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
        </select>
      </label>}
      {draft.item_ids.map((id, index) => <div key={id}>
        {source(id, draft)}
        {(draft.item_ids.length > 1 || draft.source_ranges?.[id]) && <>
          <label>{t('声画范围')} {index + 1}<Input value={draft.source_ranges?.[id]?.scope ?? ''}
            onChange={e => rangeChange(id, { scope: e.target.value })} /></label>
          {index < draft.item_ids.length - 1 && <label>{t('交接位置')} {index + 1}
            <Input value={draft.source_ranges?.[id]?.handoff ?? ''} onChange={e => rangeChange(id, { handoff: e.target.value })} />
          </label>}
          {index > 0 && <Button onClick={() => update({ item_ids: draft.item_ids.filter(key => key !== id) })}>{t('移除位置')}</Button>}
        </>}
      </div>)}
      {fields.map(field => <label key={field}>{t(labels[field])}
        <Input.TextArea aria-label={t(labels[field])} rows={2} value={draft[field] ?? ''} onChange={e => update({ [field]: e.target.value })} />
      </label>)}
      <label>{t('预计秒数')}<Input type="number" min={0} step="any" value={draft.duration || ''}
        onChange={e => update({ duration: Number(e.target.value) })} /></label>
      <label>{t('时限秒数')}<Input type="number" min={0} step="any" value={draft.limit_seconds ?? ''}
        onChange={e => update({ limit_seconds: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      {timing(draft)}
      <ShotBeats plan={plan} shot={draft} change={beats => update({ beats })} />
      <ShotStagingFields projectId={projectId} plan={plan} shot={draft} change={staging => update({ staging })} />
      <Space wrap>
        <Button disabled={busy || (typeof draft.limit_seconds === 'number' && draft.limit_seconds <= 0)
          || (draft.item_ids.length > 1 && draft.item_ids.some(id => !draft.source_ranges?.[id]?.scope.trim()))
          || (!editing && !options.some(row => row.id === draft.item_ids[0])) || !draft.intent.trim()
          || !draft.technique.trim() || !(draft.picture?.trim() || draft.sound?.trim()) || !(draft.duration > 0)}
          onClick={() => void submit()}>{t(mapped?.length ? '核对并保存镜头' : '保存镜头')}</Button>
        <Button aria-label={t('取消')} disabled={busy} onClick={() => { persist(); setDraft(undefined); reportRisk(false) }}>{t('取消')}</Button>
      </Space>
    </fieldset>}
  </section>
}
