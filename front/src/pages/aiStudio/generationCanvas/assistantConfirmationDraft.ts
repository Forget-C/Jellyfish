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

export function readConfirmationDraft<Choice extends ChoiceWithFeedback = CanvasAssistantConfirmationChoice>(key?: string): ConfirmationDraft<Choice> {
  if (!key) return emptyDraft<Choice>()
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null')
    if (value?.version === 1 && value.draft?.choices && Array.isArray(value.draft.reviewed)) return value.draft
  } catch { /* A new review can still proceed when local storage is unavailable. */ }
  return emptyDraft<Choice>()
}

export function writeConfirmationDraft<Choice extends ChoiceWithFeedback>(key: string, draft: ConfirmationDraft<Choice>) {
  try {
    const name = storageKey(key)
    if (!draft.scope && !draft.feedback && !draft.reviewed.length && !Object.keys(draft.choices).length) {
      localStorage.removeItem(name)
      return
    }
    const value = JSON.stringify({ version: 1, draft })
    if (localStorage.getItem(name) !== value) localStorage.setItem(name, value)
  } catch { /* Keep the current review in memory. */ }
}
