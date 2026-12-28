import type { PlanRead, ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 按采用稿的身份和阶段查同一故事角色，按制作角色编号查共用位置。两者都不推断项目关联。 */
export function SceneCharacterMapping({ plan, use, selected, projectId }: {
  plan: PlanRead; use: ProductionUse; selected?: string; projectId: string
}) {
  const t = useUiText()
  const script = plan.structured_script
  const positions = plan.production_objects?.flatMap(obj => obj.uses).flatMap(row => {
    if (!row.participant_id || !plan.shooting_order.includes(row.scene_id)) return []
    const index = script.scenes.findIndex(scene => scene.id === row.scene_id)
    const scene = script.scenes[index]
    const member = scene?.participants?.find(person => person.id === row.participant_id)
    if (!member) return []
    const identity = script.identity_basis?.assignments.find(person => person.owner === member.identity_id)
    const stages: { id: string; name: string; excerpt?: string }[] = identity?.roles ?? []
    const stage = stages.find(role => role.id === member.role_id) ?? (!member.role_id && stages.length === 1 ? stages[0] : undefined)
    const label = identity && [identity.name, stage?.name ?? (stages.length || member.role_id ? t('阶段待定') : t('默认阶段')),
      identity.owner.slice(0, 8)].join(' · ')
    const action = scene.items.findIndex(item => item.id === row.item_id)
    return [{ row, member, label, stage, identity, index, action, text: scene.items[action]?.text }]
  }) ?? []
  const current = positions.find(({ row }) => row === use)
  if (!current?.identity) return null
  const identity = current.identity
  const character = selected ?? use.character_id
  const related = positions.filter(other => other !== current && other.row.character_id && (
    other.row.character_id === character || (other.identity === identity && other.stage === current.stage &&
      (current.stage || (!current.member.role_id && !identity.roles?.length)))))
  return <>
    <p>{t('故事身份')} · {current.label}<br />
      {current.stage?.excerpt || current.identity.excerpt} · {current.identity.reason}</p>
    {related.length > 0 && <div>
      <strong>{t('本方案其他位置已选，供本处参考')}</strong>
      <ul>{related.map(({ row, index, member, label, action, text }) =>
        <li key={JSON.stringify([row.scene_id, row.participant_id, row.item_id])}>
          {t('第 {{count}} 场', { count: index + 1 })} · {action >= 0 && action + 1} · {member.name} · {label} · {text}
          {' → '}{row.character_name} · {row.character_id?.slice(0, 8)}
        </li>)}</ul>
    </div>}
    {selected && related.some(other => other.identity && other.identity !== identity && other.row.character_id === selected) &&
      <p>{t('将与其他身份共用制作角色。重要人物建议分别准备，共用不会合并身份。')}</p>}
    <a href={`/projects/${encodeURIComponent(projectId)}?tab=story`} target="_blank" rel="noopener noreferrer">
      {t('前往项目故事资料维护长期设定')}</a>
  </>
}
