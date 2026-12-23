/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryFact } from './StoryFact';
/**
 * Keep the original value and decision for comparison after later edits.
 */
export type ReviewReceipt = {
    request_id: string;
    fact_id: string;
    expected_count: number;
    action: 'dialogue' | 'retelling' | 'doubt' | 'conflict' | 'keep' | 'revise' | 'phase' | 'defer' | 'exclude' | 'independent' | 'distinct' | 'revoke';
    reason: string;
    scope: string;
    peer_id?: (string | null);
    subject_id: string;
    original: StoryFact;
    blocked: boolean;
};
