/** 同一图片可用于多次出镜。换图后原链接也不能定位到替换成员。 */
export function photoLocation(scene: string, participant: string, item: string, file: string, member: string | number) {
  return '#photo=' + encodeURIComponent(JSON.stringify([scene, participant, item, file, member]))
}
