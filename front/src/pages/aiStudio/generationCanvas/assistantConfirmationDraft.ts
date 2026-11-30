import type { CanvasAssistantConfirmationChoice } from '../../../services/generated'

type RevisionDraft = { cardId: string; groupId?: string; text: string }

export type ConfirmationDraft = {
  choices: Record<string, CanvasAssistantConfirmationChoice>
  reviewed: string[]
  basis: Record<string, string>
  notes: Record<string, string>
  feedback?: RevisionDraft
  summary?: boolean
}

const emptyDraft = (): ConfirmationDraft => ({ choices: {}, reviewed: [], basis: {}, notes: {} })
const storageKey = (key: string) => key + ':confirmation-draft'

export function readConfirmationDraft(key?: string): ConfirmationDraft {
  if (!key) return emptyDraft()
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null')
    if (value?.version === 1 && value.draft?.choices && Array.isArray(value.draft.reviewed)
      && value.draft.basis && value.draft.notes) return value.draft
  } catch { /* A new review can still proceed when local storage is unavailable. */ }
  return emptyDraft()
}

export function writeConfirmationDraft(key: string, draft: ConfirmationDraft) {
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

export function reconcileConfirmationDraft(draft: ConfirmationDraft, basis: Record<string, string>,
  affectedCards: (groupId: string) => string[]): ConfirmationDraft {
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
