import { Button, Input, Space } from 'antd'
import { useState } from 'react'
import { ShotDesigns, type ShotDesignProps } from './ShotDesigns'
import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

const labels = { intent: '创作意图', picture: '画面', sound: '声音', technique: '拍法' } as const
const fields = Object.keys(labels) as Array<keyof typeof labels>

/** 正式镜头只取自保存回执。重复提交同一稿沿用镜头编号。 */
export function PlanShots({ plan, busy, save, reportRisk, apply, locate, navigatingDisabled }: ShotDesignProps & {
  plan: PlanRead
  busy: boolean
  save: (shot: PlanShot) => Promise<boolean>
  reportRisk: (value: boolean) => void
}) {
  const t = useUiText()
  const [editing, setEditing] = useState<string>()
  const [draft, setDraft] = useState<PlanShot>()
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
    for (const field of fields) shot[field] = draft[field]?.trim() ?? ''
    if (await save(shot)) {
      reportRisk(false)
      setDraft(undefined)
    }
  }
  return <section aria-label={t('文字分镜')}>
    <h4>{t('文字分镜')} · {plan.shots?.length ?? 0}</h4>
    {plan.shots?.map((shot, index) => <article key={shot.id}>
      <strong>{t('第 {{count}} 镜', { count: index + 1 })} · {shot.duration} {t('秒')}</strong>
      {shot.item_ids.map(source)}
      {fields.map(field => shot[field] && <p key={field}>{t(labels[field])} · {shot[field]}</p>)}
      <ShotDesigns plan={plan} shot={shot} busy={busy || !!draft || (!!editing && editing !== shot.id)}
        apply={apply} locate={locate} navigatingDisabled={navigatingDisabled}
        reportRisk={active => { setEditing(active ? shot.id : undefined); reportRisk(active) }} />
    </article>)}
    {!draft ? <Button disabled={busy || !!editing || !options.length} onClick={() => setDraft({
      id: crypto.randomUUID(), item_ids: [], intent: '', technique: '', duration: 0,
    })}>{t('手写一镜')}</Button> : <fieldset disabled={busy} style={{ minWidth: 0, display: 'grid', gap: 8 }}>
      <legend>{t('新镜头，尚未保存')}</legend>
      <label>{t('镜头剧本位置')}
        <select style={{ width: '100%', minHeight: 36 }} value={draft.item_ids[0] ?? ''}
          onChange={e => update({ item_ids: [e.target.value] })}>
          <option disabled value="">{t('请选择剧本条目')}</option>
          {options.map(row => <option key={row.id} value={row.id}>{row.text}</option>)}
        </select>
      </label>
      {draft.item_ids.map(source)}
      {fields.map(field => <label key={field}>{t(labels[field])}
        <Input.TextArea rows={2} value={draft[field] ?? ''} onChange={e => update({ [field]: e.target.value })} />
      </label>)}
      <label>{t('预计秒数')}<Input type="number" min={0} step="any" value={draft.duration || ''}
        onChange={e => update({ duration: Number(e.target.value) })} /></label>
      <Space wrap>
        <Button disabled={busy || !options.some(row => row.id === draft.item_ids[0]) || !draft.intent.trim()
          || !draft.technique.trim() || !(draft.picture?.trim() || draft.sound?.trim()) || !(draft.duration > 0)}
          onClick={() => void submit()}>{t('保存镜头')}</Button>
        <Button disabled={busy} onClick={() => { setDraft(undefined); reportRisk(false) }}>{t('取消')}</Button>
      </Space>
    </fieldset>}
  </section>
}
