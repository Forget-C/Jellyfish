import type { ShotProductionPosition } from '../../services/generated'

type ShotParticipant = {
  binding_id?: string | null; references?: unknown[]; identity?: string; look?: string; costume?: string
  position?: string; prop?: string; visible?: string; action?: string; audible?: string
}
type PositionDesign = { camera?: string; action?: string; dialogue?: string; pause?: string; sound?: string; participants?: ShotParticipant[] }

/** 方案和画布共用。调用方只传当前制作位置已确定适用的设计，禁止从整镜猜测分段或备选范围。 */
export function draftDesignPrompt(position: ShotProductionPosition & { use_seconds?: number | null }, modality: 'image' | 'video',
  seconds?: number | null, design: PositionDesign = {}): { text: string } | { issue: string } {
  const { purpose, start, end, intent, handoff, use_seconds: use } = position
  const video = modality === 'video'
  if (!(video ? ['segment', 'video'] : ['start_frame', 'end_frame', 'key_frame', 'image']).includes(purpose))
    return { issue: '请核对制作位置与生成类型' }
  if (!intent?.trim()) return { issue: '请补充制作位置的对应意图' }
  if ((video || purpose === 'start_frame') && !start?.trim()) return { issue: '请补充制作位置的起始状态' }
  if ((video || purpose === 'end_frame') && !end?.trim()) return { issue: '请补充制作位置的结束状态' }
  if (video && typeof use === 'number' && (!seconds || seconds < use)) return { issue: '请核对生成时长与预计使用时长' }
  const lines: string[] = []
  function append(label: string, value?: string) {
    if (value?.trim()) lines.push(label + '：' + value)
  }
  append('交接', handoff)
  if (video || purpose === 'start_frame') append('起始状态', start)
  if (purpose === 'end_frame') append('结束状态', end)
  for (const member of design.participants ?? []) {
    if (member.binding_id || member.references?.length || !member.identity?.trim()) return { issue: '请核对参与者身份与素材引用' }
    append('参与者', [member.identity, member.look, member.costume, member.position, member.prop, member.visible,
      video && member.action, video && member.audible].filter(Boolean).join('，'))
  }
  append('对应意图', intent)
  append('摄影', design.camera)
  if (video) {
    append('动作', design.action)
    append('对白', design.dialogue)
    append('停顿', design.pause)
    append('声音', design.sound)
  }
  if (video) append('结束状态', end)
  if (video && typeof use === 'number' && seconds) lines.push(`预计使用 ${use} 秒，生成余量 ${Number((seconds - use).toPrecision(12))} 秒`)
  const text = lines.join('\n')
  if (/@(?:文本|图片|视频|音频|主体)\d+/u.test(text)) return { issue: '请核对参与者身份与素材引用' }
  return { text }
}
