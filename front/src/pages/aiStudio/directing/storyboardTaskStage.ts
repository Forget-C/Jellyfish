import { uiText } from '../../../uiText'

export function storyboardTaskStage(stage?: string) {
  switch (stage) {
    case 'awaiting_storyboard_answer': return uiText('待你确认')
    case 'extracting_storyboard': return uiText('正在提取分镜')
    case 'assembling_storyboard': return uiText('正在校验并组装画布')
    case 'replanning_storyboard': return uiText('正在按确认结果重新规划分镜')
    case 'writing_video_prompts': return uiText('正在编写视频提示词')
    case 'reviewing_storyboard': return uiText('正在审查分镜连续性')
    case 'repairing_storyboard': return uiText('正在定向修正分镜')
    case 'rechecking_storyboard': return uiText('正在复核分镜连续性')
    default: return undefined
  }
}
