import { ScriptLink, ShotLink } from './PlanLocation'
import type { DesignFocus } from './designFocus'
import { bridgeCondition } from './videoDraft'
import type { PlanRead, StillPosition, VideoPosition } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { purposes } from './ShotStill'

/** 正式成果独立于历史任务回执，缺正文时不采用编辑器内的规则预填。 */
export function UndeliveredProgress({ plan, locate }: { plan: PlanRead; locate: (focus: DesignFocus) => void }) {
  const t = useUiText()
  const body = ({ shot_id, approach_id, position }: VideoPosition | StillPosition) => {
    const saved = plan.position_prompts?.find(row => row.shot_id === shot_id && row.approach_id === approach_id &&
      row.position_id === position.position_id && row.purpose === position.purpose)
    return saved?.text.trim() ? t('已有正文') : t('缺正文，请编写')
  }
  if (!plan.shots?.length) return null
  return <section aria-label={t('未交付成果')}>
    <strong>{t('未交付成果')} · {t('整个方案')}</strong>
    {plan.shot_issues?.map((issue, index) => {
      const scene = plan.structured_script.scenes.findIndex(row => row.id === issue.target ||
        row.items.some(item => item.id === issue.target) || row.participants?.some(person => person.id === issue.target))
      return <div key={index}>
        {t(issue.review ? '待核对' : '存在冲突')} · {scene < 0 ? t('整个方案') : t('第 {{count}} 场', { count: scene + 1 })}
        {' · '}{t(issue.reason)} · {t(issue.next_step)}
        <ScriptLink id={issue.target} plan={plan} locate={locate} />
      </div>
    })}
    {plan.shots.map((shot, index) => {
      const scenes = plan.structured_script.scenes.flatMap((scene, i) => scene.items.some(item =>
        shot.item_ids.includes(item.id)) ? [t('第 {{count}} 场', { count: i + 1 })] : [])
      const stills = plan.still_positions?.filter(row => row.shot_id === shot.id) ?? []
      const main = plan.video_positions?.filter(row => row.shot_id === shot.id) ?? []
      const alternatives = plan.alternatives?.filter(row => row.positions[0]?.shot_id === shot.id) ?? []
      return <article key={shot.id}>
        <b>{scenes.join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.intent} · {
          stills.length || main.length ? t('已规划') : t('仅设计，可继续安排制作')
        }</b> <ShotLink id={shot.id} plan={plan} locate={locate} />
        {stills.map(row => <div key={row.position.position_id}>
          {t(purposes[row.position.purpose as keyof typeof purposes])} · {row.position.intent} · {
            row.position.purpose === 'external' ? row.source : <>
              {body(row)} · {row.file_id ? t('已指定素材') + ' · ' + row.file_id : t('待素材，请指定图片')}
            </>
          }
        </div>)}
        {[main, ...alternatives.map(alt => alt.positions)].map((rows, take) => rows.map((row, i) => {
          const condition = bridgeCondition(plan, rows[i - 1])
          const label = take ? (alternatives[take - 1].selected ? t('正式采用备选') : t('备选拍法')) + ' ' + take
            : alternatives.some(alt => alt.selected && alt.source_ids.includes(row.position.position_id))
              ? t('主拍法，已由备选替代') : t('主拍法')
          return <div key={row.position.position_id}>
            {label} · {t(row.position.purpose === 'segment' ? '视频片段' : '整镜视频')} · {
              row.start_seconds}–{row.end_seconds} {t('秒')} · {body(row)}
            {condition && <> · {t(condition.bound ? '已指定素材' : '待素材')} · {t(condition.label)}</>}
            {!!row.image_inputs?.length && <> · {t('视频图片输入')} {row.image_inputs.length}</>}
            {' · '}{t('方案内暂不可提交制作')}
          </div>
        }))}
      </article>
    })}
  </section>
}
