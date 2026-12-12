/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardUserIssue } from './StoryboardUserIssue';
/**
 * Persisted failure evidence independent of retry eligibility.
 */
export type StoryboardFailureEvidence = {
    stop_reason: (string | null);
    issues: Array<StoryboardUserIssue>;
    draft_retained: boolean;
    shot_count: (number | null);
    diagnostics: Array<string>;
};

