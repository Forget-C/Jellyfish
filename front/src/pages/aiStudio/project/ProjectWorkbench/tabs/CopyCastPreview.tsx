import { Space } from 'antd'
import type { PlanRead } from '../../../../../services/generated'
import { useUiText } from '../../../../../uiText'

/** 只展示服务端在目标稿核验后仍然生效的位置和引用。 */
export function CopyCastPreview({ plan, ids }: { plan: PlanRead; ids: string[] }) {
  const t = useUiText()
  const scenes = plan.structured_script.scenes
  return <Space direction="vertical" style={{ maxHeight: 260, overflowY: 'auto', overflowWrap: 'anywhere' }}>
    <strong>{t('副本实际采用')} · {plan.basis_version.slice(0, 8)}</strong>
    {ids.map(id => {
      const object = plan.production_objects?.find(row => row.id === id)
      const uses = object?.uses.filter(use => plan.shooting_order.includes(use.scene_id)) ?? []
      return <div key={id}>
        <strong>{object?.name ?? id} · {plan.shared_looks?.filter(row => row.object_id === id).map(row => row.name).join('、')}</strong>
        {!uses.length && <div>{t('目标剧本无对应位置')}</div>}
        {uses.map((use, index) => {
          const scene = scenes.findIndex(row => row.id === use.scene_id)
          const item = scenes[scene]?.items.find(row => row.id === use.item_id)
          const local = use.action_cast ?? use.scene_cast
          const actor = use.character_id ? plan.plan_cast?.[use.character_id] : undefined
          const name = local ? local.actor_name ?? t('暂不选角') : actor?.name
          const level = use.action_cast ? t('本次动作选角') : use.scene_cast ? t('本场选角') : t('方案选角')
          return <div key={index}>
            {t('第 {{number}} 场', { number: scene + 1 })} · {item?.text} · {use.participant_id}
            {use.character_id && <> · {local?.character_name ?? use.character_name} · {level} · {name ?? t('未选角')} {(local ? local.actor_id : actor?.id)?.slice(0, 8)}</>}
            {use.no_look_photo && <div>{t('本次不用定妆照')}</div>}
            {[use.look_photo, use.actor_photo].map(photo => photo && <div key={photo.file_id + photo.purpose}>
              {'look_id' in photo ? use.look_photo_name : t('档案照')} · {photo.purpose} · {photo.file_id}
            </div>)}
          </div>
        })}
      </div>
    })}
  </Space>
}
