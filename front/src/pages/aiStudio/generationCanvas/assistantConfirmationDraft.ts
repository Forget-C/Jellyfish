import { canvasDraftKey, readCanvasItem, storeCanvasItem } from './canvasDraft'
import type { CanvasAssistantConfirmationChoice } from '../../../services/generated'

export type ConfirmationFeedbackSubmission = { requestId: string; scopeKey: string }
type RevisionDraft = { cardId: string; text: string; submission?: ConfirmationFeedbackSubmission }

type ChoiceWithFeedback = { feedback?: string | null }

export type ConfirmationDraft<Choice extends ChoiceWithFeedback = CanvasAssistantConfirmationChoice> = {
  choices: Record<string, Choice>
  reviewed: string[]
  scope?: string[]
  feedback?: RevisionDraft
  summary?: boolean
  submissionId?: string
}

const emptyDraft = <Choice extends ChoiceWithFeedback>(): ConfirmationDraft<Choice> => ({ choices: {}, reviewed: [] })
const storageKey = (key: string) => key + ':confirmation-draft'

export function reviewKey(projectId: string, canvasId: string, kind: 'card' | 'conflict', source: string) {
  return canvasDraftKey(projectId, canvasId, `jellyfish:assistant-${kind}-review:${canvasId}:${source}`)
}

export function clearRetiredConfirmationDrafts(projectId: string, canvasId: string, activeTurnIds: string[]) {
  const prefixes = [reviewKey(projectId, canvasId, 'card', ''), reviewKey(projectId, canvasId, 'conflict', '')]
  const active = new Set(activeTurnIds.flatMap(id => [storageKey(id), storageKey(id + ':forward'), storageKey(id + ':legacy')]))
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      const prefix = prefixes.find(value => key?.startsWith(value))
      if (key && prefix && !active.has(key.slice(prefix.length))) storeCanvasItem(key)
    }
  } catch { /* The conversation still switches when local storage is unavailable. */ }
}

export function readConfirmationDraft<Choice extends ChoiceWithFeedback = CanvasAssistantConfirmationChoice>(key?: string): ConfirmationDraft<Choice> {
  if (!key) return emptyDraft<Choice>()
  try {
    const value = readCanvasItem<{ version: number; draft: ConfirmationDraft<Choice> }>(storageKey(key),
      storageKey(key.slice(key.indexOf('jellyfish:assistant-'))), item =>
        item?.version === 1 && !!item.draft?.choices && Array.isArray(item.draft.reviewed))
    if (value?.version === 1 && value.draft?.choices && Array.isArray(value.draft.reviewed)) return value.draft
  } catch { /* A new review can still proceed when local storage is unavailable. */ }
  return emptyDraft<Choice>()
}

export function writeConfirmationDraft<Choice extends ChoiceWithFeedback>(key: string, draft: ConfirmationDraft<Choice>) {
  try {
    const name = storageKey(key)
    if (!draft.scope && !draft.feedback && !draft.reviewed.length && !Object.keys(draft.choices).length) {
      storeCanvasItem(name)
      return
    }
    storeCanvasItem(name, { version: 1, draft })
  } catch { /* Keep the current review in memory. */ }
}
