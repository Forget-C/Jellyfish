/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * An answer belongs to exactly one creative question within a turn.
 */
export type CanvasAssistantQuestionAnswer = {
    question_id: string;
    answer: string;
    continuation?: ('continue' | 'defer' | null);
};
