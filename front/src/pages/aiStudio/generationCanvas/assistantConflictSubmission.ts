import type { CanvasAssistantConflictConfirmationChoice, CanvasAssistantProposalDecision } from '../../../services/generated'

type ConflictBatchBody = CanvasAssistantProposalDecision & {
  action: 'resolve_conflicts' | 'repreview_conflicts'
  decision_id: string
  confirmation_text: string
  conflict_choices: CanvasAssistantConflictConfirmationChoice[]
}

export type ConflictSubmission = {
  sourceId: string
  requestBody: ConflictBatchBody
  lines?: string[]
  deferred?: boolean
}

function key(canvasId: string, projectId: string) {
  return 'jellyfish:assistant-conflict-submission:' + JSON.stringify([projectId, canvasId])
}

export function readConflictSubmission(canvasId: string, projectId: string): ConflictSubmission | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key(canvasId, projectId)) ?? 'null')
    const body = value?.requestBody
    if (!value?.rejected && typeof value?.sourceId === 'string' && (body?.action === 'resolve_conflicts' || body?.action === 'repreview_conflicts')
      && typeof body.decision_id === 'string' && Number.isSafeInteger(body.expected_revision)
      && typeof body.confirmation_text === 'string' && Array.isArray(body.conflict_choices)) {
      const lines = Array.isArray(value.lines) && value.lines.every((line: unknown) => typeof line === 'string') ? value.lines : undefined
      return { sourceId: value.sourceId, requestBody: body, lines, deferred: value.deferred === true }
    }
  } catch { /* Confirmation can still proceed without local storage. */ }
}

export function writeConflictSubmission(canvasId: string, projectId: string, submission?: ConflictSubmission) {
  try {
    const storageKey = key(canvasId, projectId)
    if (submission) localStorage.setItem(storageKey, JSON.stringify(submission))
    else localStorage.removeItem(storageKey)
  } catch { /* Keep the current submission in memory. */ }
}
