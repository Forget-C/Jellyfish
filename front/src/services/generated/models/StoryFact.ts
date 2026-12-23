/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * A manual decision can independently support several atomic facts.
 */
export type StoryFact = {
    id: string;
    field: string;
    value: (string | null);
    decision_id: string;
    origin?: string;
    confirmation?: string;
    validity?: string;
};
