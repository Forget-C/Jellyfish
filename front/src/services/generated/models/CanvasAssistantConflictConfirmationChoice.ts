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
    action: 'keep_current' | 'repreview' | 'revise' | 'abandon';
    card_id?: (string | null);
    feedback?: (string | null);
    pending_version_ids?: (Array<string> | null);
};

