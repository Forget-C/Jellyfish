/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One decision on a concrete draft revision and its affected scope.
 */
export type StoryboardDecisionCard = {
    id: string;
    draft_revision: string;
    question: string;
    impact: string;
    suggestion: string;
    shot_ids: Array<string>;
    evidence?: string;
    alternatives?: Array<string>;
};

