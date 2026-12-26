/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidateQuery } from './CandidateQuery';
/**
 * Limits apply per query and per shared scan respectively.
 */
export type StorySearchBatch = {
    queries: Array<CandidateQuery>;
    limit?: number;
    scan_limit?: number;
};

