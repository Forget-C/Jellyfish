/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Result of one group in the submitted confirmation batch.
 */
export type CanvasAssistantConfirmationOutcome = {
    source_id: string;
    group_id: string;
    card_ids: Array<string>;
    title: string;
    status: 'applied' | 'rejected' | 'retained' | 'already_satisfied' | 'pending_confirmation' | 'failed' | 'processing';
    reason?: (string | null);
};

