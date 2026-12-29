/** 受保护组忽略任何选择，需单独决定的组不能继承批量默认值。 */
export function localChoice<T>(group: { blocked?: string | boolean; separate?: string | boolean; initial?: T }, explicit?: T) {
  return group.blocked ? undefined : explicit ?? (group.separate ? undefined : group.initial)
}
