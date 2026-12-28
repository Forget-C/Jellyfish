import { CastingLine } from "../DeliveryCasting"
import { positionLabels } from './ShotPositions'
import { imagePurpose } from '../chapter/components/stillPurpose'
import { ShotTimingReview } from '../chapter/components/ShotBeats'
import { DurationReview, VideoPositionReview } from '../VideoPositionReview'
import type { CanvasDocument, DeliveredSharedDesign, DeliveredShotBasis, PlanRequirements, ShotPlayer } from '../../../services/generated'
import { useUiText } from '../../../uiText'
import { ReferenceImage } from '../chapter/components/ShootingObjects'
import { describe, parts, statuses } from '../shotDesignText'

const labels: Record<Exclude<keyof PlanRequirements, 'timings'>, string> = {
  creative_direction: '共同方向', directing_requirements: '导演要求', cinematography_requirements: '摄影要求',
  art_requirements: '美术要求', performance_requirements: '表演要求', sound_requirements: '声音要求',
  editing_requirements: '剪辑要求', style_reference: '风格参考', target_video_model: '目标视频模型',
  visual_style: '视觉风格', video_ratio: '画面比例',
}

/** 只对照交付时固定的内容，不回读正在修改的方案或项目默认值。 */
export function ShotBasis({ basis, cards, shared }: { shared?: DeliveredSharedDesign[]; basis: DeliveredShotBasis; cards: CanvasDocument['cards'] }) {
  const t = useUiText()
  const { scene, items, shot, designs, requirements } = basis
  const cardName = (id: string) => {
    const card = cards?.find(c => c.id === id)
    return card && 'name' in card ? card.name : ''
  }
  const scenes = basis.cross_scenes ?? [{ ...scene, scene_number: basis.scene_number }]
  const names = new Map(scenes.map(row => [row.id, t('第 {{count}} 场', { count: row.scene_number })]))
  const scope = (target: string) => !target ? t('全方案') : names.get(target) || items[target] || t('本镜安排')
  const { players = [], transfer } = shot.staging ?? {}
  const picture = (value: ShotPlayer['reference'], fallback?: string) => {
    if (!value) return fallback || t('尚未选图')
    if (typeof value === 'string') return t(value === 'none' ? '明确不用图片' : '图片待核对')
    return <>
      {[t(value.source === 'scene' ? '已固定本场图片' : '指定图片'), value.purpose,
        value.input_order && t('输入顺序 {{order}}', { order: value.input_order })].filter(Boolean).join(' · ')}
      <ReferenceImage key={value.file_id} fileId={value.file_id} />
    </>
  }
  const participant = (id: string) => {
    const index = players.findIndex(row => row.participant_id === id)
    const player = players[index]
    const use = basis.appearances?.find(row => row.participant_id === id)
    return [index + 1, use?.name, player?.alias, player?.position || use?.position].filter(Boolean).join(' · ')
  }
  return <details style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
    <summary style={{ cursor: 'pointer' }}>{t('交付依据')}</summary>
    <section aria-label={t('交付依据')}>
      {basis.delivery_batch && <strong>{t('第 {{number}} 批', { number: basis.delivery_batch })}</strong>}
      {scenes.map(row => <div key={row.id}>
        <strong>{[names.get(row.id), row.source_number, row.heading, row.title, row.location, row.interior_exterior,
          row.time_of_day, row.story_time, row.narrative_form].filter(Boolean).join(' · ')}</strong>
        {'shooting_number' in row && <> · {t('计划拍摄顺序')} · {row.shooting_number}</>}
        <div>{[row.notes, row.requirements].filter(Boolean).join('\n')}</div>
      </div>)}
      {shot.item_ids.map(id => {
        const source = basis.cross_scenes?.find(row => row.item_ids.includes(id))
        return <div key={id}>{source && names.get(source.id)} {items[id]} {describe(shot.source_ranges?.[id])}</div>
      })}
      {Object.entries(requirements ?? {}).map(([key, value]) => key !== 'timings' && value
        ? <div key={key}>{t('全方案')} · {t(labels[key as keyof typeof labels])} · {String(value)}</div> : null)}
      {Object.entries(requirements?.timings ?? {}).map(([id, timing]) => <div key={id}>
        {[scope(id), timing.exact && t('指定时长') + ' ' + timing.exact + t('秒'),
          timing.target && t('目标秒数') + ' ' + timing.target, timing.pace].filter(Boolean).join(' · ')}
      </div>)}
      {basis.appearances?.map((row, i) => <div key={i}>
        {[row.name, row.look_name || t('默认形象'), row.position, row.state, row.variation,
          row.reference_note, cardName(row.card_id)].filter(Boolean).join(' · ')}
        {row.casting && <CastingLine value={row.casting} />}
        {row.reference_file_id && <ReferenceImage key={row.reference_file_id} fileId={row.reference_file_id} />}
      </div>)}
      {shot.staging && <>
        <div>{[shot.staging.phase, shot.staging.continuity, shot.staging.ownership, shot.staging.audience].filter(Boolean).join(' · ')}</div>
        {players.map(player => <div key={player.participant_id}>
          {[participant(player.participant_id), player.interval, player.gaze, player.action, player.holding, player.belief].filter(Boolean).join(' · ')}
          <div>{picture(player.reference, basis.appearances?.some(row =>
            row.participant_id === player.participant_id && row.reference_file_id) ? t('沿用本场图片') : undefined)}</div>
          {player.spans?.map(span => <div key={span.id}>
            {span.start_seconds}–{span.end_seconds}{t('秒')} · {[span.action, span.performer].filter(Boolean).join(' · ')}
            <div>{picture(span.reference, span.performer ? undefined : t('沿用本镜安排'))}</div>
          </div>)}
        </div>)}
        {transfer && <div>
          {transfer.moment} · {transfer.prop} · {participant(transfer.giver)} {transfer.from_hand} → {participant(transfer.receiver)} {transfer.to_hand}
        </div>}
      </>}
      {designs.map(row => <p key={row.source}>
        {scope(row.target)} · {t(parts[row.part])} · {row.part === 'cues' && row.content.ordinal
          ? [t('第 {{count}} 次', { count: row.content.ordinal }), row.content.position,
            t('场首') + ' + ' + row.content.start + t('秒'), t('持续秒数') + ' ' + row.content.duration,
            row.content.replay && t('重现'), row.content.after && t('等到结束再反应') + ' ' + scope(row.content.after)]
            .filter(Boolean).join(' · ')
          : describe(shared?.[basis.shared_refs?.[row.source] ?? -1]?.content ?? row.content)}
        <br />{row.changed && t('待核对')}{row.status ? t(statuses[row.status]) : t('待安排')} {row.note}
        {typeof row.cue_start === 'number' && <> · {t('镜内起点')} {row.cue_start} {t('秒')}</>}
      </p>)}
      {basis.continuity.map(({ edge, observation, action, reason }, i) => <div key={i}>
        {t('连续性')} · {edge.kind} · {edge.subject} · {observation} {action === 'exception' && t('已确认例外')} {reason}
      </div>)}
      {basis.carry.map((row, i) => <div key={i}>{t('连续性')} · {row.subject} · {row.explanation}</div>)}
      <strong>{t('本镜安排')}</strong>
      <div>{[shot.intent, shot.picture, shot.sound, shot.technique, shot.duration + t('秒')].filter(Boolean).join('\n')}</div>
      <ShotTimingReview beats={shot.beats} timing={basis.timing} />
      {basis.still_positions?.map(({ position, file_id, source }) => <p key={position.position_id}>
        {[t(positionLabels[position.purpose]), position.intent, position.start, position.end, position.handoff,
          file_id ? t('复用原件') : source || !imagePurpose(position.purpose) ? t('仅说明') : null,
          file_id, source || (position.purpose === 'external' && t('来源待补'))].filter(Boolean).join(' · ')}
      </p>)}
      <DurationReview rows={basis.video_positions?.filter(row => row.approach_id === shot.id) ?? []} expected={shot.duration} />
      {basis.video_positions?.map(row => {
        const bridge = basis.incoming_bridges?.[row.position.position_id]
        return <p key={row.position.position_id}>
          {row.approach_id !== shot.id && t('备选拍法') + ' · '}<VideoPositionReview row={row} />
          {row.segment?.bridge && <><br />{t('计划使用终点')} {row.end_seconds} {t('秒')} · {t('文件末帧待核对')}</>}
          {bridge && <>
            <br />{t('后段承接')} · {'position_id' in bridge ? <>{t('动态取文件末帧')} · {bridge.position_id}</> :
              'file_id' in bridge ? <>{t('固定替代画面')} · {bridge.file_id}<ReferenceImage fileId={bridge.file_id} /></> :
                'still_id' in bridge ? <>{t('跟随图片位置')} · {bridge.still_id}</> : t('等待人工选帧')}
            <br />{row.image_inputs?.some(image => image.role === 'start_frame')
              ? t('首帧输入另有指定') : t('未批准后段首帧输入')}
          </>}
        </p>
      })}
    </section>
  </details>
}
