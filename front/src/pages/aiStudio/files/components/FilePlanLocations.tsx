import type { FileDetailRead } from '../../../../services/generated'
import { useUiText } from '../../../../uiText'
import { angleLabels } from '../../assets/components/ResourceReferencePage'
import { photoLocation } from '../../chapter/components/photoLocation'

export function FilePlanLocations({ detail }: { detail: FileDetailRead }) {
  const t = useUiText()
  return <>{detail.plan_locations?.map(row => {
    const key = JSON.stringify(row)
    const title = [t('拍摄方案'), detail.projects?.[row.project_id], row.chapter_title, row.plan_name]
    const member = row.look_image_id ?? row.image_id
    if (!row.participant_id || !row.item_id || !member) {
      return <p key={key} style={{ overflowWrap: 'anywhere' }}>
        {[...title, row.scene_id, row.object_id, row.shot_id, row.participant_id, row.item_id, row.actor_id, row.image_id, row.character_id,
          row.look_id, row.look_image_id, row.order, row.span_id, row.position_id, row.purpose].filter(Boolean).join(' · ')}
      </p>
    }
    const asset = row.look_image_id && detail.asset_locations?.find(asset =>
      asset.asset_id === row.character_id && asset.look_id === row.look_id && asset.look_image_id === row.look_image_id)
    const params = new URLSearchParams({ tab: 'chapters', canvases: row.chapter_id, prepare: row.plan_id })
    const hash = photoLocation(row.scene_id, row.participant_id, row.item_id, row.file_id, member)
    return <p key={key} style={{ overflowWrap: 'anywhere' }}>
      <a target="_blank" rel="noopener noreferrer" href={'/projects/' + encodeURIComponent(row.project_id) + '?' + params + hash}>
        {[...title, t('场次') + ' ' + row.scene_id, t('参与者') + ' ' + row.participant_id,
          row.item_id, row.purpose, row.order && t('参考顺序') + ' ' + row.order,
          row.borrowed && t('借图'), row.look_image_id ? t('定妆照') : t('档案照'), asset && asset.asset_name, asset && asset.look_name,
          asset && asset.view_angle && t(angleLabels[asset.view_angle] ?? asset.view_angle), '#' + member].filter(Boolean).join(' · ')}
      </a>
    </p>
  })}</>
}
