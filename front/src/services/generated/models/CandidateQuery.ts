/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Match names and aliases as whole words, intersect other filters by substring.
 */
export type CandidateQuery = {
    name?: (string | null);
    exact?: boolean;
    kind?: (string | null);
    keyword?: (string | null);
    filters?: Record<string, string>;
    cursor?: (string | null);
};
