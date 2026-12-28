import { Button } from 'antd'
import type { CanvasRead, PlanRead, PlanShot, ShotDesignCard } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { ShotTimingReview } from './ShotBeats'
import { ShotStagingFields } from './ShotStagingFields'
import { structureGroups } from './structureGroups'

/** 旧镜按回执读实际卡和固定依据，新镜按方案顺序显示，绝不按名称或相邻位置配对。 */
export function StructureReview({ plan, canvas, confirm, disabled }: {
  plan: PlanRead; canvas: CanvasRead; confirm?: (shots: PlanShot[]) => void; disabled: boolean
}) {
  const t = useUiText()
  const groups = structureGroups(plan)
  if (!groups.length) return null
  const doc = canvas.document
  const cards = doc.cards ?? []
  const preview = (shot: PlanShot, cardId?: string) => {
    const basis = cardId ? doc.fixed_source?.shot_basis?.[cardId] : undefined
    const designs = basis?.designs ?? plan.shot_designs?.[shot.id] ?? []
    const video = basis ? basis.video_positions : plan.video_positions?.filter(row => row.shot_id === shot.id)
    return <>
      <p>{[shot.picture, shot.sound, shot.intent, shot.technique].filter(Boolean).join(' · ')}</p>
      {(basis ? plan.production_history?.position_prompts : plan.position_prompts)?.filter(row => row.shot_id === shot.id)
        .map(row => <p key={row.position_id}>{row.position_id} · {row.text}</p>)}
      <ShotTimingReview beats={shot.beats} timing={basis ? basis.timing : plan.shot_timing?.[shot.id]} />
      {designs.filter(d => d.part === 'cues' && d.status === 'here').map(d =>
        <p key={d.source}>{d.target} · {t('第 {{count}} 次', { count: d.content.ordinal })} · {d.cue_start} s · {d.note}</p>)}
      <ShotStagingFields plan={plan} shot={shot} />
      {video?.map(row => <p key={row.position.position_id}>{t('片段')} · {row.position.position_id} · {row.start_seconds}–{row.end_seconds} s</p>)}
    </>
  }
  return <section aria-label={t('拆合核对')}>
    <strong>{t('拆合核对')}</strong>
    <p>{t('保留原卡和已有制作。新镜可沿用方案中的声画安排，原卡的人工内容、选片和下游引用须另行核对，暂停直接补交。')}</p>
    {groups.map(group => <article key={group.original[0][0]}>
      <strong>{group.kinds.map(kind => t(kind)).join(' · ')}</strong>
      {group.original.map(([id, key]) => {
        const basis = doc.fixed_source?.shot_basis?.[key]
        const card = cards.find((c): c is ShotDesignCard => c.id === key && c.type === 'direction.shot' && 'shot_id' in c && c.shot_id === id)
        if (!card || basis?.shot.id !== id) return <p key={key}>{t('无法核实部分镜头的交付对应')} · {key}</p>
        const related = new Set([key, ...(card.productions ?? []).map(p => p.model_card_id)])
        return <div key={key}>
          <strong>{t('当前画布')} · {card.name} · {key}</strong>
          {preview(basis.shot, key)}
          <p>{t('本镜安排')} · {[card.narrative_role?.text, card.visible_result?.text, card.sound?.text,
            ...Object.values(card.design_requirements ?? {}), ...Object.values(card.design_exceptions ?? {})].filter(Boolean).join(' · ')}</p>
          {card.participants?.map(p => <p key={p.participant_id}>{p.identity || p.participant_id} · {p.action}</p>)}
          {card.production_positions?.map(p => <p key={p.position_id}>{p.position_id} · {p.intent} · {p.selection?.file_id}</p>)}
          {card.productions?.map(p => <p key={p.model_card_id}>{p.position_id} → {p.model_card_id}</p>)}
          {doc.edges?.filter(edge => related.has(edge.source_card) || related.has(edge.target_card))
            .map(edge => <p key={edge.id}>{t('候选连线')} · {edge.source_card} → {edge.target_card}</p>)}
          {cards.map(c => 'input_bindings' in c && c.input_bindings?.filter(b => related.has(b.source.card_id) || related.has(c.id))
            .map(b => <p key={b.id}>{t('实际采用')} · {b.source.card_id} → {c.id}</p>))}
        </div>
      })}
      {group.current.map(shot => <div key={shot.id}>
        <strong>{t('当前方案')} · {t('第 {{count}} 镜', { count: (plan.shots ?? []).indexOf(shot) + 1 })} · {shot.id}</strong>
        <p>{t('来源')} · {group.sources.get(shot.id)?.join(' + ')} → {shot.id}</p>
        {preview(shot)}
      </div>)}
      {group.missing || group.original.some(([id, key]) => doc.fixed_source?.shot_basis?.[key]?.shot.id !== id ||
        !cards.some(c => c.id === key && 'shot_id' in c && c.shot_id === id))
        ? <p>{t('无法核实部分镜头的交付对应')}</p>
        : confirm && <Button disabled={disabled} onClick={() => confirm(group.current)}>{t('保留原卡，整组加入新镜设计')}</Button>}
    </article>)}
  </section>
}
