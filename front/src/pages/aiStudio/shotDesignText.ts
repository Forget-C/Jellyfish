export const parts: Record<string, string> = {
  statement: '导演阐述', decisions: '导演决定', camera: '摄影方向', art: '美术方向', editing: '剪辑',
  sound: '声音', blocking: '走位', performance: '表演', spaces: '共享拍摄空间', cues: '共用声画时机', objects: '制作对象',
}
export const statuses = {
  here: '本镜落实', elsewhere: '他镜承担', production: '留待制作', exception: '已确认例外', conflict: '存在冲突',
}
export function describe(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (!value || typeof value !== 'object') return ''
  return Object.values(value).map(describe).filter(Boolean).join(' · ')
}
