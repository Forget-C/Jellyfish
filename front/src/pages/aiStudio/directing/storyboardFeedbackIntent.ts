import type { StoryboardAnswer } from '../../../services/generated'
import { uiText } from '../../../uiText'

const key = (taskId: string) => 'jellyfish:storyboard-card-submission:' + taskId

export function readStoryboardFeedbackIntent(taskId: string): StoryboardAnswer | undefined {
  try {
    const intent = JSON.parse(localStorage.getItem(key(taskId)) || 'null') as StoryboardAnswer | null
    return intent?.question_id && intent.draft_revision && intent.action ? intent : undefined
  } catch { return undefined }
}

export function saveStoryboardFeedbackIntent(taskId: string, body: StoryboardAnswer): StoryboardAnswer {
  const previous = readStoryboardFeedbackIntent(taskId)
  if (previous) {
    if (previous.question_id === body.question_id && previous.draft_revision === body.draft_revision &&
        previous.action === body.action && previous.opinion === body.opinion) return previous
    throw new Error(uiText('请先核实此前的卡片提交。'))
  }
  localStorage.setItem(key(taskId), JSON.stringify(body))
  return body
}

export function clearStoryboardFeedbackIntent(taskId: string, body: StoryboardAnswer) {
  try {
    const previous = readStoryboardFeedbackIntent(taskId)
    if (previous?.question_id === body.question_id && previous.draft_revision === body.draft_revision &&
        previous.action === body.action && previous.opinion === body.opinion && previous.feedback_id === body.feedback_id) {
      localStorage.removeItem(key(taskId))
    }
  } catch { /* 已受理结果仍可核实。 */ }
}

export function isRejectedStoryboardFeedback(error: unknown): boolean {
  const status = error instanceof Error && 'status' in error ? error.status : undefined
  return typeof status === 'number' && [400, 401, 403, 404, 409, 422].includes(status)
}
