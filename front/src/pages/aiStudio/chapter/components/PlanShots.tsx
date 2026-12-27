import { ShotStagingFields, stagingForSave } from './ShotStagingFields'
import { Button, Input, Space } from 'antd'
import { ShotDesigns, type ShotDesignProps } from './ShotDesigns'
import type { ShotChange } from './ShootingPlanName'
import { useState } from 'react'
import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = { intent: '创作意图', picture: '画面', sound: '声音', technique: '拍法' } as const
const fields = Object.keys(labels) as Array<keyof typeof labels>

/** 正式镜头只取自保存回执。重复提交同一稿沿用镜头编号。 */
export function PlanShots({ plan, busy, save, reportRisk, apply, locate, navigatingDisabled }: ShotDesignProps & {
  plan: PlanRead
  busy: boolean
  save: (change: ShotChange) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [applying, setApplying] = useState<string>()
  const [draft, setDraft] = useState<PlanShot>()
  const [position, setPosition] = useState<number>()
  const [deleting, setDeleting] = useState<string>()
  const shots = plan.shots ?? []
  const editing = draft && shots.some(row => row.id === draft.id)
  const start = (at?: number) => {
    setPosition(at)
    setDraft({ id: crypto.randomUUID(), item_ids: [], intent: '', technique: '', duration: 0,
      original_number: null, limit_seconds: null })
  }
  const timing = (shot: PlanShot) => shot.limit_seconds != null && <>
    {' · '}{t('时限秒数')} {shot.limit_seconds}
    {shot.duration > shot.limit_seconds && <strong role="alert">{t('超出时限')}</strong>}
  </>
  const positions = plan.structured_script.scenes.flatMap((scene, n) => scene.items.map((item, i) => ({
    id: item.id, scene: scene.id, text: t('第 {{count}} 场', { count: n + 1 }) + ' · ' + (i + 1) + ' · ' + item.text,
  })))
  const options = positions.filter(row => plan.shooting_order.includes(row.scene))
  const source = (id: string) => {
    const position = positions.find(row => row.id === id)
    if (!position) return null
    const camera = plan.direction?.camera?.[position.scene]
    const changed = plan.design_reviews?.camera?.[position.scene]?.length ||
      camera?.video_ratio !== (plan.requirements?.video_ratio?.trim() ?? '')
    return <p key={id}>{position.text}
      {camera && <><br />{t('摄影方向')} · {camera.text} {changed && t('待核对')}</>}
    </p>
  }
  const update = (change: Partial<PlanShot>) => {
    if (draft) setDraft({ ...draft, ...change })
    reportRisk(true)
  }
  const submit = async () => {
    if (!draft) return
    const shot = { ...draft }
    if (draft.staging) shot.staging = stagingForSave(draft.staging)
    for (const field of fields) shot[field] = draft[field]?.trim() ?? ''
    shot.original_number = shot.original_number?.trim() || null
    if (await save(editing ? { edit_shot: shot } : { add_shot: shot, shot_position: position })) {
      reportRisk(false)
      setDraft(undefined)
    }
  }
  return <section aria-label={t('文字分镜')}>
    <h4>{t('文字分镜')} · {plan.shots?.length ?? 0}</h4>
    {plan.shots?.map((shot, index) => <article key={shot.id}>
      <strong>{t('第 {{count}} 镜', { count: index + 1 })} · {shot.duration} {t('秒')}</strong>
      {shot.original_number && <> · {t('原稿镜号')} {shot.original_number}</>}
      {timing(shot)}
      {shot.item_ids.map(source)}
      <ShotStagingFields plan={plan} shot={shot} />
      {fields.map(field => shot[field] && <p key={field}>{t(labels[field])} · {shot[field]}</p>)}
      <ShotDesigns plan={plan} shot={shot} busy={busy || !!draft || !!deleting || (!!applying && applying !== shot.id)}
        apply={apply} locate={locate} navigatingDisabled={navigatingDisabled}
        reportRisk={active => { setApplying(active ? shot.id : undefined); reportRisk(active) }} />
      {!draft && !deleting && !applying && <Space wrap>
        <Button disabled={busy} onClick={() => setDraft(shot)}>{t('编辑镜头')}</Button>
        <Button disabled={busy || !options.length} onClick={() => start(index + 1)}>{t('在此前插入')}</Button>
        <Button aria-label={t('上移')} disabled={busy || !index} onClick={() => void save({ move_shot: shot.id, shot_position: index })}>{t('上移')}</Button>
        <Button aria-label={t('下移')} disabled={busy || index === shots.length - 1}
          onClick={() => void save({ move_shot: shot.id, shot_position: index + 2 })}>{t('下移')}</Button>
        <Button danger disabled={busy} onClick={() => setDeleting(shot.id)}>{t('删除镜头')}</Button>
      </Space>}
      {deleting === shot.id && <>
        {shots.map((other, i) => plan.shot_designs?.[other.id]?.some(row => row.other_id === shot.id) &&
          <p key={other.id}>{t('第 {{count}} 镜', { count: i + 1 })} · {t('他镜承担')} · {t('待核对')}</p>)}
        <p>{t('删除本镜及上述剧本关联，保留剧本和摄影方向')} · {t('此后 {{count}} 镜将重新编号', { count: shots.length - index - 1 })}</p>
        <Space wrap>
          <Button danger disabled={busy} onClick={async () => {
            if (await save({ delete_shot: shot.id })) setDeleting(undefined)
          }}>{t('确认删除镜头')}</Button>
          <Button aria-label={t('取消')} disabled={busy} onClick={() => setDeleting(undefined)}>{t('取消')}</Button>
        </Space>
      </>}
    </article>)}
    {!draft ? <Button disabled={busy || !!applying || !!deleting || !options.length} onClick={() => start()}>
      {t('手写一镜')}</Button> : <fieldset disabled={busy} style={{ minWidth: 0, display: 'grid', gap: 8 }}>
      <legend>{editing ? t('编辑镜头') : t('新镜头，尚未保存')}</legend>
      <label>{t('原稿镜号')}<Input readOnly={editing} maxLength={64} value={draft.original_number ?? ''}
        onChange={e => update({ original_number: e.target.value })} /></label>
      <label>{t('镜头剧本位置')}
        <select disabled={editing} style={{ width: '100%', minHeight: 36 }} value={draft.item_ids[0] ?? ''}
          onChange={e => update({ item_ids: [e.target.value] })}>
          <option disabled value="">{t('请选择剧本条目')}</option>
          {options.map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
        </select>
      </label>
      {draft.item_ids.map(source)}
      {fields.map(field => <label key={field}>{t(labels[field])}
        <Input.TextArea aria-label={t(labels[field])} rows={2} value={draft[field] ?? ''} onChange={e => update({ [field]: e.target.value })} />
      </label>)}
      <label>{t('预计秒数')}<Input type="number" min={0} step="any" value={draft.duration || ''}
        onChange={e => update({ duration: Number(e.target.value) })} /></label>
      <label>{t('时限秒数')}<Input type="number" min={0} step="any" value={draft.limit_seconds ?? ''}
        onChange={e => update({ limit_seconds: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      {timing(draft)}
      <ShotStagingFields plan={plan} shot={draft} change={staging => update({ staging })} />
      <Space wrap>
        <Button disabled={busy || (draft.limit_seconds != null && draft.limit_seconds <= 0)
          || (!editing && !options.some(row => row.id === draft.item_ids[0])) || !draft.intent.trim()
          || !draft.technique.trim() || !(draft.picture?.trim() || draft.sound?.trim()) || !(draft.duration > 0)}
          onClick={() => void submit()}>{t('保存镜头')}</Button>
        <Button disabled={busy} onClick={() => { setDraft(undefined); reportRisk(false) }}>{t('取消')}</Button>
      </Space>
    </fieldset>}
  </section>
}
