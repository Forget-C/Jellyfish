import type { ScriptItem } from '../../../../services/generated'

export const scriptKinds: Record<ScriptItem['kind'], string> = {
  action: '动作', dialogue: '对白', description: '描述', sound: '声音',
  screen_text: '画面文字', transition: '转场', note: '叙事说明',
}

const attributes = {
  action: { subject: '主体', objects: '涉及对象', position: '关键变化位置' },
  dialogue: { speaker: '说话人', addressee: '说话对象', delivery: '表达方式', performance: '原稿表演提示' },
  description: { subject: '描述对象', scope: '描述范围' },
  sound: { source: '声源', space: '空间关系' },
  screen_text: { carrier: '文字载体' },
  transition: { position: '关联位置' },
  note: { category: '说明类别', scope: '作用范围', background: '必要背景' },
}

export const itemFields = (kind: ScriptItem['kind']): Record<string, string> =>
  ({ ...attributes[kind], location: '局部地点', time: '局部时间' })

export function validLocalItem(item: ScriptItem) {
  return typeof item?.id === 'string' && typeof item.text === 'string' && Object.prototype.hasOwnProperty.call(scriptKinds, item.kind)
    && (item.participant_ids === undefined || (Array.isArray(item.participant_ids)
      && item.participant_ids.every(id => typeof id === 'string')))
    && (item.attributes === undefined || (!!item.attributes && typeof item.attributes === 'object'
      && !Array.isArray(item.attributes) && Object.entries(item.attributes).every(([key, value]) =>
        Object.prototype.hasOwnProperty.call(itemFields(item.kind), key) && typeof value === 'string')))
}
