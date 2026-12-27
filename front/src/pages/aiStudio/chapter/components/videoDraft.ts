import type { PlanShot, VideoPosition } from '../../../../services/generated'
import { draftDesignPrompt } from '../../designPrompt'

/** 拆分时复制的整镜意图可能包含下一段动作，只取本段明确安排。 */
export function videoDraft(row: VideoPosition, shot: PlanShot): { text?: string; issue?: string } {
  const segment = row.position.purpose === 'segment'
  const { action, dialogue, pause, sound, count } = row.segment ?? {}
  if (segment && !action?.trim()) return { issue: '请补充本段动作与运镜' }
  if (segment && shot.sound && !sound?.trim()) return { issue: '请核对本段声音起止或注明无声' }
  const use = Number((row.end_seconds - row.start_seconds).toPrecision(12))
  const intent = segment
    ? `镜内 ${row.start_seconds}–${row.end_seconds} 秒，仅执行本段安排` : row.position.intent
  const draft = draftDesignPrompt({ ...row.position, intent, use_seconds: use }, 'video', row.seconds, {
    camera: shot.technique, action: typeof count === 'number' ? `${action ?? ''}（承担次数 ${count}）` : action,
    dialogue, pause, sound: segment ? sound : sound || shot.sound,
  })
  if ('issue' in draft) return draft
  const hold = row.seconds > use ? '\n余量仅保持使用终点状态，不增加事件或提前进入下一段。' : ''
  return { text: draft.text + hold }
}

/** 校对明确的顺序和覆盖。改写后允许人工判断，不把字面匹配当作语义审查。 */
export function missingLine(text: string, draft: string) {
  let index = 0
  for (const line of draft.split('\n')) {
    const value = line.replace(/^[^：]+：/u, '')
    const found = text.indexOf(value, index)
    if (found < 0) return line
    index = found + value.length
  }
}
