import { Button } from 'antd'
import { useState } from 'react'
import type { CanvasRead, PlanRead, PlanShot, ShotDesignCard } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { VideoPositionReview } from '../../VideoPositionReview'

export type SegmentDecision = 'keep' | 'detach'

/** 只认同一镜内的正式主位置。失配项按原位置列出所有尝试、选片与使用关系。 */
export function SegmentReview({ plan, canvas, confirm, disabled }: {
  plan: PlanRead; canvas: CanvasRead; confirm?: (shots: PlanShot[], decision: SegmentDecision) => void; disabled: boolean
}) {
  const t = useUiText()
  const [detach, setDetach] = useState<Record<string, boolean>>({})
  const doc = canvas.document
  const cards = doc.cards ?? []
  return Object.entries(doc.fixed_source?.shot_basis ?? {}).map(([id, basis]) => {
    const shot = plan.shots?.find(s => s.id === basis.shot.id)
    const card = cards.find((c): c is ShotDesignCard => c.id === id && c.type === 'direction.shot' && 'shot_id' in c && c.shot_id === shot?.id)
    if (!card || !shot) return null
    const current = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
    const original = basis.video_positions?.filter(row => row.approach_id === shot.id) ?? []
    const next = new Set(current.map(row => row.position.position_id))
    const lost = original.filter(row => !next.has(row.position.position_id))
    if (!lost.length || !current.length) return null
    const old = new Set(original.map(row => row.position.position_id))
    return <section key={id} aria-label={t('重新分段核对')}>
      <strong>{t('重新分段核对')} · {card.name} · {id}</strong>
      {original.map(row => {
        const key = row.position.position_id
        const place = card.production_positions?.find(p => p.position_id === key)
        const models = card.productions?.filter(p => p.position_id === key).map(p => p.model_card_id) ?? []
        const related = new Set([...models, ...(place?.external_sources ?? []).map(s => s.card_id)])
        // 固定帧没有从视频到图片的动态连线，按原文件核对，避免把同卡其他版本算给当前选片。
        const frames = cards.flatMap(c => 'frame_origin' in c && c.frame_origin && c.file_id
          && c.frame_origin.source_file_id === place?.selection?.file_id ? [c] : [])
        for (const frame of frames) related.add(frame.id)
        const checked = doc.edges?.some(e => related.has(e.source_card) && e.target_port === 'check_basis')
        return <article key={key}>
          <p>{t('当前画布')} · <VideoPositionReview row={row} /></p>
          <p>{t('制作卡')} · {models.join(' / ')} · {t('选片')} · {place?.selection?.file_id ?? '—'} · {place?.selection?.run_id}</p>
          {!next.has(key) && checked && <p>{t('已有验收报告只适用于原材料。请核对下游引用，新段需重新验收。')}</p>}
          {frames.map(frame => <p key={frame.id}>{t('选片固定帧')} · {frame.id} · {frame.file_id}</p>)}
          {place?.external_sources?.map(s => <p key={s.card_id}>{t('来源')} · {s.card_id} · {s.file_id}</p>)}
          {doc.edges?.filter(e => related.has(e.source_card) || related.has(e.target_card))
            .map(e => <p key={e.id}>{t('候选连线')} · {e.source_card} → {e.target_card} · {e.target_port}</p>)}
          {cards.map(c => 'input_bindings' in c && c.input_bindings?.filter(b => related.has(b.source.card_id) || related.has(c.id))
            .map(b => <p key={b.id}>{t('实际采用')} · {b.source.card_id} → {c.id}</p>))}
        </article>
      })}
      {current.map(row => <p key={row.position.position_id}>
        {t(old.has(row.position.position_id) ? '原位复用' : '新建制作卡')} · <VideoPositionReview row={row} />
      </p>)}
      <p>{t('失去对应的原位置和选片保留为备选。新段不继承旧卡正文、选片或实际采用。')}</p>
      <label><input type="checkbox" checked={!!detach[id]} disabled={disabled || !confirm}
        onChange={e => setDetach({ ...detach, [id]: e.target.checked })} />{t('同时解除失配位置的制作卡归属')}</label>
      {confirm && <Button disabled={disabled} onClick={() => confirm([shot], detach[id] ? 'detach' : 'keep')}>
        {t('确认重新分段并补卡')}
      </Button>}
    </section>
  })
}
