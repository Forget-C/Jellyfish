import type { CanvasAssistantConfirmationChoice } from '../../../services/generated'

type RevisionDraft = { cardId: string; groupId?: string; text: string }

type ChoiceWithFeedback = { feedback?: string | null }

export type ConfirmationDraft<Choice extends ChoiceWithFeedback = CanvasAssistantConfirmationChoice> = {
  choices: Record<string, Choice>
  reviewed: string[]
  basis: Record<string, string>
  notes: Record<string, string>
  feedback?: RevisionDraft
  summary?: boolean
  overview?: boolean
}

const emptyDraft = <Choice extends ChoiceWithFeedback>(): ConfirmationDraft<Choice> => ({ choices: {}, reviewed: [], basis: {}, notes: {} })
const storageKey = (key: string) => key + ':confirmation-draft'

export function readConfirmationDraft<Choice extends ChoiceWithFeedback = CanvasAssistantConfirmationChoice>(key?: string): ConfirmationDraft<Choice> {
  if (!key) return emptyDraft<Choice>()
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null')
    if (value?.version === 1 && value.draft?.choices && Array.isArray(value.draft.reviewed)
      && value.draft.basis && value.draft.notes) return value.draft
  } catch { /* A new review can still proceed when local storage is unavailable. */ }
  return emptyDraft<Choice>()
}

export function writeConfirmationDraft<Choice extends ChoiceWithFeedback>(key: string, draft: ConfirmationDraft<Choice>) {
  try {
    const name = storageKey(key)
    if (!draft.feedback && !draft.reviewed.length && !Object.keys(draft.choices).length && !Object.keys(draft.notes).length) {
      localStorage.removeItem(name)
      return
    }
    const value = JSON.stringify({ version: 1, draft })
    if (localStorage.getItem(name) !== value) localStorage.setItem(name, value)
  } catch { /* Keep the current review in memory. */ }
}

export function reconcileConfirmationDraft<Choice extends ChoiceWithFeedback>(draft: ConfirmationDraft<Choice>, basis: Record<string, string>,
  affectedCards: (groupId: string) => string[]): ConfirmationDraft<Choice> {
  const stale = Object.keys(draft.choices).filter(id => draft.basis[id] !== basis[id])
  if (!stale.length) return draft
  const choices = { ...draft.choices }
  const notes = { ...draft.notes }
  const affected = new Set(stale.flatMap(affectedCards))
  for (const id of stale) {
    const feedback = choices[id].feedback
    if (feedback && !notes[id]) notes[id] = feedback
    delete choices[id]
  }
  return { ...draft, choices, notes, basis, reviewed: draft.reviewed.filter(id => !affected.has(id)), summary: false }
}
