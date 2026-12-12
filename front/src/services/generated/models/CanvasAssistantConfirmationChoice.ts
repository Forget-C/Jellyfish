/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One explicitly selected action for an independent approval group.
 */
export type CanvasAssistantConfirmationChoice = {
    group_id: string;
    action: 'approve' | 'reject' | 'revise';
    card_id?: (string | null);
    feedback?: (string | null);
};

