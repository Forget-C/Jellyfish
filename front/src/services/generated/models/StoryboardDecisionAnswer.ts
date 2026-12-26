/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * A task-bound decision on the proposed handling.
 */
export type StoryboardDecisionAnswer = {
    question_id: string;
    draft_revision: string;
    action: 'agree' | 'reject' | 'opinion';
    opinion?: (string | null);
    feedback_id?: (string | null);
    alternative?: (number | null);
};

