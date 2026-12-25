import { withPieces } from './scriptCuts'
import type { ScriptDraft, ScriptHeader, ScriptItem_Input as ScriptItem } from '../../../../services/generated'

export const roles = { speaker: '说话人', addressee: '说话对象', listener: '实际听见者', source: '声源' }
export const modes = {
  present: '在场', voice: '仅出声', hidden: '未露脸', media: '媒介呈现',
  memory: '回忆', imagined: '想象', mentioned: '仅提及', reflection: '同步倒影',
}

export const scriptKinds: Record<ScriptItem['kind'], string> = {
  action: '动作', dialogue: '对白', description: '描述', sound: '声音',
  screen_text: '画面文字', transition: '转场', note: '叙事说明',
}

const attributes = {
  action: { subject: '主体', objects: '涉及对象', position: '关键变化位置' },
  dialogue: { speaker: '说话人', addressee: '说话对象', listener: '实际听见者', delivery: '表达方式', performance: '原稿表演提示' },
  description: { subject: '描述对象', scope: '描述范围' },
  sound: { source: '声源', space: '空间关系' },
  screen_text: { carrier: '文字载体' },
  transition: { position: '关联位置' },
  note: { category: '说明类别', scope: '作用范围', background: '必要背景' },
}

export const contextFields = {
  shot_number: '原稿镜号', camera: '景别', movement: '运镜', duration: '原稿时长', requirement: '拍摄要求', participants: '原稿参与者',
  event: '共同事件', viewpoint: '叙事视点', knowledge: '信息范围', restriction: '揭示限制',
  location: '局部地点', time: '局部时间', storyline: '剧情线', layer: '局部叙事形式',
}

export const itemFields = (kind: ScriptItem['kind']): Record<string, string> =>
  ({ ...attributes[kind], ...contextFields })

export function validLocalItem(item: ScriptItem) {
  return typeof item?.id === 'string' && typeof item.text === 'string' && Object.prototype.hasOwnProperty.call(scriptKinds, item.kind)
    && (!item.revision || (typeof item.revision.task_id === 'string' && typeof item.revision.generated === 'string'
      && typeof item.revision.source === 'boolean'))
    && (!item.insertion || (typeof item.insertion.task_id === 'string' && item.insertion.link?.target === item.id
      && item.insertion.link.field === item.kind && typeof item.insertion.link.excerpt === 'string'
      && Number.isInteger(item.insertion.link.start) && item.insertion.link.start >= 0
      && Number.isInteger(item.insertion.link.end) && item.insertion.link.end > item.insertion.link.start))
    && (item.joined === undefined || (Array.isArray(item.joined) && item.joined.every(header =>
      typeof header?.id === 'string' && Object.values(header).every(value => typeof value === 'string'))))
    && (item.piece === undefined || item.piece === null || (typeof item.piece.original === 'string' && Number.isInteger(item.piece.start)
      && Number.isInteger(item.piece.end) && item.piece.start >= 0 && item.piece.end > item.piece.start))
    && (item.participant_ids === undefined || (Array.isArray(item.participant_ids)
      && item.participant_ids.every(id => typeof id === 'string')))
    && (item.participation === undefined || (!!item.participation && typeof item.participation === 'object'
      && !Array.isArray(item.participation) && Object.entries(item.participation).every(([id, detail]) =>
        item.participant_ids?.includes(id) && !!detail && typeof detail === 'object' && !Array.isArray(detail)
        && (detail.medium_id === undefined || detail.medium_id === null || typeof detail.medium_id === 'string')
        && (detail.roles === undefined || (Array.isArray(detail.roles) && detail.roles.every(role => typeof role === 'string' && Object.prototype.hasOwnProperty.call(roles, role))))
        && (detail.modes === undefined || (Array.isArray(detail.modes) && detail.modes.every(mode => typeof mode === 'string' && Object.prototype.hasOwnProperty.call(modes, mode)))))))
    && (item.attributes === undefined || (!!item.attributes && typeof item.attributes === 'object'
      && !Array.isArray(item.attributes) && Object.entries(item.attributes).every(([key, value]) =>
        Object.prototype.hasOwnProperty.call(itemFields(item.kind), key) && typeof value === 'string')))
}

// 导航与拍摄准备按受影响的内容项统计，多处未决共指一项时只计一次。
export function pendingScriptTargets(script: ScriptDraft) {
  return new Set([
    ...script.conversion?.pending_participants?.map(row => row.target) ?? [],
    ...withPieces(script).conversion?.fact_waits?.flatMap(row => row.targets) ?? [],
    ...script.recipient_edits?.flatMap(row => row.pending) ?? [],
  ])
}

// 合场后仍按原场头的标识、字段和顺序核对，不继承外层场头。
export function scriptRows(scene: ScriptDraft['scenes'][number]) {
  return [scene, ...scene.items.flatMap(item => [...item.joined ?? [], item])]
}

export function headerFields(row: ScriptHeader) {
  return { heading: row.heading, scene_number: row.source_number, title: row.title, location: row.location,
    interior_exterior: row.interior_exterior, story_time: row.story_time, time_of_day: row.time_of_day,
    narrative_form: row.narrative_form, notes: row.notes, requirements: row.requirements }
}
