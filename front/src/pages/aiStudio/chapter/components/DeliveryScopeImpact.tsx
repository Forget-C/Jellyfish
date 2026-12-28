import type { PlanRead, PlanShot } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 补交位置可能重复引用同一镜卡。按回执去重，不能据此推断卡片现在仍存在。 */
export function DeliveryScopeImpact({ plan, removing }: { plan: PlanRead; removing?: PlanShot[] }) {
  const t = useUiText()
  if (!plan.first_delivery) return null
  const records = new Map([plan.first_delivery, ...(plan.additions ?? [])].flatMap(batch =>
    (batch.added?.length ? batch.added : [batch]).map(row => [row.card_id, row] as const)))
  const scenes = plan.structured_script.scenes
  const active = new Set(plan.shooting_order)
  const excluded = new Set(scenes.filter(scene => !active.has(scene.id)).flatMap(scene => scene.items.map(item => item.id)))
  const current = new Set(plan.shots?.filter(shot => !shot.item_ids.some(id => excluded.has(id))).map(shot => shot.id))
  const affected = [...records.values()].filter(row => removing
    ? removing.some(shot => shot.id === row.shot_id) : !current.has(row.shot_id))
  if (!affected.length) return null
  return <div style={{ overflowWrap: 'anywhere' }}>
    <p>{!removing && <>{t('累计交付 {{count}} 镜', { count: records.size })} · </>}
      {t('停止后续交付 {{count}} 镜', { count: affected.length })} · {t('保留画布内容、来源、补拍和选片，不取消已受理任务。')}</p>
    <details>
      <summary>{t('查看受影响的交付记录')}</summary>
      {affected.map(row => <p key={row.card_id}>{t('第 {{count}} 场', { count: scenes.findIndex(s => s.id === row.scene_id) + 1 })}
        {' · '}{row.shot_id} → {row.card_id}</p>)}
    </details>
  </div>
}
