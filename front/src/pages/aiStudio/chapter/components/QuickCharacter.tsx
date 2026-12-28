import { ResourceEditorDrawer, type Resource } from '../../assets/components/ResourceEditorDrawer'
import type { PlanRead, ProductionUse } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'

/** 只取采用稿的身份、对应阶段和画面形式，动作、原文摘录与参与状态均不进入项目设定。 */
export function QuickCharacter({ plan, use, participant, projectId, onClose, onSaved }: {
  plan: PlanRead; use: ProductionUse; participant: string; projectId: string
  onClose: () => void; onSaved: (resource: Resource) => void
}) {
  const t = useUiText()
  const script = plan.structured_script
  const member = script.scenes.find(scene => scene.id === use.scene_id)?.participants?.find(row => row.id === participant)
  const identity = script.identity_basis?.assignments.find(row => row.owner === member?.identity_id)
  const stages: { id: string; name: string; traits?: string[] }[] = identity?.roles ?? []
  const stage = stages.find(row => row.id === member?.role_id) ?? (!member?.role_id && stages.length === 1 ? stages[0] : undefined)
  const name = member?.name ?? ''
  const description = [
    [identity?.name ?? name, stage?.name].filter(Boolean).join(' · '),
    stage?.traits?.length && t('稳定外貌') + ' · ' + stage.traits.join('、'),
    plan.requirements?.visual_style && t('视觉要求') + ' · ' + plan.requirements.visual_style,
  ].filter(Boolean).join('\n')
  return <ResourceEditorDrawer open kind="character" projectId={projectId} seed={{ name, description }}
    onClose={onClose} onSaved={onSaved} />
}
