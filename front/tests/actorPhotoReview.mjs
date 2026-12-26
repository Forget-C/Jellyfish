// 从公开档案重读当前选择，排除空槽和只读展示字段。
export function reviewedPhotos({ items }) {
  return items.filter(row => row.file_id).map(({ id, file_id, view_angle, is_primary, is_view_default }) =>
    ({ id, file_id, view_angle, is_primary, is_view_default }))
}
