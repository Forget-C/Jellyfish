/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One choice on the actual proposal version presented within a shared preview.
 */
export type CanvasAssistantVersionConfirmationChoice = {
    group_id: string;
    action: 'approve' | 'reject' | 'revise';
    card_id?: (string | null);
    feedback?: (string | null);
    source_id: string;
};

