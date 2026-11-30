/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One decision about a specific execution conflict.
 */
export type CanvasAssistantConflictConfirmationChoice = {
    source_id: string;
    group_id: string;
    decision_id: string;
    action: 'keep_current' | 'repreview' | 'revise';
    card_id?: (string | null);
    feedback?: (string | null);
};
