/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Apply only the revision and manual choices the user reviewed.
 */
export type StoryboardApplication = {
    expected_revision: number;
    overwrite_card_ids?: Array<string>;
    overwrite_productions?: boolean;
    confirmed_auto_stack_ids?: Array<string>;
    review_token?: (string | null);
    accepted_conflict_ids?: Array<string>;
};

