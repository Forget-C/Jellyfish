import { StudioEntitiesService, type AssetViewAngle } from '../../../services/generated'
import type { ResourceKind } from './components/ResourceEditorDrawer'

export type ResourcePicture = {
  id: number; file_id?: string | null; view_angle?: AssetViewAngle | 'UNKNOWN'; is_primary?: boolean; is_view_default?: boolean
}

/** 文件夹和来源选图共用完整图片集合，主图不能因落在下一页而丢失。 */
export async function readResourceImages(kind: ResourceKind, id: string, order?: 'created_at'): Promise<ResourcePicture[]> {
  const images: ResourcePicture[] = []
  for (let page = 1; ; page++) {
    const response = await StudioEntitiesService.listEntityImagesApiV1StudioEntitiesEntityTypeEntityIdImagesGet({
      entityType: kind, entityId: id, order, page, pageSize: 100,
    })
    const rows = (response.data?.items ?? []) as ResourcePicture[]
    images.push(...rows)
    if (!rows.length || images.length >= (response.data?.pagination.total ?? images.length)) return images
  }
}

/** 仅核对复制预览中的有效成员和选择，忽略空位和列表顺序。 */
export function profileSnapshot(images: ResourcePicture[]) {
  return images.flatMap(row => row.file_id ? [{
    id: row.id, file_id: row.file_id, view_angle: row.view_angle ?? 'FRONT',
    is_primary: !!row.is_primary, is_view_default: !!row.is_view_default,
  }] : []).sort((a, b) => a.id - b.id)
}
