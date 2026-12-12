/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantDraftContext } from './CanvasAssistantDraftContext';
/**
 * An answer belongs to exactly one creative question within a turn.
 */
export type CanvasAssistantQuestionAnswer_Output = {
    current_canvas?: (CanvasAssistantDraftContext | null);
    question_id: string;
    answer: string;
    continuation?: ('continue' | 'defer' | null);
};

