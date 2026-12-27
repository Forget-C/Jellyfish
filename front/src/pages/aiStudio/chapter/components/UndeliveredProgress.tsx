import type { PlanRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { purposes } from './ShotStill'

/** 正式成果独立于历史任务回执，缺正文时不采用编辑器内的规则预填。 */
export function UndeliveredProgress({ plan }: { plan: PlanRead }) {
  const t = useUiText()
  if (!plan.shots?.length) return null
  return <section aria-label={t('未交付成果')}>
    <strong>{t('未交付成果')} · {t('整个方案')}</strong>
    {plan.shots.map((shot, index) => {
      const scenes = plan.structured_script.scenes.flatMap((scene, i) => scene.items.some(item =>
        shot.item_ids.includes(item.id)) ? [t('第 {{count}} 场', { count: i + 1 })] : [])
      const stills = plan.still_positions?.filter(row => row.shot_id === shot.id) ?? []
      return <article key={shot.id}>
        <b>{scenes.join('、')} · {t('第 {{count}} 镜', { count: index + 1 })} · {shot.intent} · {
          stills.length ? t('已规划') : t('仅设计，可继续安排制作')
        }</b>
        {stills.map(({ position, approach_id, source, file_id }) => {
          const prompt = plan.position_prompts?.find(row => row.shot_id === shot.id && row.approach_id === approach_id &&
            row.position_id === position.position_id && row.purpose === position.purpose)
          return <div key={position.position_id}>
            {t(purposes[position.purpose as keyof typeof purposes])} · {position.intent} · {
              position.purpose === 'external' ? source : <>
                {prompt?.text.trim() ? t('已有正文') : t('缺正文，请编写')} · {
                  file_id ? t('已指定素材') + ' · ' + file_id : t('待素材，请指定图片')
                }
              </>
            }
          </div>
        })}
      </article>
    })}
  </section>
}
