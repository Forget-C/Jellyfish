/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DivisionExplanation } from './DivisionExplanation';
import type { DivisionNoteSuggestion } from './DivisionNoteSuggestion';
import type { DivisionSuggestion } from './DivisionSuggestion';
/**
 * AI 划场只是建议，用户确认前不建立正式场次。
 */
export type DivisionResult = {
    scenes: Array<DivisionSuggestion>;
    source_notes?: Array<DivisionNoteSuggestion>;
    shooting_notes?: Array<DivisionExplanation>;
};
