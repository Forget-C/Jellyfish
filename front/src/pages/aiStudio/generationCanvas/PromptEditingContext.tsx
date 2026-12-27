import { createContext } from 'react'
import type { CanvasCheckIssue } from '../../../services/generated'
import type { GenerationCard } from './graphRules'

export type WritePrompt = (cardId: string, suggestion: string, basis?: string, review?: { kind: 'image' | 'video', next?: string, corrections?: 0 | 1 | 2 }) => boolean
export const WritePromptContext = createContext<WritePrompt>(() => false)

export type AskCheckRepair = (cardId: string, issue: CanvasCheckIssue) => void
export const CheckRepairContext = createContext<AskCheckRepair | null>(null)
export const PromptBasisAnalysisContext = createContext<(cardId: string, sourceId: string) => void>(() => undefined)

/** The workspace protects local prompt drafts from navigation and execution. */
export const PromptEditingContext = createContext<(cardId: string, editing: boolean) => void>(() => undefined)

export const PromptEditingActiveContext = createContext(false)

/** The assistant reads the active editor's local prompt without requesting a save. */
export const PromptDraftContext = createContext<(sessionId: string, readDraft?: () => GenerationCard) => void>(() => undefined)
